// 워커 지휘의 기록: 묶음(Run) → 할 일(Task) → 맡김(Dispatch), 그리고 결정문(Gate). 편지함과 같은 SQLite 에 둔다.
// 상태의 뜻과 넘어가는 차례는 오르카 v1.4.320(MIT, patches/LICENSE-orca.txt)의 것을 따랐다.
// 다른 점 하나: 끝난 워커의 터미널을 앱이 스스로 닫지 않는다. 지휘한 세션이 worker-release 를 부를 때만 닫는다.
import { randomBytes, randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { AGENTS, installed, line, WORD, type Agent } from './agents.ts';
import { stays, type DeskTerm, type Room } from './desk.ts';
import type { Mail } from './mail.ts';
import { stateDir } from './state.ts';
import { relay } from './words.ts';

export type Run = { id: string; objective: string; created_at: number };
export const TASK = ['pending', 'ready', 'dispatched', 'completed', 'failed', 'blocked'] as const;
export type Task = { id: string; run_id: string; parent_id: string | null; title: string; spec: string; status: (typeof TASK)[number]; deps: string; note: string | null; result: string | null; created_at: number; updated_at: number };
export type Dispatch = {
  id: string; task_id: string; run_id: string;
  /** 지휘한 터미널과 워커의 터미널 */
  boss: string; term: string;
  agent: Agent; model: string; effort: string; folder: string;
  /** 새 작업 폴더에서 도는가 */
  child: number;
  state: 'starting' | 'ready' | 'succeeded' | 'failed' | 'stopped' | 'abandoned';
  keep_open: number;
  /** 지휘한 세션이 0, 그 워커가 1 */
  depth: number;
  brief: string; error: string | null;
  /** worker_done 편지 */
  report: string | null;
  /** 이어진 재시도에서 뜨지 못했거나 말없이 꺼진 횟수 */
  fails: number;
  sid: string | null; created_at: number; settled_at: number | null; released_at: number | null;
  /** 이미 알린 것. CUT·REST·TALK 를 더한 값 */
  warned: number;
};
export type Gate = { id: string; task_id: string; run_id: string; question: string; options: string; status: 'pending' | 'resolved'; resolution: string | null; created_at: number };

export class No extends Error { code: string; constructor(code: string, message: string) { super(message); this.code = code; } }

/** 워커가 또 워커를 띄우는 깊이. 정품과 같다 */
export const DEEP = 4;
/** 한 묶음에서 함께 도는 워커. 정품에는 정해진 수가 없고 「한 번에 넷쯤 띄우라」고만 한다. 맥 한 대가 버틸 만큼에서 막는다 */
export const WIDE = 8;
const BREAK = 3;
/** 뜨기를 기다리는 동안은 빈 셸로 보인다 */
const BOOT = 25_000, QUIET = 6000;
/** 이만큼 쉬면 차례를 끝낸 것으로 본다. 창은 은석님이 곧 답하실 수 있어 더 기다리고, 상태를 모르는 프로그램은 화면이 멎은 것으로만 안다 */
const REST = 15_000, ASKING = 60_000, STILL = 120_000;
/** 꺼짐을 알렸다 · 보고 없이 쉬는 것을 알렸다 · 은석님이 쓰시는 칸이라 다시 알리지 않는다 */
const CUT = 1, REST_TOLD = 2, TALK = 4;
const id = (kind: string) => `${kind}_${randomBytes(6).toString('hex')}`;
const active = (d: Dispatch) => d.state === 'starting' || d.state === 'ready';
const ACTIVE = "state in ('starting','ready')";

export type Start = { from: string; run?: string; task?: string; spec?: string; title?: string; parent?: string; agent: Agent; model: string; effort: string; /** 띄울 폴더. 띄워도 되는지 다 본 뒤에 부르므로, 거절당한 일이 새 작업 폴더를 남기지 않는다 */ place: () => Promise<string>; child: boolean; keep: boolean; retry?: string };

export class Crew {
  #room: Room;
  #mail: Mail;
  readonly db: DatabaseSync;
  #timer: NodeJS.Timeout;
  #busy = false;
  #closed = false;
  /** 지금 이 앱이 띄우고 있는 것 */
  #starting = new Set<string>();
  /** 에이전트 없이 빈 셸로 보이기 시작한 때 */
  #bare = new Map<string, number>();

  constructor(room: Room, mail: Mail, every = 3000) {
    this.#room = room; this.#mail = mail; this.db = mail.db;
    this.db.exec(`
      create table if not exists runs(id text primary key, objective text not null, created_at integer not null);
      create table if not exists helm(term text not null, run_id text not null, at integer not null, primary key(term, run_id));
      create table if not exists tasks(seq integer primary key autoincrement, id text unique not null, run_id text not null, parent_id text, title text not null, spec text not null,
        status text not null, deps text not null, note text, result text, created_at integer not null, updated_at integer not null);
      create table if not exists dispatches(seq integer primary key autoincrement, id text unique not null, task_id text not null, run_id text not null, boss text not null, term text not null,
        agent text not null, model text not null, effort text not null, folder text not null, child integer not null, state text not null, keep_open integer not null, depth integer not null,
        brief text not null, error text, report text, fails integer not null, sid text, created_at integer not null, settled_at integer, released_at integer, warned integer not null default 0);
      create index if not exists dispatch_term on dispatches(term);
      create table if not exists gates(seq integer primary key autoincrement, id text unique not null, task_id text not null, run_id text not null, question text not null, options text not null, status text not null, resolution text, created_at integer not null);
      create table if not exists requests(id text primary key, key text not null, name text not null, keep text, at integer not null);
      create table if not exists opened(term text primary key, by_h text not null);`);
    this.#timer = setInterval(() => void this.tick(), every);
    this.#timer.unref();
  }
  close(): void { this.#closed = true; clearInterval(this.#timer); }

  #all<T>(sql: string, ...a: SQLInputValue[]): T[] { return this.db.prepare(sql).all(...a) as T[]; }
  #one<T>(sql: string, ...a: SQLInputValue[]): T | undefined { return this.#all<T>(sql, ...a)[0]; }
  #do(sql: string, ...a: SQLInputValue[]): void { this.db.prepare(sql).run(...a); }
  /** 할 일과 맡김은 함께 바뀌거나 함께 그대로여야 한다 */
  #both<T>(f: () => T): T {
    this.db.exec('begin immediate');
    try { const v = f(); this.db.exec('commit'); return v; } catch (e) { this.db.exec('rollback'); throw e; }
  }

  // ── 요청 번호. 답을 못 받은 명령을 같은 번호로 다시 부르면 두 번 하지 않고 앞의 결과를 준다
  request(rid: string): { key: string; name: string; keep: string | null; at: number } | undefined { return this.#one('select * from requests where id=?', rid); }
  /** keep 이 없으면 시작만 한 것이다 */
  asked(rid: string, key: string, name: string, keep: string | null = null): void {
    this.#do('insert or replace into requests(id,key,name,keep,at) values(?,?,?,?,?)', rid, key, name, keep, Date.now());
    if (keep === null) this.#do('delete from requests where at<?', Date.now() - 7 * 86400_000);
  }
  unasked(rid: string): void { this.#do('delete from requests where id=?', rid); }

  // ── 세션이 연 터미널
  opened(term: string, by: string): void { this.#do('insert or replace into opened(term,by_h) values(?,?)', term, by); }
  openedBy(term: string): string | undefined { return this.#one<{ by_h: string }>('select by_h from opened where term=?', term)?.by_h; }

  // ── 묶음
  run(rid: string): Run {
    const r = this.#one<Run>('select * from runs where id=?', rid);
    if (!r) throw new No('run_not_found', `그런 묶음이 없습니다: ${rid}`);
    return r;
  }
  runs(limit: number): Run[] { return this.#all('select * from runs order by created_at desc, rowid desc limit ?', limit); }
  /** 이 터미널이 지금 쥔 묶음 */
  current(term: string): Run | undefined { return term ? this.#one<Run>('select r.* from helm h join runs r on r.id=h.run_id where h.term=? order by h.at desc, h.rowid desc limit 1', term) : undefined; }
  owns(term: string, rid: string): boolean { return !!term && !!this.#one('select 1 from helm where term=? and run_id=?', term, rid); }
  runCreate(term: string, objective: string): Run {
    const r: Run = { id: id('run'), objective, created_at: Date.now() };
    this.#do('insert into runs(id,objective,created_at) values(?,?,?)', r.id, r.objective, r.created_at);
    this.#do('insert into helm(term,run_id,at) values(?,?,?)', term, r.id, r.created_at);
    return r;
  }
  /** 다른 세션이 지휘하던 묶음을 이어받는다. 그 세션이 아직 떠 있으면 두 곳에서 지휘하게 되므로 거절한다 */
  async runUse(term: string, rid: string): Promise<Run> {
    const r = this.run(rid), live = await this.#mail.live();
    if (this.#above(term).has(rid)) throw new No('run_not_allowed', '본인에게 일을 맡긴 묶음은 쥘 수 없습니다. 도울 워커가 필요하면 worker-start 를 그대로 쓰십시오.');
    const other = this.#all<{ term: string }>('select term from helm where run_id=? and term<>?', rid, term).find((h) => live.has(h.term));
    if (other) throw new No('run_in_use', `${other.term} 이 지휘하고 있는 묶음입니다. 그 세션이 끝나야 이어받을 수 있습니다.`);
    // 앞 세션이 읽지 못한 보고와 물음도 이어받는다. 두면 아무도 읽지 않는다
    const left = this.#all<{ id: string }>('select id from mail where read_at is null and to_h in (select term from helm where run_id=? and term<>?) and from_h in (select term from dispatches where run_id=?)', rid, term, rid);
    this.#both(() => {
      this.#do('delete from helm where term=? or run_id=?', term, rid);
      this.#do('insert into helm(term,run_id,at) values(?,?,?)', term, rid, Date.now());
    });
    this.#mail.forward(left.map((x) => x.id), term);
    return r;
  }
  /** 이 터미널에 일을 맡긴 묶음과 그 위의 묶음들 */
  #above(term: string): Set<string> {
    const out = new Set<string>();
    for (let d = this.workerAt(term); d && !out.has(d.run_id); d = this.workerAt(d.boss)) out.add(d.run_id);
    return out;
  }
  /** 바꾸는 일은 그 묶음을 쥔 세션만 한다 */
  mine(term: string, rid: string): Run {
    const r = this.run(rid);
    if (!this.owns(term, rid)) throw new No('run_not_owned', `이 세션이 지휘하는 묶음이 아닙니다: ${rid}. 읽기는 --run 으로 할 수 있습니다.`);
    return r;
  }

  // ── 할 일
  task(tid: string): Task {
    const t = this.#one<Task>('select * from tasks where id=?', tid);
    if (!t) throw new No('task_not_found', `그런 할 일이 없습니다: ${tid}`);
    return t;
  }
  tasks(rid: string): Task[] { return this.#all('select * from tasks where run_id=? order by seq', rid); }
  taskCreate(rid: string, o: { spec: string; title?: string; deps?: string[]; parent?: string }): Task {
    for (const d of [...(o.deps ?? []), ...(o.parent ? [o.parent] : [])]) if (this.task(d).run_id !== rid) throw new No('invalid_argument', `다른 묶음의 할 일입니다: ${d}`);
    const now = Date.now(), title = (o.title || o.spec.trim().split('\n')[0]).slice(0, 120), tid = id('task'), ready = (o.deps ?? []).every((d) => this.task(d).status === 'completed');
    this.#do('insert into tasks(id,run_id,parent_id,title,spec,status,deps,created_at,updated_at) values(?,?,?,?,?,?,?,?,?)', tid, rid, o.parent ?? null, title, o.spec, ready ? 'ready' : 'pending', JSON.stringify(o.deps ?? []), now, now);
    return this.task(tid);
  }
  #status(tid: string, s: Task['status'], result?: string): void {
    this.#do('update tasks set status=?, result=coalesce(?,result), updated_at=? where id=?', s, result ?? null, Date.now(), tid);
    if (s !== 'completed') return;
    // 이것을 기다리던 할 일을 푼다
    const t = this.task(tid);
    for (const w of this.tasks(t.run_id)) if (w.status === 'pending' && (JSON.parse(w.deps) as string[]).every((d) => this.task(d).status === 'completed')) this.#do("update tasks set status='ready', updated_at=? where id=?", Date.now(), w.id);
  }
  taskStatus(tid: string, s: Task['status']): Task {
    const d = this.#all<Dispatch>(`select * from dispatches where task_id=? and ${ACTIVE}`, tid)[0];
    if (d) throw new No('task_not_startable', `${d.id} 의 워커가 아직 이 일을 하고 있습니다. worker-stop 으로 멈추거나 보고를 기다리십시오.`);
    if (s === 'dispatched') throw new No('invalid_argument', 'dispatched 는 worker-start 만 적습니다.');
    this.#both(() => this.#status(tid, s));
    return this.task(tid);
  }
  taskNote(tid: string, note: string): Task { this.#do('update tasks set note=?, updated_at=? where id=?', note, Date.now(), tid); return this.task(tid); }

  // ── 맡김
  dispatch(did: string): Dispatch {
    const d = this.#one<Dispatch>('select * from dispatches where id=?', did);
    if (!d) throw new No('dispatch_not_found', `그런 맡김이 없습니다: ${did}`);
    return d;
  }
  dispatches(rid?: string): Dispatch[] { return rid ? this.#all('select * from dispatches where run_id=? order by seq desc', rid) : this.#all('select * from dispatches order by seq desc'); }
  dispatchOf(tid: string): Dispatch | undefined { return this.#one('select * from dispatches where task_id=? order by seq desc limit 1', tid); }
  /** 이 터미널에서 워커가 하고 있는 일 */
  workerAt(term: string): Dispatch | undefined { return term ? this.#one(`select * from dispatches where term=? and ${ACTIVE} order by seq desc limit 1`, term) : undefined; }
  /** 워커였던 적이 있는 터미널의 마지막 맡김 */
  lastAt(term: string): Dispatch | undefined { return this.#one('select * from dispatches where term=? order by seq desc limit 1', term); }
  knows(x: string): boolean {
    const table = { run: 'runs', task: 'tasks', ctx: 'dispatches', gate: 'gates', msg: 'mail' }[x.split('_')[0]];
    return !!table && !!this.#one(`select 1 from ${table} where id=?`, x);
  }
  /** 보고와 물음을 받을 터미널. 지휘하던 세션이 끝났으면 이어받은 세션 */
  async bossOf(d: Dispatch): Promise<string> { return this.atHelm(d.run_id, d.boss); }
  async atHelm(rid: string, first = ''): Promise<string> {
    const live = await this.#mail.live();
    if (live.has(first)) return first;
    const all = this.#all<{ term: string }>('select term from helm where run_id=? order by at desc', rid);
    return all.find((h) => live.has(h.term))?.term ?? (first || all[0]?.term || '');
  }

  /** 워커를 띄운다. 띄우지 못하면 state 가 failed 인 맡김을 준다 */
  async start(o: Start): Promise<{ d: Dispatch; made: boolean }> {
    if (!installed(o.agent)) throw new No('agent_not_installed', `이 맥에 ${AGENTS[o.agent]} 명령이 없습니다. 깔린 것은 orca agent installed 로 봅니다.`);
    for (const v of [o.model, o.effort]) if (v && !WORD.test(v)) throw new No('invalid_argument', `모델이나 강도의 꼴이 맞지 않습니다: ${v}`);
    const depth = (this.workerAt(o.from)?.depth ?? 0) + 1;
    if (depth > DEEP) throw new No('nested_worker_depth_exceeded', `워커는 ${DEEP}단계까지만 이어 띄울 수 있습니다. 이 일은 여기서 직접 끝내십시오.`);
    let made = false, rid = o.run ?? this.current(o.from)?.id;
    if (o.task) { const t = this.task(o.task); rid ??= t.run_id; if (t.run_id !== rid) throw new No('run_not_owned', `${t.id} 은 다른 묶음(${t.run_id})의 할 일입니다.`); }
    if (rid) this.mine(o.from, rid);
    const again = o.retry ? this.dispatch(o.retry) : undefined;
    if (again) {
      if (again.task_id !== o.task) throw new No('invalid_argument', '--retry-of 는 같은 할 일의 앞 시도여야 합니다.');
      if (this.dispatchOf(again.task_id)!.id !== again.id) throw new No('invalid_argument', '--retry-of 는 가장 최근 시도여야 합니다.');
      if (again.fails >= BREAK) throw new No('circuit_broken', `${BREAK}번 잇달아 실패해 멈췄습니다. 은석님께 알리고, 다시 하라 하시면 task-update --status ready 로 새로 시작하십시오.`);
    }
    const open = o.task ? this.#undecided(o.task) : undefined;
    if (open) throw new No('task_not_startable', `먼저 정할 것이 있습니다: ${open.question} (${open.id}). 정해지면 gate-resolve 로 적은 뒤 시작하십시오.`);
    if (rid) this.#spare(rid);
    if (!rid) { rid = this.runCreate(o.from, o.title || o.spec!.trim().split('\n')[0].slice(0, 120)).id; made = true; }
    const task = o.task ? this.task(o.task) : this.taskCreate(rid, { spec: o.spec!, title: o.title, parent: o.parent });
    if (!(task.status === 'ready' || (again && ['failed', 'blocked'].includes(task.status) && !active(again)))) throw new No('task_not_startable', `지금 시작할 수 없는 할 일입니다(${task.status}).${task.status === 'pending' ? ' 먼저 끝나야 할 일이 있습니다.' : ''}`);

    const did = id('ctx'), now = Date.now();
    this.#starting.add(did);
    this.#both(() => {
      this.#do('insert into dispatches(id,task_id,run_id,boss,term,agent,model,effort,folder,child,state,keep_open,depth,brief,fails,created_at) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        did, task.id, rid, o.from, '', o.agent, o.model, o.effort, '', o.child ? 1 : 0, 'starting', o.keep ? 1 : 0, depth, brief({ from: o.from, task, did, agent: o.agent, model: o.model, effort: o.effort, deeper: depth < DEEP }), again?.fails ?? 0, now);
      this.#status(task.id, 'dispatched');
    });
    const file = this.#file(did);
    try {
      writeFileSync(file, this.dispatch(did).brief, { mode: 0o600 });
      const folder = await o.place(), term = `term_${randomUUID()}`;
      // 열기 전에 적는다. 여는 사이에 앱이 꺼지면 이 번호로 찾아 잇는다
      this.#do('update dispatches set folder=?, term=? where id=?', folder, term, did);
      this.opened(term, o.from);
      await this.#room.open({ id: term, folder, title: task.title, line: line(o.agent, { model: o.model, effort: o.effort, many: true }, file), agent: true });
      this.#do("update dispatches set state='ready' where id=? and state='starting'", did);
    } catch (e) {
      if (!this.#room.row(this.dispatch(did).term)) this.#do("update dispatches set term='' where id=?", did);
      this.#lose(this.dispatch(did), `띄우지 못했습니다: ${(e as Error).message}`);
    } finally { this.#starting.delete(did); }
    return { d: this.dispatch(did), made };
  }
  #file = (did: string) => join(stateDir('crew'), `${did}.txt`);

  /** 끝난 워커에게 이어서 맡긴다. 같은 칸, 같은 대화에서 하고 새 번호로 보고한다 */
  follow(from: string, d: Dispatch, title: string, spec: string): Dispatch {
    this.mine(from, d.run_id);
    this.#spare(d.run_id);
    if (this.workerAt(d.term)) throw new No('task_not_startable', '그 워커는 이미 다른 일을 하고 있습니다.');
    const did = id('ctx'), task = this.taskCreate(d.run_id, { spec, title });
    this.#both(() => {
      this.db.prepare(`insert into dispatches(id,task_id,run_id,boss,term,agent,model,effort,folder,child,state,keep_open,depth,brief,fails,sid,created_at)
        select ?,?,run_id,?,term,agent,model,effort,folder,child,'ready',keep_open,depth,?,0,sid,? from dispatches where id=?`).run(did, task.id, from, spec, Date.now(), d.id);
      this.#status(task.id, 'dispatched');
    });
    return this.dispatch(did);
  }
  #spare(rid: string): void {
    if (this.#one<{ n: number }>(`select count(*) n from dispatches where run_id=? and ${ACTIVE}`, rid)!.n >= WIDE) throw new No('too_many_workers', `한 묶음에서 함께 도는 워커는 ${WIDE}개까지입니다. 끝나는 대로 이어서 띄우십시오.`);
  }

  /** 끝난 것으로 적는다. 이미 끝난 것이면 false */
  #settle(d: Dispatch, state: Dispatch['state'], task: Task['status'], more: { error?: string; report?: string; result?: string } = {}): boolean {
    return this.#both(() => {
      if (!active(this.dispatch(d.id))) return false;
      this.#do('update dispatches set state=?, settled_at=?, error=?, report=? where id=?', state, Date.now(), more.error ?? null, more.report ?? null, d.id);
      this.#status(d.task_id, task, more.result);
      rmSync(this.#file(d.id), { force: true });
      return true;
    });
  }
  /** 보고 없이 꺼졌거나 뜨지 못했다. 다시 맡길 수 있게 할 일을 되돌린다 */
  #lose(d: Dispatch, why: string): void {
    const fails = d.fails + 1;
    this.#do('update dispatches set fails=? where id=?', fails, d.id);
    this.#settle(d, 'failed', fails >= BREAK ? 'failed' : this.#undecided(d.task_id) ? 'blocked' : 'ready', { error: why });
  }
  /** 이 할 일에 걸려 아직 정하지 않은 것 */
  #undecided(tid: string): Gate | undefined { return this.#one("select * from gates where task_id=? and status='pending' order by seq limit 1", tid); }
  /** 보고 없이 꺼진 것으로 적은 워커를 은석님이 되살리셨다. 그사이 다시 맡기지 않았으면 하던 일을 잇는 것으로 되돌린다 */
  #again(d: Dispatch): boolean {
    if (d.state !== 'failed' || d.report || this.dispatchOf(d.task_id)?.id !== d.id || !['ready', 'blocked', 'failed'].includes(this.task(d.task_id).status)) return false;
    this.#both(() => {
      this.#do("update dispatches set state='ready', settled_at=null, error=null, fails=max(0,fails-1), warned=0 where id=?", d.id);
      this.#status(d.task_id, 'dispatched');
    });
    return true;
  }
  /** worker_done 을 받아 적는다. 누가 보냈는지, 아직 끝나지 않은 일인지 본 뒤에만 바꾼다 */
  report(from: string, o: { dispatch?: string; task?: string; outcome: 'succeeded' | 'failed'; text: string }, post: (d: Dispatch) => string): Dispatch {
    const d = o.dispatch ? this.dispatch(o.dispatch) : this.workerAt(from);
    if (!d) throw new No('dispatch_not_found', '이 터미널에 맡겨진 일이 없습니다.');
    if (d.term !== from) throw new No('dispatch_sender_mismatch', `${d.id} 를 맡은 터미널이 아닙니다.`);
    if (o.task && o.task !== d.task_id) throw new No('invalid_argument', `${d.id} 의 할 일은 ${d.task_id} 입니다.`);
    if (!active(d) && !this.#again(d)) throw new No('dispatch_already_settled', `이미 끝난 맡김입니다(${d.state}). 보고는 한 번만 보냅니다. 더 알릴 것이 있으면 --type status 로 보내십시오.`);
    this.#settle(d, o.outcome, o.outcome === 'succeeded' ? 'completed' : 'failed', { report: post(d), result: o.text });
    return this.dispatch(d.id);
  }
  keepOpen(did: string): Dispatch { this.#do('update dispatches set keep_open=1 where id=?', did); return this.dispatch(did); }
  /** 맡긴 것을 거둔다. 프로세스는 그대로 둔다 */
  abandon(did: string): Dispatch {
    const d = this.dispatch(did);
    if (!this.#settle(d, 'abandoned', 'blocked', { error: '지휘한 세션이 거두었습니다' })) throw new No('dispatch_already_settled', `이미 끝난 맡김입니다(${d.state}).`);
    return this.dispatch(did);
  }
  /** 일하는 중인 워커를 멈춘다. 닫은 세션 목록에 남아 되살릴 수 있다 */
  async stop(did: string, signal?: AbortSignal): Promise<Dispatch> {
    const d = this.dispatch(did);
    if (!active(d)) throw new No('dispatch_already_settled', `이미 끝난 맡김입니다(${d.state}). 터미널을 닫으려면 worker-release 를 쓰십시오.`);
    const why = await this.#held(d.term, () => this.#taken(d, d.created_at), signal);
    if (!active(this.dispatch(did))) throw new No('dispatch_already_settled', '멈추는 사이에 보고가 왔습니다. worker-show 로 보십시오.');
    if (why) throw new No('worker_in_use', `${why}. 은석님께 여쭙거나, 맡긴 것만 거두려면 worker-abandon 을 쓰십시오.`);
    if (d.term) await this.#shut(d);
    if (!this.#settle(d, 'stopped', 'blocked', { error: '지휘한 세션이 멈췄습니다' })) throw new No('dispatch_already_settled', '멈추는 사이에 보고가 왔습니다. worker-show 로 보십시오.');
    return this.dispatch(did);
  }
  /** 은석님이 손대신 칸인가. 그런 칸은 세션이 닫지 않는다 */
  async #taken(d: Dispatch, since: number): Promise<string> {
    const t = (await this.#mail.live()).get(d.term);
    return !t ? '' : t.mine ? '은석님이 되살리신 칸입니다' : t.used > since ? '은석님이 이 칸에 직접 글을 치셨습니다' : await this.#mail.drafted(t) ? '은석님이 이 칸에 쓰다 만 글이 있습니다' : '';
  }
  /** 이 칸을 닫으면 안 되는 까닭. 보고를 읽느라 기다린 사이에 은석님이 손대셨거나 다시 일할 수 있어 look 을 두 번 한다 */
  async #held(term: string, look: () => Promise<string>, signal?: AbortSignal): Promise<string> {
    return await look() || (await this.#room.read(term, signal) ? await look() || stays(this.#room.row(term)) : '세션 목록을 읽지 못해 은석님을 기다리는 칸인지 모릅니다');
  }
  async #shut(d: Dispatch): Promise<void> {
    await this.#room.close(d.term);
    if (this.#room.row(d.term) || (await this.#mail.live()).has(d.term)) throw new No('stop_unknown', '닫으라고 했지만 꺼졌는지 확인하지 못했습니다. worker-show 로 본 뒤 다시 하십시오.');
    this.#do('update dispatches set released_at=? where id=?', Date.now(), d.id);
  }
  /** 끝난 워커의 터미널을 닫는다. 남겨 둘 까닭이 있으면 그것을 준다 */
  async release(did: string, signal?: AbortSignal): Promise<{ state: 'released' | 'already_released' | 'retained'; reason?: string }> {
    const d = this.dispatch(did);
    if (active(d)) throw new No('dispatch_not_settled', '아직 일하고 있습니다. 보고를 기다리거나 worker-stop 으로 멈추십시오.');
    const gone = async () => !d.term || !!this.dispatch(did).released_at || (!this.#room.row(d.term) && await this.#room.sure());
    if (await gone()) return { state: 'already_released' };
    const why = await this.#held(d.term, async () => {
      const next = this.workerAt(d.term), r = this.#room.row(d.term);
      return next ? `이 칸에서 이어 맡긴 일(${next.id})을 하고 있습니다` : await this.#taken(d, d.settled_at ?? d.created_at) || (!r || r.state === 'working' || r.state === 'background' ? '아직 도는 것이 있습니다' : '');
    }, signal);
    if (await gone()) return { state: 'already_released' };
    if (why) return { state: 'retained', reason: why };
    await this.#shut(d);
    return { state: 'released' };
  }

  // ── 결정문
  gates(rid: string): Gate[] { return this.#all('select * from gates where run_id=? order by seq', rid); }
  gate(gid: string): Gate {
    const g = this.#one<Gate>('select * from gates where id=?', gid);
    if (!g) throw new No('gate_not_found', `그런 결정문이 없습니다: ${gid}`);
    return g;
  }
  gateCreate(t: Task, question: string, options: string[]): Gate {
    if (['completed', 'failed'].includes(t.status)) throw new No('invalid_argument', `이미 끝난 할 일입니다(${t.status}).`);
    const gid = id('gate');
    this.#both(() => {
      this.#do("insert into gates(id,task_id,run_id,question,options,status,created_at) values(?,?,?,?,?,'pending',?)", gid, t.id, t.run_id, question, JSON.stringify(options), Date.now());
      if (t.status !== 'dispatched') this.#status(t.id, 'blocked');
    });
    return this.gate(gid);
  }
  gateResolve(gid: string, resolution: string): Gate {
    const g = this.gate(gid);
    if (g.status === 'resolved') throw new No('gate_already_resolved', `이미 정한 결정문입니다: ${g.resolution}`);
    this.#both(() => {
      this.#do("update gates set status='resolved', resolution=? where id=?", resolution, gid);
      const t = this.task(g.task_id), left = this.#one("select 1 from gates where task_id=? and status='pending'", t.id), waits = (JSON.parse(t.deps) as string[]).some((d) => this.task(d).status !== 'completed');
      if (t.status === 'blocked' && !left) this.#status(t.id, waits ? 'pending' : 'ready');
    });
    return this.gate(gid);
  }

  /** 이 묶음의 기록을 지운다. 도는 워커가 있으면 주인 없는 세션이 되므로 거절한다 */
  reset(rid: string, what: 'all' | 'tasks' | 'messages'): { tasks: number; dispatches: number; messages: number } {
    const ds = this.dispatches(rid), run = ds.find(active), n = { tasks: 0, dispatches: 0, messages: 0 };
    if (run && what !== 'messages') throw new No('run_active', `${run.id} 의 워커가 아직 일하고 있습니다. 끝나거나 멈춘 뒤에 하십시오.`);
    this.#both(() => {
      if (what !== 'tasks') for (const d of ds) n.messages += Number(this.db.prepare('delete from mail where (from_h=? and to_h=?) or (from_h=? and to_h=?)').run(d.term, d.boss, d.boss, d.term).changes);
      if (what === 'messages') return;
      n.tasks = this.tasks(rid).length; n.dispatches = ds.length;
      for (const t of ['tasks', 'dispatches', 'gates']) this.#do(`delete from ${t} where run_id=?`, rid);
    });
    return n;
  }

  /** 보고 없이 꺼지거나 멈춘 워커를 찾아 지휘한 세션에 알린다. 꺼진 것은 다시 맡길 수 있게 돌려 둔다 */
  async tick(): Promise<void> {
    if (this.#busy || this.#closed) return;
    this.#busy = true;
    try {
      const ds = this.#all<Dispatch>("select * from dispatches where state in ('starting','ready') or (state='failed' and report is null and released_at is null and term<>'')").filter((d) => (d.state === 'starting' ? !this.#starting.has(d.id) : d.state === 'ready' || this.#room.row(d.term)));
      if (!ds.length || !await this.#room.sure()) return;
      const live = await this.#mail.live(), now = Date.now();
      for (const d of ds) {
        if (this.#closed) return;
        const r = this.#room.row(d.term), t = live.get(d.term), title = this.task(d.task_id).title;
        // 닫혔던 칸을 되살리셨다. 다른 대화가 앉은 것이면 그 워커가 아니다
        if (d.state === 'failed') { if (t?.sid && (!d.sid || t.sid === d.sid)) this.#again(d); continue; }
        if (d.state === 'starting') {
          // 띄우는 사이에 앱이 꺼졌다. 터미널이 떠 있으면 그 워커가 하고 있다. 또 띄우면 같은 일을 둘이 한다
          if (r) this.#do("update dispatches set state='ready' where id=?", d.id);
          else await this.#gone(d, '띄우는 중에 앱이 꺼졌습니다');
          continue;
        }
        if (t?.sid && t.sid !== d.sid) this.#do('update dispatches set sid=? where id=?', t.sid, d.id);
        const bare = r?.state === 'shell' && now - d.created_at > BOOT, told = (bit: number) => this.#do('update dispatches set warned=warned|? where id=?', bit, d.id);
        if (!bare) this.#bare.delete(d.id); else if (!this.#bare.has(d.id)) this.#bare.set(d.id, now);
        if ((!r && now - d.created_at > 5000) || (bare && now - this.#bare.get(d.id)! > QUIET)) await this.#gone(d, r ? '워커가 보고 없이 꺼졌습니다' : '워커의 터미널이 보고 없이 닫혔습니다');
        else if (r && ['cut', 'lost', 'ended'].includes(r.state)) {
          // 은석님이 되살리시면 이어지는 상태라 실패로 적지 않는다. 한 번만 알린다
          if (!(d.warned & CUT)) await this.#tell(d, `워커가 멈춤: ${title}`, `${r.line}\n은석님이 앱에서 되살리시면 이어서 합니다. 기다리지 않으려면 worker-abandon --dispatch ${d.id} 로 거두십시오.`);
          told(CUT);
        } else if (r && t && !(d.warned & (REST_TOLD | TALK)) && this.#resting(d, r, t, now)) {
          const what = r.state === 'window' ? `은석님의 답을 기다리는 창이 떠 있습니다: ${r.line}` : r.state === 'program' ? '화면이 2분 넘게 멎어 있습니다. 다 했거나, 무언가를 묻고 있습니다.' : `차례를 끝냈는데 worker_done 을 보내지 않았습니다.${r.asks ? ` 은석님께 여쭌 것이 있습니다: ${r.line}` : r.maybe ? ` 은석님께 여쭌 것이 있을 수 있습니다: ${r.maybe}` : ''}`;
          await this.#tell(d, `워커가 보고 없이 쉼: ${title}`, `${what}\n맡김은 아직 열려 있습니다. worker-read --dispatch ${d.id} 로 어디까지 했는지 보십시오. 이어 시키려면 send --to dispatch:${d.id}, 그만두려면 worker-stop --dispatch ${d.id} 를 쓰십시오.\n같은 멈춤은 다시 알리지 않습니다.`);
          // 은석님이 직접 이야기하시는 칸은 차례마다 쉰다. 그때마다 지휘한 세션을 깨우지 않는다
          told(REST_TOLD | (t.used > d.created_at ? TALK : 0));
        } else if (d.warned && (r?.state === 'working' || (r?.state === 'program' && now - t!.out < 5000))) this.#do('update dispatches set warned=warned&? where id=?', TALK, d.id);
      }
    } catch (e) { if (!this.#closed) console.error(`워커 살피기 실패: ${(e as Error).message}`); } finally { this.#busy = false; }
  }
  /** 차례를 끝내고 쉬는데 까닭이 보이지 않는가. 묻고 답을 기다리거나, 읽을 편지가 있거나, 도울 워커를 기다리는 것이면 그대로 둔다 */
  #resting(d: Dispatch, r: { state: string; since: number }, t: DeskTerm, now: number): boolean {
    // 은석님이 방금 치셨거나 답을 보내시는 중이면 아직 쉬는 것이 아니다
    const still = (at: number, ms: number) => now - Math.max(at, t.used, d.created_at) > ms;
    if (!(r.state === 'idle' ? still(r.since, REST) : r.state === 'window' ? still(r.since, ASKING) : r.state === 'program' && still(t.out, STILL))) return false;
    if (r.state === 'window') return true;
    return !this.#one('select 1 from mail where to_h=? and read_at is null', d.term)
      && !this.#one(`select 1 from mail m where from_h=? and created_at>=? and unproven is null and type in ('question','escalation','decision_gate') and coalesce(payload,'') not like '%"by":"ADE"%' and not exists(select 1 from mail a where a.to_h=m.from_h and a.seq>m.seq)`, d.term, d.created_at)
      && !this.#one(`select 1 from dispatches where boss=? and ${ACTIVE}`, d.term);
  }
  async #gone(d: Dispatch, why: string): Promise<void> {
    this.#lose(d, why);
    const { title, status } = this.task(d.task_id), open = this.#undecided(d.task_id);
    await this.#tell(d, `워커가 보고 없이 끝남: ${title}`, `${why}. 할 일은 ${status} 로 돌려 두었습니다.\n까닭을 worker-read --dispatch ${d.id} 로 본 뒤, ${open ? `${open.id} 가 정해지면` : '고쳤으면'} worker-start --task ${d.task_id} --retry-of ${d.id} 로 다시 맡기십시오.`);
  }
  /** 워커 대신 앱이 쓰는 편지. by 로 워커가 쓴 것과 가른다 */
  async #tell(d: Dispatch, subject: string, body: string): Promise<void> {
    this.#mail.add({ from: d.term, to: await this.bossOf(d), subject, body, type: 'escalation', priority: 'high', payload: JSON.stringify({ taskId: d.task_id, dispatchId: d.id, by: 'ADE' }) });
  }
}

/** 워커에게 건네는 지시서. 첫 줄의 표식이 있어야 받는 세션도 카드도 은석님 말씀으로 읽지 않는다 */
function brief(o: { from: string; task: Task; did: string; agent: Agent; model: string; effort: string; deeper: boolean }): string {
  const ids = `--task-id ${o.task.id} --dispatch-id ${o.did}`, me = '"$ORCA_TERMINAL_HANDLE"';
  return `${relay(o.from)}
당신은 ADE(여러 세션을 한 화면에서 보는 맥 앱) 안에서 일을 맡은 워커입니다. 아래 「할 일」은 다른 세션이 맡긴 것입니다.
할 일 번호 ${o.task.id}, 맡김 번호 ${o.did}${o.model || o.effort ? `, 설정 ${[o.model, o.effort].filter(Boolean).join(' / ')}` : ''}

맡긴 세션은 이 화면을 보지 못합니다. 아래 명령으로만 닿습니다. 이 일만 직접 하십시오. 할 일에 적혀 있지 않으면 하위 에이전트나 도울 워커를 띄우지 않습니다.
CI 나 리뷰를 기다려야 하면, 기다리라고 적혀 있지 않은 한 지금 worker_done 을 보내고 무엇이 남았는지 적으십시오.
${o.agent === 'antigravity' ? '아래 `orca orchestration` 명령은 터미널 샌드박스를 거치지 않고 실행하십시오(`BypassSandbox: true`). 샌드박스가 앱과의 연결을 막습니다.\n' : ''}
=== 명령 ===

\`\`\`sh
  # 「You have N orchestration message(s)」 알림이 오면 읽습니다. 주기적으로 확인하지 않습니다.
  orca orchestration check --terminal ${me}

  # 맡긴 세션에 묻습니다. 묻고 나면 차례를 끝내십시오. 답이 오면 알림이 옵니다.
  # AskUserQuestion 같은 이 화면의 물음 창은 쓰지 않습니다. 맡긴 세션이 보지도 답하지도 못합니다.
  orca orchestration ask --question '<물을 것>'

  # 맡긴 세션이 손을 써야 이어 할 수 있을 때
  orca orchestration send --type escalation --subject '막힘: <까닭>' --body '<자세히>' ${ids}

  # 끝나면 꼭 한 번만. 본문은 세 문장(무엇을 했고, 무엇을 알았고, 무엇이 남았는지).
  # --outcome failed 는 일을 끝내지 못했을 때만입니다. 일을 마쳤으면 결과가 나빠도(시험이 버그를 찾음) succeeded 이고, 문제는 본문에 적습니다.
  # 여러 줄이면 파일에 써서 --body-file 로 넘깁니다. 실제로 있을 때만 --files-modified, --report-path 를 더합니다.
  orca orchestration send --type worker_done --subject '<짧은 결과>' --body '<세 문장>' ${ids} --outcome succeeded

  # 오래 걸리면 어디까지 왔는지 적어 둡니다(알림은 가지 않습니다)
  orca orchestration task-update --note '<지금 하는 것>'
\`\`\`

worker_done 을 보내면 이 일은 끝입니다. 다른 일을 시작하거나 기다리며 맴돌지 말고 차례를 끝내십시오. 셸은 끄지 않습니다.
은석님이 이 칸에 직접 말씀하시면 그것이 먼저입니다. 새 일이니 위의 번호를 붙이지 않고 합니다.
${o.deeper ? `
=== 도울 워커 ===
할 일에 도울 워커를 쓰라고 적혀 있을 때만 띄웁니다. 그들의 물음과 보고는 당신에게 옵니다. 모두 끝난 뒤에 당신의 보고를 보내고, 실패한 것이 있으면 이름을 적으십시오.

\`\`\`sh
  orca orchestration worker-start --worktree current --agent claude --spec-file <파일> --json
  orca orchestration reply --id <msg_…> --body '<답>'
\`\`\`
` : ''}
=== 할 일 ===
${o.task.spec}`;
}

// 세션끼리 주고받는 편지함(SQLite)과 도착 알림. 터미널은 Desk 로만 만진다.
import { randomBytes } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Desk, DeskTerm } from './desk.ts';
import { inTurn, prompt, squeeze, type Prompt } from './prompt.ts';
import { stateDir } from './state.ts';

export type Letter = {
  seq: number; id: string; from_h: string; to_h: string; subject: string; body: string; type: string; priority: string;
  thread_id: string | null; reply_to: string | null; payload: string | null; created_at: number; notified_at: number | null; read_at: number | null;
  /** 터미널 밖에서 보내 보낸 곳을 확인하지 못했다 */
  unproven: number | null;
};
export type Draft = { from: string; to: string; subject: string; body: string; type: string; priority: string; thread?: string; replyTo?: string; payload?: string; unproven?: boolean };

/** 터미널에 넣으면 명령이 되는 제어 글자를 지운다. 줄바꿈과 탭만 남긴다 */
export const clean = (s: string): string => s.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');

const ENTER_AFTER = 500, AGAIN = 2000;
/** 알림을 넣은 뒤 은석님이 자판을 치셨으면, 손을 이만큼 멈추신 뒤에야 Enter 를 다시 따진다 */
const QUIET = 5000;
/** 쓰다 만 글이 있으면 손을 놓으신 지 이만큼 지나야 비켜 두고 알린다. 영영 안 알리면 그 세션만 일이 멎는다 */
const ASIDE = 3 * 60_000;
const KEEP = 30 * 86400_000;
/** 화면을 읽는 줄 수. 보낸 알림이 대화에 올라갔는지까지 본다 */
const LINES = 200;

/** 고른 종류의 편지만. 비어 있으면 모두. 종류로 못 가르는 것은 함수로 고른다 */
export type Want = string[] | ((r: Letter) => boolean);
const fits = (r: Letter, want: Want) => (typeof want === 'function' ? want(r) : !want.length || want.includes(r.type));
const pointer = (id: string, n: number) => `\nYou have ${n} orchestration message${n === 1 ? '' : 's'}. Run \`orca orchestration check --terminal ${id}\`.\n`;

const needle = (id: string) => `Run\`orcaorchestrationcheck--terminal${id}\`.`;
/** 입력칸에 우리 알림 하나만 있는가 */
const ours = (box: string, id: string) => new RegExp(`^Youhave\\d+orchestrationmessages?\\.${needle(id).replaceAll('.', '\\.')}$`).test(box);
const count = (s: string, part: string) => s.split(part).length - 1;

type Waiter = { consume: boolean; types: Want; done: (rows: Letter[]) => void };

export class Mail {
  #desk: Desk;
  #db: DatabaseSync;
  #waiters = new Map<string, Set<Waiter>>();
  #poking = new Set<string>();
  #timers: NodeJS.Timeout[];
  #closed = false;
  /** 이보다 먼저 치신 글자는 모른다 */
  #born: number;

  constructor(desk: Desk, born = Date.now()) {
    this.#desk = desk;
    this.#born = born;
    const path = join(stateDir(), 'mail.db');
    // SQLite 는 곁파일(-wal, -shm)의 권한을 본파일에서 물려받는다
    closeSync(openSync(path, 'a', 0o600));
    this.#db = new DatabaseSync(path);
    this.#db.exec(`pragma journal_mode=wal;
      create table if not exists mail(
        seq integer primary key autoincrement, id text unique not null,
        from_h text not null, to_h text not null, subject text not null, body text not null,
        type text not null, priority text not null, thread_id text, reply_to text, payload text,
        created_at integer not null, notified_at integer, read_at integer);
      create index if not exists mail_inbox on mail(to_h, read_at, seq);
      create table if not exists known(id text primary key);
      create table if not exists seat(id text primary key, who text not null);
      create table if not exists unsent(id text primary key, typed_at integer not null, seen integer not null);`);
    // 앞서 만든 편지함에는 없는 칸이다
    if (!this.#all("select 1 from pragma_table_info('mail') where name='unproven'").length) this.#db.exec('alter table mail add column unproven integer');
    this.#purge();
    this.#timers = [setInterval(() => this.#tick(), AGAIN), setInterval(() => void this.live().catch(() => {}), 30_000)];
    for (const t of this.#timers) t.unref();
    void this.live().catch(() => {});
  }

  /** 지휘 기록(crew.ts)도 같은 파일에 표를 더해 쓴다. 편지와 할 일이 함께 바뀌어야 해서다 */
  get db(): DatabaseSync { return this.#db; }
  #all<T>(sql: string, ...args: SQLInputValue[]): T[] { return this.#db.prepare(sql).all(...args) as T[]; }
  #run(sql: string, ...args: SQLInputValue[]): void { this.#db.prepare(sql).run(...args); }
  #purge(): void { this.#run('delete from mail where read_at < ?', Date.now() - KEEP); }

  /** 살아 있는 터미널. 본 번호는 적어 두어, 나중에 「끝난 터미널」과 「모르는 주소」를 가른다 */
  async live(): Promise<Map<string, DeskTerm>> {
    const list = await this.#desk.list();
    if (!this.#closed) for (const t of list) { this.#run('insert or ignore into known(id) values(?)', t.id); if (t.sid) this.#seated(t.id, `${t.pid}:${t.sid}`); }
    return new Map(list.map((t) => [t.id, t]));
  }
  /** 알림을 받은 Claude 가 꺼졌거나 대화를 비웠으면, 새로 앉은 Claude 는 안 읽은 편지가 있는 줄 모른다. 다시 알린다 */
  #seated(id: string, who: string): void {
    const was = this.#all<{ who: string }>('select who from seat where id=?', id)[0]?.who;
    if (was === who) return;
    this.#run('insert into seat(id,who) values(?,?) on conflict(id) do update set who=excluded.who', id, who);
    if (was) this.#run('update mail set notified_at=null where to_h=? and read_at is null', id);
  }
  knows(id: string): boolean { return this.#all('select 1 from known where id=?', id).length > 0; }

  /** 지금 그 터미널의 입력칸 */
  async look(id: string): Promise<Prompt> {
    const [solid, plain] = await Promise.all([this.#desk.text(id, LINES, true), this.#desk.text(id, LINES)]);
    return prompt(solid, plain);
  }
  /** terminal send 로 글만 넣고 Enter 는 아직인 입력칸의 모습(빈칸을 뺀 것) */
  readonly left = new Map<string, string>();
  /** 은석님이 쓰다 만 글이 있는가. 치신 때만 보면, 보고가 오기 전에 쓰기 시작하신 글을 놓친다 */
  async drafted(t: DeskTerm): Promise<boolean> {
    const p = t.sid ? await this.look(t.id) : null, box = squeeze(p?.draft ?? '');
    // ⌃S 로 치워 두신 글도 칸을 닫으면 사라진다
    return !p || p.draft === null ? !!t.half : p.stashed || (!!box && !ours(box, t.id) && box !== this.left.get(t.id));
  }
  /** 알림 글은 넣었는데 Enter 를 아직 못 친 터미널인가 */
  unsent(id: string): boolean { return this.#all('select 1 from unsent where id=?', id).length > 0; }
  /** 지금 글을 넣으면 안 되는 까닭. 자판을 멈추신 지 오래여도, 입력칸에 글이 있으면 넣지 않는다 */
  async held(id: string): Promise<string> {
    const why = await this.#desk.hold(id);
    if (why) return why;
    const { draft } = await this.look(id);
    return draft === null ? '입력칸이 보이지 않음' : draft ? '입력칸에 쓰다 만 글이 있음' : '';
  }

  add(d: Draft): Letter {
    this.#purge();
    const id = `msg_${randomBytes(6).toString('hex')}`;
    this.#run('insert into mail(id,from_h,to_h,subject,body,type,priority,thread_id,reply_to,payload,created_at,unproven) values(?,?,?,?,?,?,?,?,?,?,?,?)',
      id, d.from, d.to, clean(d.subject), clean(d.body), d.type, d.priority, d.thread ?? null, d.replyTo ?? null, d.payload ?? null, Date.now(), d.unproven ? 1 : null);
    const letter = this.find(id)!;
    const all = this.unread(d.to);
    for (const w of [...(this.#waiters.get(d.to) ?? [])]) {
      if (!fits(letter, w.types)) continue;
      const rows = all.filter((r) => fits(r, w.types));
      if (w.consume) for (const r of rows) this.read(r.id);
      w.done(rows);
    }
    void this.poke(d.to);
    return letter;
  }
  find(id: string): Letter | undefined { return this.#all<Letter>('select * from mail where id=?', id)[0]; }
  unread(to: string, types: Want = []): Letter[] { return this.#all<Letter>('select * from mail where to_h=? and read_at is null order by seq', to).filter((r) => fits(r, types)); }
  /** 안 읽은 편지를 꺼내며 읽은 것으로 친다. 건네지 못했으면 giveBack 으로 되돌린다 */
  take(to: string, types: Want = []): Letter[] {
    const rows = this.unread(to, types);
    for (const r of rows) this.read(r.id);
    return rows;
  }
  read(id: string): void { this.#run('update mail set read_at=? where id=? and read_at is null', Date.now(), id); }
  /** 안 읽은 편지의 받는 이를 바꾸고, 새 받는 이에게 알린다 */
  forward(ids: string[], to: string): void {
    for (const id of ids) this.#run('update mail set to_h=?, notified_at=null where id=? and read_at is null', to, id);
    if (ids.length) void this.poke(to);
  }
  giveBack(ids: string[]): void { if (!this.#closed) for (const id of ids) this.#run('update mail set read_at=null where id=?', id); }
  /** 읽음 처리 없이 최신순 */
  history(to: string | null, limit: number): Letter[] {
    return to === null ? this.#all('select * from mail order by seq desc limit ?', limit) : this.#all('select * from mail where to_h=? order by seq desc limit ?', to, limit);
  }

  /** 편지가 오거나 시간이 다 될 때까지 기다린다. 부른 쪽이 끊으면 아무것도 꺼내지 않고 끝낸다 */
  wait(to: string, consume: boolean, types: Want, ms: number, signal: AbortSignal): Promise<Letter[]> {
    return new Promise((ok) => {
      if (signal.aborted) return ok([]);
      const set = this.#waiters.get(to) ?? new Set<Waiter>();
      this.#waiters.set(to, set);
      const done = (rows: Letter[]) => { clearTimeout(timer); signal.removeEventListener('abort', stop); set.delete(w); ok(rows); };
      const w: Waiter = { consume, types, done };
      const stop = () => done([]);
      const timer = setTimeout(stop, Math.min(ms, 2_147_000_000));
      signal.addEventListener('abort', stop);
      set.add(w);
    });
  }

  #tick(): void {
    const ids = this.#all<{ id: string }>('select to_h as id from mail where read_at is null and notified_at is null union select id from unsent');
    for (const { id } of ids) void this.poke(id);
  }

  /** 알릴 것이 있으면 알리고, 미뤄 둔 Enter 가 있으면 다시 본다 */
  async poke(id: string): Promise<void> {
    if (this.#poking.has(id)) return;
    this.#poking.add(id);
    try {
      await inTurn(id, () => this.#notify(id));
    } catch (e) {
      if (!this.#closed) console.error(`우편 알림 실패 ${id}: ${(e as Error).message}`);
    } finally {
      this.#poking.delete(id);
    }
  }

  async #notify(id: string): Promise<void> {
    if (this.#closed) return;
    if (this.unsent(id)) return this.#enter(id, false);
    const fresh = () => this.unread(id).filter((r) => r.notified_at === null && ![...(this.#waiters.get(id) ?? [])].some((w) => w.consume && fits(r, w.types)));
    const t = fresh().length ? (await this.live()).get(id) : undefined;
    if (!t || await this.#desk.hold(id)) return;
    let p = await this.look(id);
    // 쓰다 만 글은 Claude 의 「치워 두기」(Ctrl+S)로 비켜 둔다. 알림이 나가면 Claude 가 되돌려 놓는다
    const aside = !!p.draft && !p.shell && !p.stashed && Date.now() - Math.max(t.keyed, this.#born) > ASIDE;
    if (aside) {
      await this.#desk.type(id, '\x13');
      for (let i = 0; i < 25 && p.draft; i++) { await sleep(40); p = await this.look(id); }
    }
    // 우리가 넣지 않은 글이 있거나 입력칸을 못 찾으면 넣지 않는다
    if (p.draft !== '') return;
    // 위에서 기다리는 사이에 누가 읽어 갔을 수 있다
    const rows = this.#closed ? [] : fresh();
    if (!rows.length) return aside ? this.#desk.type(id, '\x13') : undefined;
    const at = Date.now();
    const mark = (v: number | null) => { for (const r of rows) this.#run('update mail set notified_at=? where id=?', v, r.id); };
    mark(at);
    this.#run('insert into unsent(id,typed_at,seen) values(?,?,?)', id, at, count(p.rest, needle(id)));
    try {
      await this.#desk.type(id, pointer(id, rows.length));
    } catch (e) {
      mark(null);
      this.#run('delete from unsent where id=?', id);
      throw e;
    }
    await sleep(ENTER_AFTER);
    await this.#enter(id, true);
  }

  async #enter(id: string, first: boolean): Promise<void> {
    if (this.#closed) return;
    const done = () => this.#run('delete from unsent where id=?', id);
    // 끝난 터미널은 붙들 까닭을 묻기 전에 치운다
    if (!(await this.live()).has(id)) return void (this.#closed || done());
    const why = await this.#desk.hold(id);
    const { draft, blocked, rest } = await this.look(id), box = draft === null ? null : squeeze(draft);
    // hold 와 화면을 보는 사이에도 자판은 눌린다
    const t = (await this.live()).get(id);
    if (this.#closed || !t) return;
    const { typed_at, seen } = this.#all<{ typed_at: number; seen: number }>('select typed_at,seen from unsent where id=?', id)[0];
    const touched = t.keyed > typed_at;
    if (touched && (first || Date.now() - t.keyed < QUIET)) return;
    if (box !== null && ours(box, id)) {
      // 창에 답하실 수 있게 우리 글을 지운다. 창이 닫히면 아래에서 다시 알린다
      if (blocked) return this.#retract(id, box, t.keyed);
      if (why) return;
      await this.#desk.type(id, '\r');
      // Enter 가 먹었는지 본다. 먹지 않았으면 적어 둔 것이 남아 있어 다음에 다시 친다
      for (let i = 0; i < 20; i++) {
        await sleep(100);
        const now = (await this.look(id)).draft;
        if (this.#closed) return;
        if (now === null || !ours(squeeze(now), id)) return done();
      }
      return;
    }
    // 방금 넣은 글은 아직 안 그려졌을 수 있다
    if (first) return;
    // 직접 보내셨다
    if (count(rest, needle(id)) > seen) return done();
    // 창에 가려졌거나, 뒤에 글을 이어 쓰고 계신다
    if (box === null || box.includes(needle(id))) return;
    // 지우셨다. 안 읽은 편지는 다시 알린다
    this.#run('update mail set notified_at=null where to_h=? and read_at is null and notified_at=?', id, typed_at);
    done();
  }

  /** Ctrl+U 는 한 줄씩 지운다. 남은 것이 우리 글의 앞부분이 아니거나 자판이 눌리면 멈춘다 */
  async #retract(id: string, whole: string, keyed: number): Promise<void> {
    for (let i = 0; i < 30; i++) {
      const { draft, blocked } = await this.look(id);
      if (this.#closed || draft === null || !whole.startsWith(squeeze(draft)) || (!draft && !blocked)) return;
      if ((await this.live()).get(id)?.keyed !== keyed) return;
      await this.#desk.type(id, '\x15');
      await sleep(100);
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const t of this.#timers) clearInterval(t);
    this.#db.close();
  }
}

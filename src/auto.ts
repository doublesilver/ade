// 때맞춰 살피다가 할 일이 있을 때만 세션을 하나 띄워 맡긴다. 은석님이 켜시거나, 세션이 `orca automations create` 로 만든다.
// 세션은 다른 세션과 똑같이 목록에 보이고, 물을 것이 있으면 결재함에 올라온다.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { AGENTS, line, type Agent } from './agents.ts';
import { next } from './cron.ts';
import { mask } from './mask.ts';
import { orca, ORCA_CLI } from './orca.ts';
import { keep, log, readState, stateDir } from './state.ts';
import { autoMark } from './words.ts';

export type Auto = {
  id: string; name: string; on: boolean;
  /** 몇 분마다 살피는지. rule 이 「n분마다」가 아니면 어림한 값이다 */
  every: number;
  /** 5칸 cron 과 시간대. 없거나 「n분마다」면 every 로 센다 */
  rule?: string; tz?: string;
  /** 살피는 명령. 끝난 코드 0 = 할 일 있음, 1 이고 표준오류가 비면 없음, 그 밖 = 살피지 못함. 비어 있으면 살피지 않고 띄운다 */
  check: string;
  /** 살피는 명령을 기다리는 시간(초) */
  wait?: number;
  agent?: Agent;
  folder: string;
  /** 세션을 띄우는 명령에 덧붙이는 인자 */
  args: string;
  prompt: string;
  /** 마지막으로 살핀 때 */
  at: number;
  /** 켠 때. 정해진 시각에 도는 것은 이 뒤의 첫 때를 기다린다 */
  since?: number;
  made?: number; edited?: number;
  /** 만든 세션의 터미널 번호. 은석님이 옮겨 오신 것과 예전 것은 비어 있고, 어느 세션의 것도 아니다 */
  by?: string;
  /** 만든 세션이 아닌 곳에서 고쳤거나 띄운 한도로 멈췄다. 은석님이 앱에서 켜셔야 풀린다 */
  held?: boolean;
  /** 잇달아 살피지 못한 횟수와, 살피지 못했거나 스스로 멈춘 까닭 */
  bad: number; why: string;
  /** 살핀 결과로 할 일이 나아간 것을 마지막으로 본 때. 그 전에 띄운 것은 한도에 세지 않는다 */
  moved?: number;
  /** 마지막으로 띄울 때 살피는 명령이 낸 말의 지문 */
  said?: string;
  /** 띄운 세션. 최근 것이 앞이다. slot 은 정해진 때이고, 한도는 이것으로 센다. 띄운 때로 세면 늦게 깬 날이나 몇 초 어긋난 날에 한도에 딱 맞는 규칙이 멈춘다 */
  ran: { term: string; at: number; slot?: number }[];
};
/** 살피거나 띄운 기록. 할 일이 없어 넘어간 것은 잇달아 나오므로 한 줄에 센다(times, last) */
export type Ran = {
  id: string; auto: string; n: number; title: string; status: 'dispatched' | 'completed' | 'skipped_precheck' | 'skipped_missed' | 'skipped_unavailable' | 'dispatch_failed'; trigger: 'scheduled' | 'manual';
  at: number; times: number; last: number; term: string; error: string; check: { command: string; exitCode: number; timedOut: boolean; durationMs: number } | null;
};
export type Draft = Pick<Auto, 'name' | 'rule' | 'tz' | 'check' | 'wait' | 'folder' | 'args' | 'prompt' | 'agent'>;
/** 허브가 해 주는 일 */
export type Doer = {
  open(a: Auto, line: string): Promise<string>;
  /** 그 세션이 아직 일하거나 기다리는 중인가 */
  busy(term: string): boolean;
  tell(title: string, body: string): void;
  changed(): void;
};

/** 두 시간에 이만큼 띄웠는데도 나아감이 없으면 무언가 잘못된 것이다. 토큰만 쓰며 끝없이 띄우지 않게 멈춘다 */
const MANY = 6, WITHIN = 2 * 3600_000;
/** 살피는 명령의 말에 시각 같은 것이 섞이면 늘 나아가는 것으로 보인다. 그래도 하루에 이만큼 띄웠으면 멈추고 알린다 */
const MOST = 30, DAY = 24 * 3600_000;
/** 맥이 자느라 지나친 때는 이 안에 깨면 한 번 한다. 정품과 같은 12시간 */
const LATE = 12 * 3600_000;
const KEEP_RUNS = 100;
const HOUR = 3600_000;
/** 60을 나누는 간격. 나머지는 매시 처음부터 다시 세는 cron 과 어긋난다(*\/7 은 56분 다음이 정각) */
const EVEN = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30];

/** 「*\/5 * * * *」 처럼 n분마다 도는 규칙이면 n, 아니면 0 */
const minutes = (rule = '') => { const n = Number(/^\*\/(\d+) \* \* \* \*$/.exec(rule)?.[1]); return EVEN.includes(n) ? n : rule ? 0 : NaN; };
export const nextAt = (a: Pick<Auto, 'every' | 'rule' | 'tz' | 'at' | 'since'>): number | null => (minutes(a.rule) === 0 ? next(a.rule!, a.tz ?? ZONE, Math.max(a.at, a.since ?? 0)) : a.at + a.every * 60_000);
export const ZONE = 'Asia/Seoul';
/** 언제 도는지 한 마디 */
export function spoken(every: number, rule = ''): string {
  if (minutes(rule) !== 0) return `${every}분마다`;
  const [m, h, d, mo, w] = rule.split(' '), at = `${h.padStart(2, '0')}:${m.padStart(2, '0')}에`;
  const step = h === '*' && d === '*' && mo === '*' && w === '*' && Number(/^\*\/(\d+)$/.exec(m)?.[1]);
  if (step) return step < 60 ? `매시 0분부터 ${step}분마다` : '매시 0분에';
  if (!/^\d+$/.test(m) || d !== '*' || mo !== '*') return `정해진 때(${rule})마다`;
  if (h === '*' && w === '*') return `매시 ${m}분에`;
  const day = w === '*' ? '매일' : w === '1-5' ? '평일' : /^[0-7]$/.test(w) ? `매주 ${'일월화수목금토일'[Number(w)]}요일` : '';
  return /^\d+$/.test(h) && day ? `${day} ${at}` : `정해진 때(${rule})마다`;
}
/** 그때 앞뒤로 도는 사이가 한 시간 이상인가. 하루의 마지막 회차 하나만 보고 드문 것으로 치지 않게 두 사이를 본다 */
function rare(a: Auto, slot: number): boolean {
  if (minutes(a.rule) !== 0) return a.every >= 60;
  const one = next(a.rule!, a.tz ?? ZONE, slot), two = one && next(a.rule!, a.tz ?? ZONE, one);
  return !!two && Math.min(one! - slot, two - one!) >= HOUR;
}
/** 살피지 않고 띄우면 어느 한도에 먼저 걸리는가. 가장 빽빽한 날을 보도록 첫 때부터 이틀을 센다 */
export function tooMany(rule: string, zone: string, now = Date.now()): 'two' | 'day' | '' {
  const ran: number[] = [], first = next(rule, zone, now);
  for (let t = first; t && t <= first! + 2 * DAY; t = next(rule, zone, t)) {
    if (ran.filter((x) => t! - x < WITHIN).length >= MANY) return 'two';
    if (ran.filter((x) => t! - x < DAY).length >= MOST) return 'day';
    ran.push(t);
  }
  return '';
}

/** 살피는 명령을 돌린다. 시간이 지나면 그것이 낳은 것까지 끈다. bash 만 끄면 멈춘 curl 같은 것이 돌 때마다 하나씩 쌓인다 */
const look = (cmd: string, folder: string, seconds: number) => new Promise<{ code: number; out: string; why: string; late: boolean }>((ok) => {
  const me = userInfo().username, env = { HOME: homedir(), USER: me, LOGNAME: me, LANG: 'ko_KR.UTF-8', PATH: `${homedir()}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin` };
  const p = spawn('/bin/bash', ['-c', cmd], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env, cwd: existsSync(folder) ? folder : homedir() }), said = { out: '', err: '' };
  let late = false;
  const timer = setTimeout(() => { late = true; try { process.kill(-p.pid!, 'SIGKILL'); } catch { /* 그사이 끝났다 */ } }, seconds * 1000);
  for (const [k, from] of [['out', p.stdout], ['err', p.stderr]] as const) from.setEncoding('utf8').on('data', (x: string) => { if (said[k].length < 1024 * 1024) said[k] += x; });
  p.on('error', (e) => { said.err ||= e.message; });
  p.on('close', (n) => {
    clearTimeout(timer);
    const code = late ? -1 : n ?? -1, err = said.err.trim();
    // 파이썬·노드는 터져도, 없는 명령을 파이프에 넣어도 1 이다. 표준오류에 글이 있으면 「없음」이 아니다
    ok({ code, out: said.out, late, why: code === 0 || (code === 1 && !err) ? '' : late ? `${seconds}초 안에 끝나지 않았습니다` : mask(err.split('\n').at(-1)!) || `끝난 코드 ${code}` });
  });
});

type Theirs = { id: string; name: string; enabled: boolean; prompt: string; rrule?: string; extraAgentArgs?: string; workspaceId?: string; agentId?: string; precheck?: { command?: string; timeoutSeconds?: number } | null };
async function inOrca(): Promise<Theirs[]> {
  const r = await orca('automations', 'list').catch(() => null) as { ok?: boolean; result?: { automations?: Theirs[] } } | null;
  if (!r?.ok || !r.result?.automations) throw new Error('오르카에 물어보지 못했습니다. 오르카를 켠 뒤 다시 해 주세요');
  return r.result.automations;
}

export class Autos {
  #all: Auto[] = readState<Auto[]>('autos.json', []);
  #ran: Ran[] = readState<Ran[]>('auto-runs.json', []);
  #looking = new Set<string>();
  #do: Doer;
  constructor(d: Doer) { this.#do = d; }
  get all(): readonly Auto[] { return this.#all; }
  #save(): void { keep('autos.json', this.#all); this.#do.changed(); }
  #find(id: string): Auto {
    const a = this.#all.find((x) => x.id === id);
    if (!a) throw new Error('없는 자동 처리입니다');
    return a;
  }

  /** 때가 된 것을 살핀다. 맥이 자다 깨면 밀린 것을 한 번만 살핀다 */
  async tick(now = Date.now()): Promise<void> {
    await Promise.all(this.#all.filter((a) => a.on && !this.#looking.has(a.id)).map(async (a) => {
      const due = nextAt(a);
      if (due === null || due > now) return;
      this.#looking.add(a.id);
      a.at = now;
      try {
        // 가장 오래 밀린 때가 아니라 12시간 안에 지나간 때가 있는지를 본다. 있으면 몇 번을 놓쳤든 한 번 한다
        let slot = due;
        if (a.rule && minutes(a.rule) === 0 && now - due > LATE) {
          const recent = next(a.rule, a.tz ?? ZONE, now - LATE - 1);
          if (recent === null || recent > now) return this.#note(a, 'skipped_missed', due, 'scheduled', { error: '맥이 꺼져 있거나 자는 사이에 12시간 넘게 지났습니다' });
          slot = recent;
        }
        const from = Date.now(), r = a.check ? await look(a.check, a.folder, a.wait ?? 30) : { code: 0, out: '', why: '', late: false };
        const check = a.check ? { command: a.check, exitCode: r.code, timedOut: r.late, durationMs: Date.now() - from } : null;
        // 할 일이 없었거나 말이 지난번 띄울 때와 다르면, 남은 것은 같은 일이 아니다. 여기부터 다시 센다
        const said = a.check ? createHash('sha256').update(r.out).digest('hex') : undefined;
        if (said && ((r.code === 1 && !r.why) || (r.code === 0 && a.said && a.said !== said))) a.moved = now;
        let why = r.why, what = '살피지';
        if (r.code !== 0) this.#note(a, 'skipped_precheck', slot, 'scheduled', { error: why, check });
        else if (a.on) try { await this.#start(a, now, 'scheduled', check, said, minutes(a.rule) === 0 ? slot : now); } catch (e) { why = (e as Error).message; what = '띄우지'; this.#note(a, 'dispatch_failed', slot, 'scheduled', { error: why, check }); }
        if (a.on) {
          a.bad = why ? a.bad + 1 : 0;
          a.why = why;
          // 잦은 것의 한두 번은 잠깐 끊긴 것일 수 있다. 띄엄띄엄 도는 것은 세 번을 기다리면 며칠이 간다
          if (why && a.bad === (rare(a, slot) ? 1 : 3)) this.#do.tell(`「${a.name}」을 ${what} 못하고 있습니다`, why);
        }
      } finally {
        this.#looking.delete(a.id);
        this.#save();
      }
    }));
  }
  #halt(a: Auto, why: string, held = false): void {
    Object.assign(a, { on: false, bad: 0, why }, held ? { held } : {});
    this.#do.tell(`「${a.name}」을 멈췄습니다`, why);
  }
  /** 띄우면 안 되는 까닭. wait 는 기다리면 풀리는 것, halt 는 스스로 멈춰야 하는 것, held 는 세션이 다시 켜지 못하는 것 */
  async #block(a: Auto, slot: number): Promise<{ wait?: string; halt?: string; held?: boolean }> {
    const ran = (within: number, from = 0) => a.ran.filter((r) => slot - (r.slot ?? r.at) < within && r.at >= from).length;
    if (a.ran[0] && this.#do.busy(a.ran[0].term)) return { wait: '앞서 띄운 세션이 아직 일하고 있습니다' };
    if (ran(WITHIN, a.moved) >= MANY) return { held: true, halt: `두 시간에 ${MANY}번 띄웠는데도 할 일이 남아 있어 멈췄습니다` };
    if (ran(DAY) >= MOST) return { held: true, halt: `하루에 ${MOST}번 띄워 멈췄습니다. 할 일이 정말 많은 날이면 다시 켜 주세요` };
    // 오르카가 꺼져 있으면 답이 없고, 그러면 오르카 쪽 자동화도 돌지 않는다
    return await this.there(a.id) ? { halt: '오르카에서도 같은 자동화가 켜져 있어 멈췄습니다. 한쪽만 켜 주세요' } : {};
  }
  /** 오르카에 같은 것이 켜져 있는가. 오르카가 꺼져 있어 모르면 아니라고 본다 */
  there = async (id: string): Promise<boolean> => this.orca() && (await inOrca().catch(() => [])).some((x) => x.id === id && x.enabled);
  async #start(a: Auto, now: number, trigger: Ran['trigger'], check: Ran['check'] = null, said?: string, slot = now): Promise<Ran | null> {
    const { wait, halt, held } = await this.#block(a, slot);
    // 묻는 사이에 꺼졌으면(다른 세션이 고쳤거나 지운 때) 새 지침으로 띄우지 않는다
    if (trigger === 'scheduled' && !a.on) return null;
    this.#find(a.id);
    // 손으로 돌리는 것은 부른 쪽에 까닭을 말하면 되고, 켜 둔 것까지 끌 일은 아니다
    if (trigger === 'manual' && (wait || halt)) throw new Error(wait ?? halt);
    if (wait) { this.#note(a, 'skipped_unavailable', now, trigger, { error: wait, check }); return null; }
    if (halt) { this.#halt(a, halt, held); return null; }
    const file = this.#file(a.id);
    writeFileSync(file, `${autoMark(a.name)}\n${a.prompt}`, { mode: 0o600 });
    // 지침은 여러 줄이라 치지 않고 파일로 건넨다
    const term = await this.#do.open(a, line(a.agent ?? 'claude', { args: a.args }, file));
    a.ran = [{ term, at: now, ...(slot !== now ? { slot } : {}) }, ...a.ran].slice(0, MOST);
    if (said) a.said = said;
    log('자동 처리', '');
    return this.#note(a, 'dispatched', now, trigger, { term, check });
  }
  #file = (id: string): string => join(stateDir('autos'), `${id.replace(/[^\w-]/g, '')}.txt`);
  /** 잇달아 넘어간 것은 앞줄에 더한다. 5분마다 도는 것이 하루에 288줄씩 쌓이면 볼 수가 없다 */
  #note(a: Auto, status: Ran['status'], at: number, trigger: Ran['trigger'], more: Partial<Ran> = {}): Ran {
    const mine = this.#ran.filter((r) => r.auto === a.id), was = mine[0];
    if (was && was.status === status && status.startsWith('skipped') && was.error === (more.error ?? '')) { Object.assign(was, { times: was.times + 1, last: at, check: more.check ?? null }); keep('auto-runs.json', this.#ran); return was; }
    const n = (was?.n ?? 0) + 1, r: Ran = { id: randomUUID(), auto: a.id, n, title: `${a.name} run ${n}`, status, trigger, at, times: 1, last: at, term: '', error: '', check: null, ...more };
    // 살피거나 띄우는 사이에 지워졌으면 적을 데가 없다
    if (!this.#all.includes(a)) return r;
    const old = new Set(mine.slice(KEEP_RUNS - 1));
    this.#ran = [r, ...this.#ran.filter((x) => !old.has(x))];
    keep('auto-runs.json', this.#ran);
    return r;
  }
  /** 살피고 띄운 기록. 최근 것이 앞이다. 띄운 세션이 할 일을 마쳤는지는 물을 때 본다 */
  runs(id = ''): readonly Ran[] {
    const done = this.#ran.filter((r) => r.status === 'dispatched' && Date.now() - r.at > 30_000 && !this.#do.busy(r.term));
    for (const r of done) r.status = 'completed';
    if (done.length) keep('auto-runs.json', this.#ran);
    return id ? this.#ran.filter((r) => r.auto === id) : this.#ran;
  }
  /** 아직 도는 것으로 보이는 기록을 끝난 것으로 적는다. 세션은 건드리지 않는다 */
  cancel(id: string, run: string): Ran {
    const r = this.runs(id).find((x) => x.id === run);
    if (!r) throw new Error('없는 실행 기록입니다');
    if (r.status === 'dispatched') { Object.assign(r, { status: 'dispatch_failed', error: '취소했습니다' }); keep('auto-runs.json', this.#ran); }
    return r;
  }
  /** 지금 한 번 띄운다. 살피는 명령은 거치지 않는다 */
  async run(id: string): Promise<Ran> {
    const a = this.#find(id);
    if (this.#looking.has(id)) throw new Error('지금 살피는 중입니다. 잠시 뒤 다시 해 주세요');
    this.#looking.add(id);
    try { return (await this.#start(a, Date.now(), 'manual'))!; } finally { this.#looking.delete(id); this.#save(); }
  }
  /** 새로 만든다. 꺼진 채로 적고, 켜는 것은 turn 이 한다 */
  make(d: Draft & { by?: string }): Auto {
    const now = Date.now(), a: Auto = { ...d, id: randomUUID(), on: false, every: this.#every(d), at: 0, made: now, edited: now, bad: 0, why: '', ran: [] };
    this.#all.push(a);
    this.#save();
    return a;
  }
  /** hold 는 만든 세션이 아닌 곳에서 고친 까닭. 있으면 고치면서 끈다 */
  edit(id: string, patch: Partial<Draft>, hold = ''): Auto {
    const a = this.#find(id), now = Date.now();
    // 규칙이 틀려 던질 수 있는 셈을 먼저 한다. 반만 고쳐진 채 남지 않게
    const again = patch.rule || patch.tz ? { every: this.#every({ ...a, ...patch }), since: now } : {};
    Object.assign(a, patch, again, { edited: now }, hold ? { on: false, held: true, bad: 0, why: hold } : {});
    this.#save();
    return a;
  }
  #every({ rule = '', tz = ZONE }: Pick<Draft, 'rule' | 'tz'>): number {
    const n = minutes(rule);
    if (n) return n;
    const one = next(rule, tz, Date.now()), two = one && next(rule, tz, one);
    if (!one || !two) throw new Error(`돌아올 때가 없는 규칙입니다: ${rule}`);
    return Math.round((two - one) / 60_000);
  }
  remove(id: string): void {
    // 지금 살피는 중이면 끝난 뒤에 띄우지 않게 한다
    this.#find(id).on = false;
    this.#all = this.#all.filter((a) => a.id !== id);
    this.#ran = this.#ran.filter((r) => r.auto !== id);
    rmSync(this.#file(id), { force: true });
    keep('auto-runs.json', this.#ran);
    this.#save();
  }

  /** 둘 다 켜져 있으면 같은 일을 두 세션이 집는다. 오르카 쪽이 꺼진 것을 보고 나서 켠다 */
  async turn(id: string, on: boolean, app = true): Promise<void> {
    const a = this.#find(id);
    if (on && this.orca()) {
      const theirs = async () => (await inOrca()).some((x) => x.id === id && x.enabled);
      if (await theirs()) await orca('automations', 'edit', '--id', id, '--disabled').catch(() => null);
      if (await theirs()) throw new Error('오르카 쪽이 꺼지지 않아 켜지 않았습니다. 오르카에서 먼저 꺼 주세요');
    }
    Object.assign(a, { on, bad: 0, why: !on && a.held ? a.why : '' }, on ? { held: false, at: a.check ? 0 : Date.now(), since: Date.now() } : {});
    // 띄운 셈은 은석님이 앱에서 켜실 때만 처음부터다. 세션이 껐다 켜서 한도를 늘리지 못하게
    if (on && app) a.ran = a.ran.map((r) => ({ term: r.term, at: Math.min(r.at, Date.now() - DAY) }));
    log(on ? '자동 처리 켬' : '자동 처리 끔', '');
    this.#save();
    if (on) void this.tick();
  }
  orca = (): boolean => existsSync(ORCA_CLI);

  /** 오르카에 걸어 두신 것을 꺼진 채로 옮겨 적는다. 「n분마다 살피고 있으면 띄우기」 꼴만 옮긴다 */
  async bring(): Promise<void> {
    for (const o of await inOrca()) {
      const every = minutes(o.rrule || 'x'), folder = o.workspaceId?.split('::')[1];
      const agent = (o.agentId ?? 'claude') as Agent;
      if (!every || !folder || !o.precheck?.command || !(agent in AGENTS) || this.#all.some((a) => a.id === o.id)) continue;
      this.#all.push({ id: o.id, name: o.name.replace(/\s*\(\d+분\)$/, ''), on: false, every, rule: o.rrule, check: o.precheck.command, wait: o.precheck.timeoutSeconds ?? 30, agent, folder, args: o.extraAgentArgs ?? '', prompt: o.prompt.replace('Orca 자동화', 'ADE 자동 처리'), at: 0, bad: 0, why: '', ran: [] });
    }
    this.#save();
  }
}

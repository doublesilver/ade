// 터미널·세션·카드·배치를 한데 모아 화면에 보일 것을 만든다. 화면은 여기서 준 것을 그리기만 한다.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, statSync, watch } from 'node:fs';
import { join } from 'node:path';
import { Autos, spoken, type Auto } from './auto.ts';
import { bindBots, listBots, readBot, remember } from './bots.ts';
import { pages } from './browser/state.ts';
import { board, clear, deps, doubt, want, type Board, type Card, type Drawn } from './cards.ts';
import type { DeskTerm, Room } from './desk.ts';
import type { Info } from './host.ts';
import { branchOf } from './git.ts';
import { command, spec, typeWhenReady } from './launch.ts';
import { live, sys, tilde, untilde, type Live } from './live.ts';
import { mask } from './mask.ts';
import { asleepAt, closeThere, layoutOf, theirs, unsaid, type Theirs } from './orca.ts';
import { pick, type Choice } from './pick.ts';
import { carry, fresh, home, lend, lent, rushed, take } from './hands.ts';
import { entered, halfway, inTurn, prompt } from './prompt.ts';
import { clean, isIt, send, type Door, type Sent } from './send.ts';
import { plainName, toSession, transcriptOf } from './sources.ts';
import { answered, log, put, trouble, type Reason } from './state.ts';
import { Tabs, type Closed, type Meta, type Tab } from './tabs.ts';
import { talk, type Talk } from './talk.ts';
import type { Terms } from './terms.ts';
import { digest, effortOf, known, pending, within, type Due } from './transcript.ts';

/** program: 셸에서 Claude 아닌 것이 돌고 있음 · cut: 일하던 Claude 가 꺼지고 빈 셸만 남음 · ended: 셸이 끝남 · lost: 맥이나 상주 프로세스가 꺼짐 */
export type RowState = 'window' | 'working' | 'background' | 'idle' | 'shell' | 'program' | 'starting' | 'cut' | 'ended' | 'lost';
export type Row = {
  term: string; tab: string; folder: string; name: string;
  /** 은석님이 직접 붙이신 이름인가 */
  named: boolean;
  state: RowState;
  /** 답하실 것의 수. 사흘 넘은 것은 보채지 않게 세지 않는다 */
  asks: number;
  /** 카드가 은석님을 기다리는 칸에 있는가. 사흘 넘은 물음과, 물음 없이 한도나 오류로 멈춘 것도 든다 */
  held: boolean;
  /** 답하실 것이 있는지 아직 모르는가와, 있을 수 있으면 그 까닭(doubt) */
  unsure: boolean;
  maybe: string;
  /** 지금 어떤지 한 줄 */
  line: string;
  /** 이 상태가 된 때 */
  since: number;
  /** 마지막으로 보신 뒤에 끝났다 */
  fresh: boolean;
  sid: string;
  /** 세션이 걸어 둔 예약의 다음 때(이른 것부터). 닫혀 있는 동안에는 울리지 않는다 */
  wakes: Due[];
  /** 이 세션이 브라우저로 연 화면이 있다 */
  web: boolean;
  /** 꺼진 칸인데 같은 대화가 다른 곳에 열려 있다. 되살릴 것이 없다 */
  twin: boolean;
  /** 봇의 칸이면 그 봇의 이름 */
  bot: string;
};
export type View = {
  tabs: readonly Tab[]; rows: Row[]; error: string;
  /** 은석님이 아셔야 할 탈(읽지 못한 기록, 적지 못한 기록) */
  notice: string[];
  /** 폴더마다 지금 보고 있는 브랜치. 저장소가 아니면 없다 */
  branches: Record<string, string>;
  closed: { term: string; name: string; folder: string; at: number }[];
  bots: { name: string; about: string; broken: string }[];
  autos: (Pick<Auto, 'id' | 'name' | 'on' | 'every' | 'at' | 'bad' | 'why' | 'check' | 'prompt'> & { /** 언제 도는지 한 마디 */ when: string; term: string; /** 오르카에서 옮겨 와, 켜면 그쪽을 끄는 것인가 */ theirs: boolean })[];
};
/** more: 카드가 바로 이어서 간다. 목록만 먼저 그리면 「답하실 것이 없습니다」가 잠깐 비친다 */
export type Push = { ev: 'view'; view: View; more: boolean } | { ev: 'board'; board: Board } | { ev: 'notify'; id: string; title: string; body: string; path: string; silent?: boolean } | { ev: 'badge'; count: number };
/** 닫기 전에 보여 드릴 것 */
export type CloseAsk = { name: string; line: string; working: boolean; running: string[]; wakes: Due[]; asks: string[]; unsure: boolean; maybe: string; /** 목록을 읽지 못한 까닭. 도는 중인지 모른다 */ blind: string };
export type Open = { id?: string; folder: string; claude: boolean; near?: string; dir?: 'row' | 'col'; sid?: string; size?: { cols: number; rows: number };
  /** 봇을 띄울 때 그 이름 */
  bot?: string;
  /** 자동 처리가 띄울 때: 그 이름과 셸에 칠 줄 */
  auto?: { name: string; line: string };
};

/** 오르카에서 옮겨 올 수 있는 세션. name 은 목록에 보일 이름이고, own 은 은석님이 붙이신 이름이다 */
export type Coming = Theirs & { own: string; line: string; asks: number; wakes: Due[] };

/** Claude 가 뜨기 전에 막아서는 창들. 셋 다 기본 선택이 「끝내기」이거나 되돌릴 수 없어, 기계가 대신 누르지 않고 알리기만 한다 */
const GATES: [RegExp, string][] = [
  [/Trust this folder\?|Do you trust the files/, '이 폴더를 믿을지 묻는 창이 떠 있습니다'],
  [/belongs to another account/, '다른 계정에서 하던 대화라는 창이 떠 있습니다. 「Copy to … and continue」를 고르시면 이어집니다'],
  [/Resume from summary|Resume full session/, '요약해서 이을지 통째로 이을지 묻는 창이 떠 있습니다'],
];

/** 되살린 Claude 가 한참 뜨지 않을 때. 앱이 모르는 창에 멈춰 있을 수 있다 */
const SLOW = '뜨는 데 오래 걸립니다. 무엇을 묻고 있는지 터미널을 봐 주세요';

/** 이 셸이 명령을 기다리는가. 앞에서 도는 것이 있거나 셸이 스스로 읽는 중(read)이면, 누르신 Enter 는 먼저 온 명령에 들어간다 */
function waiting(pid: number): boolean {
  const run = (f: string, ...a: string[]) => { try { return execFileSync(f, a, { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
  const [stat = '', tty = ''] = pid ? run('/bin/ps', '-o', 'stat=,tty=', '-p', String(pid)).trim().split(/\s+/) : [];
  return stat.includes('+') && / -icanon\b/.test(run('/bin/stty', '-f', `/dev/${tty}`, '-a'));
}
/** 상태 신호에서 글을 꺼낸다(OSC 7501, 글은 base64) */
const field = (raw: string, k: string) => {
  const v = new RegExp(`(?:^|:)${k}=([^:]*)`).exec(raw)?.[1] ?? '';
  return k === 'msg' || k === 'title' ? mask(Buffer.from(v, 'base64').toString('utf8')) : v;
};
const running = (i: Info) => Object.entries(i.said).filter(([id, d]) => id && field(d, 'state') === 'working').map(([, d]) => field(d, 'title')).filter(Boolean);
const mine = (c: Card) => c.lane === '답할 것' || c.lane === '손이 필요한 것';
/** 예약이 울리지 못하고 줄 서는 때 */
const busy = (l: Live) => l.status === 'busy' || l.status === 'waiting';
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
/** 명령의 앞부분만. 뒤에는 열쇠나 비밀번호가 실리기도 한다 */
const brief = (cmd: string) => { const [first = '', ...rest] = mask(cmd).split(/\s+/); return [first.split('/').at(-1), ...rest.slice(0, 3)].join(' ').slice(0, 60); };

export class Hub {
  readonly tabs = new Tabs();
  readonly terms: Terms;
  /** 은석님이 자판을 치신 때 */
  readonly keyed = new Map<string, number>();
  /** 은석님이 마지막으로 치시거나 답하신 때와, 보내지 않은 글이 남았는가. 곧 배치 파일에 적는다 */
  #used = new Map<string, { typed: number; half: boolean }>();
  #noting = new Map<string, NodeJS.Timeout>();
  /** 화면마다 지금 보고 계신 터미널 */
  readonly looking = new Map<object, { terms: string[]; front: boolean }>();
  on: (p: Push) => void = () => {};
  view: View = { tabs: [], rows: [], closed: [], branches: {}, autos: [], bots: [], error: '', notice: [] };
  board: Board = { cards: [], error: '' };
  #infos = new Map<string, Info>();
  #lives: Live[] = [];
  /** 브라우저로 연 화면이 있는 터미널 */
  #webs = new Set<string>();
  #since = new Map<string, { state: RowState; at: number }>();
  /** 이때까지는 Claude 가 뜨는 중으로 본다. 등록부에 적히기까지 잠깐을 「빈 셸」로 보이지 않기 위해서다 */
  #boot = new Map<string, number>();
  /** 하던 대화를 이어 띄우는 터미널. 끝내 뜨지 않으면(failed) 다시 되살리실 수 있어야 한다 */
  #tried = new Map<string, { sid: string; failed: boolean }>();
  /** 띄우는 명령을 치기 전에 은석님이 치신 글. 먼저 들어가면 명령에 붙어 Claude 가 뜨지 않는다 */
  #held = new Map<string, string[]>();
  /** Claude 가 없는 셸 앞에서 도는 프로그램 */
  #fronts = new Map<string, { at: number; cmd: string }>();
  /** 일하던 Claude 가 사라진 때. 계정을 바꾸느라 잠깐 꺼진 것인지 보고 나서 알린다 */
  #gone = new Map<string, number>();
  /** 닫는 중인 터미널과, 거기서 꺼지고 있는 Claude */
  #closing = new Set<string>();
  #ending = new Set<number>();
  /** 칸이 먼저 사라진 Claude 와 그때. 뒷정리를 하고 곧 꺼지므로 그동안은 다른 앱에 열린 것으로 보지 않는다 */
  #lost = new Map<number, number>();
  #dying = (pid: number): boolean => this.#ending.has(pid) || Date.now() - (this.#lost.get(pid) ?? 0) < 10_000;
  /** 되살리는 중인 것. 두 번 누르셔도 한 번만 한다 */
  #reviving = new Map<string, Promise<{ note: string }>>();
  #reopening = new Set<string>();
  #bringing = new Set<string>();
  #botting = new Map<string, Promise<{ term: string; note: string }>>();
  /** 화면이 보내기마다 붙인 번호와 그 결과. 연결이 끊겨 다시 물어 와도 두 번 보내지 않는다 */
  #sends = new Map<string, Promise<Sent>>();
  /** 하던 일이 끝나기를 기다리며 Claude 안에 줄만 선 말 */
  #queued: { term: string; pid: number; keys: string[]; at: number; text: string; after?: number }[] = [];
  /** 끝났다고 알린 일(대화 번호 → 그 일을 시키신 때) */
  #finished = new Map<string, number>();
  #began: Promise<void> | null = null;
  /** 여는 중이라 아직 배치에 적히지 않은 터미널 */
  #opening = new Set<string>();
  /** 다른 앱(오르카)에서 돌다가 사라진 세션. 계정을 바꾸느라 잠깐 꺼진 것인지 보고 나서 「닫은 세션」에 올린다 */
  #left = new Map<string, { l: Live; at: number; title: string }>();
  #told: Set<string> | null = null;
  #sent = { view: '', board: '', badge: null as number | null };
  /** 이보다 앞의 것은 묵은 것이라 알리지 않는다 */
  #from = Date.now() - 60_000;
  /** 볼 화면이 없어진 때. 있으면 0 */
  #dark = 0;
  #run: Promise<void> | null = null;
  #again = false;
  #stop: (() => void)[] = [];
  #awake: ChildProcess | null = null;

  readonly autos = new Autos({
    open: (a, line) => this.open({ folder: a.folder, claude: true, auto: { name: a.name, line } }),
    // 목록을 못 읽었으면 앞 세션이 도는지 모른다. 모르면 또 띄우지 않는다. Codex 같은 것은 다 하고도 앞에 떠 있으므로 화면이 1분 멎으면 끝난 것으로 본다
    busy: (term) => { const r = this.view.rows.find((x) => x.term === term); return !!this.view.error || (r ? !['idle', 'shell', 'cut', 'ended', 'lost'].includes(r.state) && !(r.state === 'program' && Date.now() - (this.#infos.get(term)?.out ?? 0) > 60_000) : this.#infos.get(term)?.exit === null); },
    tell: (title, body) => this.on({ ev: 'notify', id: `auto:${Date.now()}`, title, body, path: '/' }),
    changed: () => void this.refresh(),
  });

  constructor(terms: Terms) { this.terms = terms; bindBots(this); }

  start(): void {
    let timer: NodeJS.Timeout | null = null;
    const soon = () => { timer ??= setTimeout(() => { timer = null; void this.refresh(); }, 80); };
    this.terms.on = (e) => { if (e.ev === 'changed') soon(); };
    // 폴더가 아직 없거나 잠깐 사라져도 아래 되풀이가 메운다
    try { const w = watch(join(sys.home, '.claude', 'sessions'), soon); w.on('error', () => {}); this.#stop.push(() => w.close()); } catch { /* 되풀이로 본다 */ }
    const t = setInterval(soon, 2000);
    const auto = setInterval(() => void this.autos.tick(), 20_000);
    this.#stop.push(() => clearInterval(t), () => clearInterval(auto), () => { if (timer) clearTimeout(timer); }, () => { this.#awake?.kill(); });
    void this.first();
  }
  stop(): void { this.terms.on = () => {}; for (const f of this.#stop) f(); this.#stop = []; for (const t of [...this.#noting.keys()]) this.#note(t); }

  /** 겹쳐 부르면 하나로 합치고, 도는 중에 또 부르면 끝난 뒤 한 번 더 돈다 */
  refresh(): Promise<void> {
    if (this.#run) { this.#again = true; return this.#run; }
    this.#run = this.#refresh().finally(() => { this.#run = null; if (this.#again) { this.#again = false; void this.refresh(); } });
    return this.#run;
  }
  /** 처음 한 번 읽을 때까지. 그 전의 빈 목록을 보이면 화면이 「세션이 없다」로 안다 */
  first(): Promise<void> { return (this.#began ??= this.refresh()); }
  /** 지금부터 새로 읽은 것 */
  async latest(): Promise<void> { if (this.#run) await this.#run; await this.refresh(); }

  #shells = () => new Map([...this.#infos.values()].filter((i) => i.exit === null).map((i) => [i.pid, i.id]));
  #liveOf = (term: string) => this.#lives.find((l) => l.term === term);
  /** Claude 가 뜨는 중인가. 맥이 바쁘면 오래 걸리므로, 앞에서 도는 것이 있으면 더 기다린다 */
  #starting = (term: string, now = Date.now()) => { const till = this.#boot.get(term) ?? 0; return till > now || (!!this.#fronts.get(term)?.cmd && till > now - sys.bootFor); };

  async #refresh(): Promise<void> {
    const now = Date.now();
    try {
      const was = new Map(this.#infos), infos = await this.terms.list();
      // 묻는 사이에 연 터미널은 답에 없다. 끊긴 것으로 보면 「세션이 끊겼습니다」라는 거짓 알림까지 간다
      this.#infos = new Map([...[...this.#infos].filter(([id]) => !was.has(id)), ...infos.map((i) => [i.id, i] as const)]);
      // 닫기 전에 읽은 목록에 남아 있다고 되살리지 않도록, 목록에서 빠진 것을 보고 나서 잊는다
      for (const t of this.#closing) if (!this.#infos.has(t)) this.#closing.delete(t);
      const all = await live(this.#shells());
      for (const p of this.#ending) if (!all.some((l) => l.pid === p)) this.#ending.delete(p);
      for (const p of this.#lost.keys()) if (!all.some((l) => l.pid === p)) this.#lost.delete(p);
      for (const l of all) if (!l.term && this.#lives.some((x) => x.pid === l.pid && x.term)) this.#lost.set(l.pid, now);
      const lives = all.filter((l) => !this.#dying(l.pid));
      await this.#front(infos.filter((i) => i.exit === null && !lives.some((l) => l.term === i.id)));
      for (const old of this.#lives) this.#vanished(old, lives, now);
      this.#lives = lives;
      // 기록을 읽기 전에 적어야 누구의 말인지 가린다
      for (const l of lives) if (l.term) home(l.term, l.sid, l.born, this.tabs.terms[l.term]?.sid);
      await Promise.all(lives.filter((l) => l.term && fresh(l.sid)).map(async (l) => carry(l.sid, await sys.run('env', ['LC_ALL=en_US.UTF-8', 'ps', '-ww', '-o', 'args=', '-p', String(l.pid)]).catch(() => ''))));
      const cards = await board(await Promise.all(lives.map(toSession)), now);
      await this.#unread(now);
      for (const i of infos) {
        if (this.#closing.has(i.id)) continue;
        // 배치 파일을 잃어도 돌고 있는 터미널은 반드시 목록에 있어야 한다
        if (i.exit === null && !this.tabs.terms[i.id] && !this.#opening.has(i.id)) this.tabs.add(i.id, { folder: sys.home });
        // 셸이 스스로 끝났으면(exit) 칸도 닫는다. 코드는 마지막 명령의 것이라 0 이 아닐 때도 많다. 뜨자마자 실패했거나 신호로 죽은 것(음수)은 까닭을 보실 수 있게 남긴다
        if (i.exit !== null && i.exit >= 0 && (i.exit === 0 || i.out - i.born > 5000) && this.tabs.terms[i.id]) { this.#boot.delete(i.id); this.#tried.delete(i.id); this.tabs.close(i.id); await this.terms.drop(i.id); this.#infos.delete(i.id); }
      }
      this.#webs = new Set(pages().map((p) => p.owner));
      const terms = Object.keys(this.tabs.terms).filter((t) => !this.#closing.has(t)), rows = await Promise.all(terms.map((t) => this.#row(t, cards, now)));
      const cut = [...was.values()].filter((i) => i.exit === null && !this.#infos.has(i.id) && terms.includes(i.id)).length;
      if (cut) this.on({ ev: 'notify', id: `lost:${now}`, title: `세션 ${cut}개가 끊겼습니다`, body: '터미널을 붙들고 있던 프로세스가 꺼졌습니다. 앱에서 되살리시면 이어집니다', path: '/' });
      await this.#adopt(now);
      // 카드에도 목록과 같은 이름이 적혀야 어느 세션인지 아신다
      this.board = { cards: [...cards.map((c) => ({ ...c, name: rows.find((r) => r.term === c.terminal)?.name ?? c.name })), ...rows.flatMap((r) => this.#gate(r))], error: '' };
      const odd = lives.find((l) => l.odd)?.odd;
      this.#show(rows, odd ? `이 앱이 모르는 상태의 세션이 있습니다(${odd}). Claude 가 새 판으로 바뀐 듯합니다` : '');
    } catch (e) {
      // 못 읽은 것을 「할 일 없음」으로 보이지 않는다. 마지막으로 읽은 것을 두고 오류를 얹는다
      this.board = { ...this.board, error: (e as Error).message };
      this.#show(this.view.rows, (e as Error).message);
    }
    this.#tell();
  }

  /** 있던 Claude 가 안 보일 때 */
  #vanished(old: Live, lives: Live[], now: number): void {
    const card = this.board.cards.find((c) => c.sid === old.sid && c.pid === old.pid);
    if (!old.term) {
      if (!lives.some((l) => l.pid === old.pid)) this.#left.set(old.sid, { l: old, at: now, title: card?.by === 'model' ? card.title : '' });
      return;
    }
    if (lives.some((l) => l.term === old.term) || this.#closing.has(old.term)) return;
    // ccr 이 계정을 바꾸는 중이면 곧 다시 뜬다. 뒷정리만 하고 끝나는 때도 있으니, 앞에 남아 있는 동안만 기다린다
    if (this.#fronts.get(old.term)?.cmd) this.#boot.set(old.term, now);
    // 직접 끄신 것이 아니면 하던 일이나 물음이 그대로 묻힌다
    if ((old.status !== 'idle' || (card && (card.items.length || doubt(card) || card.unsure || card.stuck))) && now - (this.keyed.get(old.term) ?? 0) > 5000) this.#gone.set(old.term, now);
  }
  /** Claude 가 없는 셸마다 앞에서 도는 프로그램을 알아낸다. 글이 나온 지 3초가 지난 셸은 그대로일 테니 다시 묻지 않는다 */
  async #front(shells: Info[], anew = false): Promise<void> {
    const now = Date.now(), ask = shells.filter((i) => anew || i.out + 3000 > (this.#fronts.get(i.id)?.at ?? 0));
    if (!ask.length) return;
    const ps = async (...args: string[]) => (await sys.run('ps', args).catch(() => '')).split('\n').map((l) => l.trim()).filter(Boolean);
    const front = new Map((await ps('-o', 'pid=,pgid=,tpgid=', '-p', ask.map((i) => i.pid).join(','))).map((l) => l.split(/\s+/).map(Number)).map(([pid, own, at]) => [pid, at > 0 && at !== own ? at : 0]));
    const groups = [...new Set(front.values())].filter(Boolean), cmds = new Map<number, string>();
    if (groups.length) for (const l of await ps('-o', 'pgid=,command=', '-g', groups.join(','))) { const [, g, cmd] = /^(\d+)\s+(.*)$/.exec(l) ?? []; if (g && !cmds.has(Number(g))) cmds.set(Number(g), cmd); }
    for (const i of ask) { const g = front.get(i.pid); this.#fronts.set(i.id, { at: now, cmd: g ? brief(cmds.get(g) ?? '') || '프로그램' : '' }); }
  }
  /** 보내신 말과 이미 짝지은 기록의 말. 같은 말을 두 번 보내셔도 하나씩 셈한다 */
  #paired = new WeakSet<object>();
  /** 일하는 중에 보내신 말은 Claude 안에 줄만 서 있다. 기록에 올라온 것부터 하나씩 뺀다. 읽기 전에 Claude 가 꺼지면 이어져도 그 말은 없다 */
  async #unread(now: number): Promise<void> {
    const read = new Set<object>();
    for (const term of new Set(this.#queued.map((q) => q.term))) {
      const l = this.#liveOf(term), path = l ? await transcriptOf(l.sid).catch(() => null) : null, d = path ? (await within(path, 1000)).d : null;
      for (const h of d?.humans ?? []) {
        if (this.#paired.has(h)) continue;
        const line = this.#queued.filter((q) => q.term === term && !read.has(q)), n = line.findIndex((q) => h.at >= q.at && isIt(h.text, clean(q.text)));
        if (n < 0) continue;
        this.#paired.add(h);
        // 선 차례대로 읽으므로 그 앞엣것도 읽혔다
        for (const [i, q] of line.entries()) if (i <= n) read.add(q); else q.after = h.at + 1;
      }
    }
    this.#queued = this.#queued.filter((q) => {
      if (read.has(q)) return false;
      const l = this.#liveOf(q.term), name = this.view.rows.find((r) => r.term === q.term)?.name ?? '';
      if (l?.pid === q.pid) return !(l.status === 'idle' && l.since > q.at);
      if (this.#closing.has(q.term) || !this.tabs.terms[q.term]) return false;
      if (q.keys.length) try { answered.set(q.keys, { how: 'unknown', why: '읽기 전에 Claude 가 꺼져 이 답이 전해지지 않았을 수 있습니다. 터미널에서 확인해 주세요', t: now }); } catch { /* 알림은 간다 */ }
      this.on({ ev: 'notify', id: `unread:${q.term}:${q.at}`, title: name, body: `보내신 말이 전해지지 않았을 수 있습니다: 「${mask(q.text).slice(0, 60)}」`, path: `/s/${q.term}` });
      return false;
    });
  }

  async #row(term: string, cards: Card[], now: number): Promise<Row> {
    const m = this.tabs.terms[term], info = this.#infos.get(term), l = this.#liveOf(term), card = cards.find((c) => c.terminal === term);
    if (l) await this.#follow(term, m, l, card);
    let state: RowState, line = '';
    const cut = (at: number) => { this.#gone.delete(term); this.tabs.set(term, { cut: at }); };
    if (!info) { state = 'lost'; line = '맥이나 터미널 프로세스가 꺼져 끊겼습니다'; }
    else if (info.exit !== null) {
      if (this.#gone.has(term)) cut(now);
      state = 'ended';
      line = info.exit < 0 ? `${m.cut ? '일하던 중에 ' : ''}셸이 꺼졌습니다(신호 ${-info.exit})` : `셸이 뜨자마자 끝났습니다(코드 ${info.exit})`;
    } else if (l) {
      this.#boot.delete(term); this.#gone.delete(term); this.#tried.delete(term);
      if (m.cut) cut(0);
      state = ({ waiting: 'window', busy: 'working', shell: 'background', idle: 'idle' } as const)[l.status];
      line = state === 'window' ? field(info.said[''] ?? '', 'msg') || card?.now || '고르는 창이 떠 있습니다'
        : card?.stuck ? card.stuck.split('\n')[0]
          : state === 'background' ? running(info).join(', ') || '뒤에서 도는 것이 있습니다'
            : (state === 'idle' ? card?.done : card?.now) ?? '';
    } else {
      // 창의 글은 그 프로그램이 끝난 뒤에도 화면에 남는다. 앞에서 도는 것이 있을 때만 창으로 본다
      const front = this.#fronts.get(term)?.cmd ?? '', seen = front ? await this.terms.text(term, 40).catch(() => '') : '', gate = GATES.find(([re]) => re.test(seen));
      const gone = this.#gone.get(term) ?? 0, touched = this.keyed.get(term) ?? 0, starting = this.#starting(term, now), tried = this.#tried.get(term);
      if (gone && touched > gone) this.#gone.delete(term);
      else if (gone && now - gone > (front ? 20_000 : 3000)) cut(gone);
      if (tried && !tried.failed && !starting && !front) { tried.failed = true; cut(now); }
      if (m.cut && touched > m.cut) cut(0);
      // 직접 무언가를 치셨으면 이미 보고 계신 것이다
      const slow = !!tried && !tried.failed && !starting && !!front && touched <= (this.#boot.get(term) ?? 0) - sys.bootFor;
      state = gate ? 'window' : m.cut ? 'cut' : starting || slow ? 'starting' : front ? 'program' : 'shell';
      line = gate?.[1] ?? { cut: tried?.failed ? '되살렸지만 Claude 가 뜨지 않았습니다. 까닭은 터미널에 적혀 있고, 다시 되살리실 수 있습니다' : '일하던 Claude 가 꺼졌습니다. 되살리시면 하던 대화가 이어집니다', starting: slow ? SLOW : 'Claude 를 띄우는 중입니다', program: front, window: '', shell: '' }[state as 'cut'];
    }
    const twin = !l && !!m.sid && ['lost', 'cut', 'ended'].includes(state) && this.#lives.some((x) => x.sid === m.sid);
    if (twin) line = '같은 대화가 다른 곳에 열려 있어 되살릴 것이 없습니다. 이 칸은 닫으셔도 됩니다';
    const items = card && mine(card) ? card.items : [];
    if (items.length) line = items[0].ask;
    if (this.#since.get(term)?.state !== state) this.#since.set(term, { state, at: l?.since || now });
    const since = this.#since.get(term)!.at;
    if (since > m.seen && this.#watched(term)) this.tabs.set(term, { seen: now });
    // 되살리면 상태가 바뀐 때는 새것이 된다. 새로 끝났는지는 마지막 보고가 언제 것인지로 본다
    const told = card && (card.key || card.by !== 'pending') ? card.at : 0;
    const first = l && !m.name && !m.title ? await this.#first(l.sid, l.cwd) : '';
    return {
      term, tab: this.tabs.tabOf(term)?.id ?? '', folder: tilde(m.folder), name: m.bot || m.name || m.title || first || m.auto || (l || m.sid || state === 'starting' || state === 'window' ? '새 세션' : '셸'), named: !!m.name,
      state, asks: items.length, held: !!card && (mine(card) || card.lane === '묵은 물음'), unsure: card?.unsure ?? this.#gone.has(term), maybe: card ? doubt(card) : '', line, since, fresh: state === 'idle' && told > m.seen, sid: m.sid, wakes: l ? await this.#wakes(l) : [], twin, bot: m.bot ?? '', web: this.#webs.has(term),
    };
  }
  /** 오르카에서 닫으신 세션을 「닫은 세션」에 올려, 여기서 이어 여실 수 있게 한다 */
  async #adopt(now: number): Promise<void> {
    for (const [sid, { l, at, title }] of this.#left) {
      if (now - at < sys.leftFor) continue;
      const first = await this.#first(sid, l.cwd), others = await Promise.all(this.#lives.map((x) => this.#first(x.sid, x.cwd)));
      // 아직 읽지 못한 기록이 있으면 같은 대화인지 모른다. 다음에 본다
      if (first === null || others.includes(null)) continue;
      this.#left.delete(sid);
      // 여기 목록에 이미 있는 대화다(상주 프로세스가 꺼지면 잠깐 다른 앱의 것처럼 보인다)
      if ([...Object.values(this.tabs.terms), ...this.tabs.closed].some((m) => m.sid === sid)) continue;
      const path = await transcriptOf(sid);
      // 말을 나눈 적 없는 세션은 이을 것이 없다
      if (!path || !(await digest(path)).human) continue;
      // 계정을 바꾸면 같은 대화가 새 번호로 이어진다. 닫으신 것이 아니다
      if (first && others.includes(first)) continue;
      this.tabs.remember({ term: `other_${sid}`, sid, folder: l.cwd, name: '', title: title || first || plainName(l.name), born: at, seen: at, at });
    }
  }
  /** 카드를 만들며 막 읽어 둔 기록에서 본다 */
  #wakes = async (l: Live): Promise<Due[]> => { const p = await transcriptOf(l.sid, l.cwd); return p ? pending(known(p), l.born, busy(l)) : []; };
  /** 첫 지시. 아직 읽지 못했으면 null */
  #first = async (sid: string, cwd = ''): Promise<string | null> => {
    const p = await transcriptOf(sid, cwd), { d, late } = p ? await within(p, sys.readFor) : { d: null, late: false };
    return d?.first ? mask(d.first) : late ? null : '';
  };
  /** 첫 지시가 같으면 같은 대화다 */
  async #same(a: string, b: string, cwd: string): Promise<boolean> {
    const [x, y] = await Promise.all([a, b].map(async (s) => { const p = await transcriptOf(s, cwd); return p ? (await digest(p)).first : ''; }));
    return x === y;
  }
  /** 칸에 적어 둔 대화 번호·이름·폴더를 지금 도는 것에 맞춘다 */
  async #follow(term: string, m: Meta, l: Live, card: Card | undefined): Promise<void> {
    if (l.sid !== m.sid) {
      // 계정이 바뀌면 같은 대화가 새 번호로 복사된다. 그때까지 이름이 바뀌면 찾지 못하신다
      const same = m.sid && m.title ? this.#same(m.sid, l.sid, l.cwd).catch(() => true) : false, quick = await Promise.race([same, sleep(sys.readFor)]);
      this.tabs.set(term, { sid: l.sid, ...(quick === false ? { title: '' } : {}) });
      if (quick === undefined) void Promise.resolve(same).then((ok) => { if (!ok && this.tabs.terms[term]?.sid === l.sid) this.tabs.set(term, { title: '' }); });
    }
    if (l.cwd !== m.folder) this.tabs.set(term, { folder: l.cwd });
    // 봇의 칸에서 도는 그 폴더의 대화가 봇의 대화다. 기록이 생기기 전의 번호는 적지 않는다(지난 대화를 잃는다)
    if (m.bot && await this.#botAt(m.bot) === l.cwd && await transcriptOf(l.sid, l.cwd)) remember(m.bot, l.sid);
    // 이름이 보고마다 바뀌면 찾기 어렵다. 한 번 지으면 대화가 바뀔 때까지 둔다
    if (!m.title && card?.by === 'model') this.tabs.set(term, { title: card.title });
  }

  /** Claude 가 뜨기 전의 창과 일하다 꺼진 Claude 는 등록부에 없어 카드가 저절로 생기지 않는다 */
  #gate(r: Row): Card[] {
    if (this.#liveOf(r.term) || r.twin || !(r.state === 'window' || r.state === 'cut' || (r.state === 'starting' && r.line === SLOW) || (r.state === 'ended' && this.tabs.terms[r.term].cut))) return [];
    return [{
      id: r.term, sid: '', lane: '손이 필요한 것', name: r.name, title: r.line, folder: r.folder, terminal: r.term, pid: 0, at: r.since, items: [], closed: [], past: [], origin: [], done: '', running: '', now: '', working: false,
      plans: [], seen: [], unread: 0, by: 'none', report: '', order: '', orderAt: 0, link: '', after: 0, stuck: '', halted: false, unsure: false, maybe: '', key: '', put: null, sent: null,
    }];
  }

  #watched = (term: string) => [...this.looking.values()].some((v) => v.front && v.terms.includes(term));

  #show(rows: Row[], error: string): void {
    this.view = {
      tabs: this.tabs.tabs, rows, error, notice: [...trouble.values()],
      branches: Object.fromEntries([...new Set(rows.map((r) => r.folder))].map((f) => [f, branchOf(untilde(f))] as const).filter(([, b]) => b)),
      closed: this.tabs.closed.filter((c) => !this.#lives.some((l) => l.sid === c.sid) && !(c.term.startsWith('other_') && sys.temp.some((t) => c.folder.startsWith(`${t}/`)))).map((c) => ({ term: c.term, name: c.name || c.title || '이름 없는 세션', folder: tilde(c.folder), at: c.at })),
      bots: listBots().map(({ name, about, broken }) => ({ name, about, broken })),
      autos: this.autos.all.map(({ id, name, on, every, at, bad, why, check, prompt, ran, rule, made }) => ({ id, name, on, every, at: check ? at : this.autos.runs(id).find((r) => r.term)?.at ?? 0, bad, why, theirs: !made && this.autos.orca(), check: mask(check), prompt: mask(prompt), when: spoken(every, rule), term: ran.find((r) => this.tabs.terms[r.term])?.term ?? '' })),
    };
    const v = JSON.stringify(this.view), b = JSON.stringify(this.board), more = b !== this.#sent.board;
    if (v !== this.#sent.view) { this.#sent.view = v; this.on({ ev: 'view', view: this.view, more }); }
    if (more) { this.#sent.board = b; this.on({ ev: 'board', board: this.board }); }
    this.#keepAwake(rows.some((r) => r.state === 'working' || r.state === 'background'));
  }

  /** 은석님 손을 기다리는 세션 수. 아직 읽지 못했거나 끊겼거나 되살리는 세션이 있어 0 이라고 할 수 없으면 -1 */
  get count(): number { return this.board.cards.filter(mine).length || (this.board.cards.some((c) => c.lane === '읽는 중' && !c.key) || this.view.rows.some((r) => (r.state === 'lost' || r.state === 'starting') && r.sid && !r.twin) ? -1 : 0); }

  /** 새 물음과, 오래 걸린 일이 끝난 것을 알린다. 보고 계신 세션과, 켜기 전부터 있던 묵은 것은 알리지 않는다 */
  #tell(): void {
    // 화면이 없는 동안에는 보고를 읽지 않는다. 다시 보실 때 몰아서 읽히는 것까지 새 물음이라고 알리지 않는다
    const now = Date.now(), seen = deps.seen();
    if (!seen) this.#dark ||= now;
    else { if (this.#dark && now - this.#dark > sys.darkFor) this.#from = now; this.#dark = 0; }
    const open = this.board.cards.filter(mine), ids = (c: Card) => (c.items.length ? c.items.map((i) => `${c.sid}|${i.id}`) : [`${c.id}|${c.title}`]);
    if (this.count !== this.#sent.badge) { this.#sent.badge = this.count; this.on({ ev: 'badge', count: this.count }); }
    // 받을 화면이 없다. 알린 것으로 적으면, 줄이 잠깐 끊긴 사이에 뜬 창은 다시 붙어도 알리지 못한다
    if (!seen && this.#told) return;
    const told = this.#told ?? new Set(open.flatMap(ids)), quiet = (c: Card) => !c.terminal || this.#watched(c.terminal), old = (at: number) => at < this.#from;
    for (const c of open) {
      const fresh = ids(c).filter((i) => !told.has(i)), item = c.items.find((i) => fresh.includes(`${c.sid}|${i.id}`) && !old(i.at));
      for (const i of fresh) told.add(i);
      if (!fresh.length || quiet(c) || (c.items.length ? !item : old(c.at))) continue;
      const row = this.view.rows.find((r) => r.term === c.terminal);
      this.on({ ev: 'notify', id: `${c.id}:${c.at}`, title: row?.name ?? c.title, body: item?.ask ?? (c.stuck.split('\n')[0] || c.title), path: `/s/${c.terminal}` });
    }
    for (const c of this.board.cards) {
      const long = c.lane === '끝남' && !c.put && c.orderAt && c.at - c.orderAt > 60_000 && this.#finished.get(c.sid) !== c.orderAt;
      if (!long) continue;
      this.#finished.set(c.sid, c.orderAt);
      if (this.#told && !quiet(c) && !old(c.at)) this.on({ ev: 'notify', id: `done:${c.sid}`, title: `끝남: ${c.name}`, body: c.done || c.report.split('\n').find((x) => x.trim())?.slice(0, 160) || '', path: `/s/${c.terminal}`, silent: true });
    }
    this.#told = told;
  }

  /** 세션이 도는 동안만 맥이 잠들지 않게 한다. 화면은 꺼져도 된다 */
  #keepAwake(on: boolean): void {
    if (on === !!this.#awake) return;
    if (!on) { this.#awake?.kill(); this.#awake = null; return; }
    const p = this.#awake = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
    p.on('error', () => {}).on('exit', () => { if (this.#awake === p) this.#awake = null; });
    p.unref(); // 이것이 남아 서버가 못 내려가면 안 된다. -w 라 서버가 꺼지면 따라 꺼진다
  }

  // ── 은석님이 시키신 일

  /** 새 터미널. claude 면 셸이 뜬 뒤 ccr 를 친다. sid 를 주면 그 대화를 잇는다 */
  open = async (o: Open): Promise<string> => (await this.#open(o)).term;
  async #open(o: Open, meta: Partial<Meta> = {}): Promise<{ term: string; note: string }> {
    const term = o.id ?? `term_${randomUUID()}`;
    const note = await this.#start(term, this.tabs.tabOf(o.near ?? '')?.id ?? randomUUID(), o, () => this.tabs.add(term, { folder: untilde(o.folder), auto: o.auto?.name, ...meta }, o.near, o.dir));
    return { term, note };
  }
  /** 하던 대화를 잇는 것이면 치워진 작업 폴더를 빈 채로 다시 만든다. Claude 는 그 자리에서만 그 대화를 찾는다. 만들었으면 그렇다는 말을 돌려준다 */
  #folder(folder: string, sid = ''): { cwd: string; note: string } {
    const cwd = untilde(folder.trim() || '~');
    if (existsSync(cwd) && statSync(cwd).isDirectory()) return { cwd, note: '' };
    if (sid) try { mkdirSync(cwd, { recursive: true }); return { cwd, note: `치워진 작업 폴더라 빈 폴더를 만들어 이었습니다: ${tilde(cwd)}` }; } catch { /* 아래에서 알린다 */ }
    throw new Error(`없는 폴더입니다: ${folder}`);
  }
  async #start(id: string, tab: string, o: Open, then: () => void): Promise<string> {
    if (o.sid) await this.#claim(id, o.sid);
    this.#opening.add(id);
    let note = '';
    try {
      const at = this.#folder(o.folder, o.sid), info = await this.terms.open(spec(id, tab, at.cwd, o.size ?? { cols: 120, rows: 40 }));
      note = at.note;
      // 여는 사이에 #infos 가 새것으로 바뀔 수 있으니, 받은 뒤에 적는다
      this.#infos.set(id, info);
      if (o.claude) { this.#launch(id, o.sid); this.#held.set(id, []); void this.#line(o).then((l) => typeWhenReady(this.terms, id, l).catch(() => {}), (e: Error) => { this.#boot.delete(id); this.on({ ev: 'notify', id: `line:${id}`, title: '세션을 띄우지 못했습니다', body: e.message, path: `/s/${id}` }); }).then(() => this.#let(id)); }
      then();
      this.tabs.set(id, { sealed: true });
    } catch (e) { this.#boot.delete(id); this.#tried.delete(id); throw e; } finally { this.#opening.delete(id); }
    void this.refresh();
    return note;
  }
  /** 이 터미널에 Claude 를 띄운다고 적는다 */
  #launch(term: string, sid = ''): void {
    this.#boot.set(term, Date.now() + sys.bootFor);
    this.#gone.delete(term);
    if (sid) this.#tried.set(term, { sid, failed: false });
    this.tabs.set(term, { cut: 0 });
  }
  /** 은석님이 이 칸에서 글쇠를 누르셨다 */
  touch(term: string, d: string): void {
    this.keyed.set(term, Date.now());
    if (entered(d) && lent(term) && (this.#liveOf(term) || (!rushed(term) && waiting(this.#infos.get(term)?.pid ?? 0)))) take(term);
    // 휠을 굴리시면 화살표 글쇠로 바뀌어 온다. 그것을 치신 것으로 적으면 끝난 워커의 칸을 치우지 못한다
    if (!/^(?:\x1b[O[][A-D])+$/.test(d)) this.#use(term, halfway(d, !!this.#lately(term).half));
  }
  #lately = (term: string): Pick<Meta, 'typed' | 'half'> => this.#used.get(term) ?? this.tabs.terms[term] ?? {};
  /** 이 칸을 쓰셨다. 앱을 껐다 켜도 알아야 세션이 이 칸을 닫지 않는다. 글자마다 디스크에 적지 않고 2초에 한 번 적는다 */
  #use(term: string, half: boolean): void {
    const typed = Date.now();
    this.#used.set(term, { typed, half });
    if (this.#noting.has(term)) return;
    if (typed - (this.tabs.terms[term]?.typed ?? 0) > 2000) this.#note(term); else this.#noting.set(term, setTimeout(() => this.#note(term), 2000).unref());
  }
  #note(term: string): void {
    clearTimeout(this.#noting.get(term));
    this.#noting.delete(term);
    this.tabs.set(term, this.#used.get(term)!);
  }
  /** 은석님이 치신 글을 쥐고 있어야 하면 받아 두고 true */
  hold(term: string, d: string): boolean { return !!this.#held.get(term)?.push(d); }
  /** 쥐고 있던 글을 넘긴다. 다 들어간 것을 보고 나서 놓아야, 뒤에 치신 글이 앞지르지 않는다 */
  async #let(term: string): Promise<void> {
    for (let h = this.#held.get(term); h?.length; h = this.#held.get(term)) { this.#held.set(term, []); await this.terms.type(term, h.join('')).catch(() => {}); }
    this.#held.delete(term);
  }
  /** 셸에 칠 한 줄 */
  async #line(o: Pick<Open, 'sid' | 'auto' | 'folder' | 'bot'>): Promise<string> {
    const path = o.sid ? await transcriptOf(o.sid, untilde(o.folder)) : null, bot = o.bot ? readBot(o.bot) : null;
    // 말을 나눈 적 없는 세션은 기록이 없다. 이으려 하면 그런 대화가 없다며 꺼지므로 새로 띄운다
    return o.auto?.line ?? (path ? command(o.sid, bot?.effort || await effortOf(path).catch(() => ''), bot?.model) : command('', bot?.effort, bot?.model));
  }
  /** 봇이 도는 폴더. 지워진 봇이면 '' */
  #botAt = async (name: string): Promise<string> => { try { return readBot(name).dir; } catch { return ''; } };
  /** 이 대화를 이 터미널에서 띄우겠다고 잡는다. 같은 대화를 두 곳에서 열면 Claude 는 막지 않고, 둘이 서로 모른 채 같은 일을 한다 */
  async #claim(term: string, sid: string): Promise<void> {
    for (const end = Date.now() + 8000; ; await sleep(200)) {
      const l = (await live(this.#shells())).find((x) => x.sid === sid);
      if (!l) break;
      if (!this.#dying(l.pid)) throw new Error(l.term ? '이미 다른 칸에 열려 있는 대화입니다' : '다른 앱(오르카)에 열려 있는 대화입니다. 그쪽을 먼저 닫아 주세요');
      if (Date.now() > end) throw new Error('방금 닫으신 대화가 아직 꺼지는 중입니다. 잠시 뒤 다시 눌러 주세요');
    }
    // Claude 는 뜬 지 몇 초가 지나야 등록부에 적히고, 계정이나 신뢰를 묻는 창에 멈춰 있으면 몇 분이고 적히지 않는다. 확인하고 적는 사이에 기다리는 것이 없어야 한다
    const held = (t: string) => this.#starting(t) || (!!this.#fronts.get(t)?.cmd && this.#infos.get(t)?.exit === null);
    // 서버를 다시 켜면 무엇을 띄우던 중인지는 잊는다. 창이 떠 있는 칸은 화면에서 읽어 안다
    if ([...this.#tried].some(([t, x]) => t !== term && x.sid === sid && !x.failed && held(t)) || this.view.rows.some((r) => r.term !== term && r.sid === sid && r.state === 'window')) throw new Error('이미 다른 칸에서 띄우는 중인 대화입니다');
    this.#launch(term, sid);
  }
  /** 봇의 칸. 떠 있으면 그 번호를, 꺼져 있으면 이어서 띄우고 돌려준다. 같은 봇을 겹쳐 불러도 하나만 띄운다 */
  openBot(name: string): Promise<{ term: string; note: string }> {
    const now = this.#botting.get(name) ?? this.#openBot(name).finally(() => this.#botting.delete(name));
    this.#botting.set(name, now);
    return now;
  }
  async #openBot(name: string): Promise<{ term: string; note: string }> {
    const bot = readBot(name);
    if (bot.broken) throw new Error(bot.broken);
    await this.latest();
    const term = Object.keys(this.tabs.terms).find((t) => this.tabs.terms[t].bot === bot.name && !this.#closing.has(t));
    if (term) {
      const state = this.view.rows.find((r) => r.term === term)?.state;
      if (!state || !['shell', 'cut', 'ended', 'lost'].includes(state)) return { term, note: '' };
      const { note } = await this.revive(term);
      await this.latest();
      return { term, note };
    }
    const spoke = !!bot.sid && !!await transcriptOf(bot.sid, bot.dir), sid = spoke ? bot.sid : '';
    const r = await this.#open({ folder: bot.dir, claude: true, sid, bot: bot.name }, { bot: bot.name, sid });
    await this.latest();
    return { term: r.term, note: [r.note, bot.sid && !spoke ? '지난 대화 기록이 없어 새 대화로 띄웁니다.' : ''].filter(Boolean).join(' ') };
  }
  /** 닫는다. 도는 것이 있으면 무엇이 남았는지를 돌려주고, 확인(sure)을 받아야 닫는다. calm 은 여럿을 한꺼번에 정리하실 때다: 그사이 일을 시작했거나 끝났는지 모르면 닫지 않고 돌려준다 */
  async close(term: string, sure: boolean, calm = false): Promise<CloseAsk | null> {
    await this.latest();
    const l = this.#liveOf(term), info = this.#infos.get(term), card = this.board.cards.find((c) => c.terminal === term), row = this.view.rows.find((r) => r.term === term);
    if (!l && info?.exit === null) await this.#front([info], true);
    const front = l ? '' : this.#fronts.get(term)?.cmd ?? '', blind = this.view.error;
    if (!sure && (blind || (calm && l ? l.status !== 'idle' || card?.lane !== '끝남' || card.unsure || !!doubt(card) || !!row?.wakes.length : l || (info?.exit === null && front)))) return {
      name: row?.name ?? '', line: card?.done || card?.report.split('\n').find((x) => x.trim()) || '', working: l?.status === 'busy',
      running: l && info ? running(info) : front ? [front] : [], wakes: row?.wakes ?? [], asks: card?.items.map((i) => i.ask) ?? [], unsure: card?.unsure ?? false, maybe: card ? doubt(card) : '', blind,
    };
    this.#closing.add(term);
    this.#boot.delete(term); this.#tried.delete(term);
    if (l) this.#ending.add(l.pid);
    try {
      if (info) await this.terms.drop(term);
      this.tabs.close(term);
    } catch (e) { this.#closing.delete(term); if (l) this.#ending.delete(l.pid); throw e; }
    void this.refresh();
    return null;
  }
  /** 이 칸의 보고가 다 읽힐 때까지 기다린다. 볼 화면이 없어도 이 대화의 것은 읽게 한다. 목록을 제대로 읽었는가 */
  async read(term: string, signal?: AbortSignal): Promise<boolean> {
    await this.latest();
    for (const end = Date.now() + sys.judgeFor; ; await sleep(300)) {
      // 앞서 실패한 판정도 쉬는 때가 지났으면 이때 다시 맡긴다
      const sid = this.#liveOf(term)?.sid;
      if (sid) want(sid, 5000);
      await this.latest();
      if (this.view.error || signal?.aborted) return false;
      if (!this.view.rows.find((r) => r.term === term)?.unsure || Date.now() >= end) return true;
    }
  }
  /** 닫은 세션을 되살린다. 고르지 않으면 여기서 가장 나중에 닫은 것. 번호는 그대로다. 바뀌면 그 세션이 맡은 일을 보고하지 못하고, 세션끼리 알던 주소도 끊긴다 */
  async reopen(term = ''): Promise<{ term: string; note: string } | null> {
    const c: Closed | undefined = this.tabs.closed.find((x) => !this.#reopening.has(x.term) && (term ? x.term === term : !x.term.startsWith('other_') && !this.#lives.some((l) => l.sid === x.sid)));
    if (!c) return null;
    this.#reopening.add(c.term);
    try {
      // 닫은 것이 목록에서 빠진 것을 보고 나서 연다. 같은 번호라 먼저 열면 새 칸까지 닫는 중으로 보인다
      await this.latest();
      const r = await this.#open({ id: c.term.startsWith('other_') ? undefined : c.term, folder: c.folder, claude: true, sid: c.sid }, { name: c.name, title: c.title, sid: c.sid, typed: Date.now(), mine: true });
      this.tabs.take(c.term);
      return r;
    } finally { this.#reopening.delete(c.term); }
  }
  /** 옮겨 온 칸들: 오르카의 칸 번호 → 우리 터미널 */
  #moved = () => new Map(Object.entries(this.tabs.terms).flatMap(([id, m]) => (m.orca ? [[m.orca, id] as const] : [])));
  /** 오르카에서 옮겨 올 수 있는 것 */
  async theirs(): Promise<Coming[]> {
    await this.latest();
    const moved = this.#moved();
    return Promise.all((await theirs(this.#lives)).filter((t) => t.pid || !moved.has(t.key)).map(async (t) => {
      const c = t.pid ? this.board.cards.find((x) => x.pid === t.pid) : undefined, title = c?.by === 'model' ? c.title : '', l = this.#lives.find((x) => x.pid === t.pid), path = l && await transcriptOf(l.sid, l.cwd);
      return { ...t, own: t.name, title, name: t.name || title || await this.#first(t.sid, t.folder) || t.title || '새 세션', folder: tilde(t.folder), line: c?.items[0]?.ask ?? c?.done ?? '', asks: c?.items.length ?? 0, wakes: path ? pending(await digest(path).catch(() => null), l.born, busy(l)) : [] };
    }));
  }
  /** 오르카의 세션 하나를 옮겨 온다. 저쪽이 꺼진 것을 보고 나서 여기서 잇고, 여기서 뜬 것을 보고 나서 저쪽 칸을 닫는다. up 이 false 면 아직 뜨지 않았다. tick 은 이 일로 사라진 스스로 깨우기의 때(없으면 0) */
  async bring(key: string, sid: string): Promise<{ term: string; note: string; up: boolean; tick: number }> {
    if (this.#bringing.has(key)) throw new Error('이미 옮기는 중입니다');
    this.#bringing.add(key);
    try { return await this.#bring(key, sid); } finally { this.#bringing.delete(key); }
  }
  async #bring(key: string, sid: string): Promise<{ term: string; note: string; up: boolean; tick: number }> {
    const t = (await this.theirs()).find((x) => x.key === key && x.sid === sid);
    if (!t) throw new Error('그사이 바뀐 세션입니다. 목록을 다시 열어 주세요');
    if (t.status === 'gone') throw new Error('대화 기록이 지워져 이을 수 없습니다');
    // 한 번 울리는 예약은 꺼져 있는 사이에 때가 지나면 돌아오지 않는다
    if (t.wakes.some((w) => !w.tick && w.at < Date.now() + 60_000)) throw new Error('걸어 둔 예약이 곧 울릴 때라 옮기지 않았습니다. 울린 뒤에 다시 해 주세요');
    const tick = t.wakes.find((w) => w.tick)?.at ?? 0;
    if (t.pid) {
      if (t.status === 'busy' || t.status === 'waiting') throw new Error(t.status === 'busy' ? '일하는 중이라 옮기지 않았습니다' : '고르는 창이 떠 있어 옮기지 않았습니다');
      const why = await unsaid(t.term), now = (await live(this.#shells())).find((l) => l.pid === t.pid);
      if (why) throw new Error(why);
      // 화면을 읽는 사이에 새 말을 하셨을 수 있다
      if (now?.sid !== sid || now.status !== t.status) throw new Error('그사이 움직인 세션이라 옮기지 않았습니다');
      this.#ending.add(t.pid);
      try { process.kill(t.pid, 'SIGTERM'); } catch { /* 이미 꺼졌다 */ }
      for (const end = Date.now() + sys.downFor; sys.alive(t.pid) && Date.now() < end; await sleep(100));
    }
    const term = t.term && !this.tabs.terms[t.term] ? t.term : `term_${randomUUID()}`, meta = { folder: untilde(t.folder), name: t.own, title: t.title, sid };
    let note = '';
    try {
      note = await this.#start(term, randomUUID(), { folder: t.folder, claude: true, sid }, () => {
        this.tabs.add(term, { ...meta, orca: key });
        const layout = layoutOf(key, this.#moved());
        if (layout) this.tabs.gather(layout);
      });
    } catch (e) {
      const why = (e as Error).message, now = Date.now();
      if (!t.pid) throw e;
      if (sys.alive(t.pid)) { this.#ending.delete(t.pid); throw new Error('끄라고 했는데 아직 꺼지지 않아 옮기지 못했습니다. 곧 꺼질 수 있으니 잠시 뒤에 이 목록을 다시 열어 주세요'); }
      this.tabs.remember({ ...meta, term: `other_${sid}`, born: now, seen: now, at: now });
      void this.refresh();
      throw new Error(`오르카에서는 껐는데 여기서 띄우지 못했습니다(${why}). 「닫은 세션」에서 되살리실 수 있습니다`);
    }
    log('오르카에서 옮겨 옴', sid);
    // 계정을 묻는 창처럼 답하실 것이 떠도 여기로 온 것이다
    for (const end = Date.now() + sys.upFor; !this.#liveOf(term) && this.view.rows.find((r) => r.term === term)?.state !== 'window'; await sleep(200))
      if (Date.now() > end) return { term, up: false, tick, note: '여기서 뜨지 않았습니다. 오르카의 칸은 그대로 두었습니다. 나중에 여기서 이어지면 그 칸은 직접 닫아 주세요. 거기서 다시 여시면 같은 대화가 두 곳에서 돕니다' };
    const there = t.term || await asleepAt(key);
    if (!there || !(await closeThere(there))) note = [note, '옮겼지만 오르카의 칸은 닫지 못했습니다. 거기서 다시 여시면 같은 대화가 두 곳에서 도니 그 칸을 닫아 주세요'].filter(Boolean).join('. ');
    return { term, note, up: true, tick };
  }
  /** 끊긴 자리에 되살린다. 셸이었으면 빈 셸을 다시 열고, 셸은 살아 있고 Claude 만 꺼졌으면 그 셸에 이어 띄운다 */
  revive(term: string): Promise<{ note: string }> {
    const now = this.#reviving.get(term) ?? this.#revive(term).finally(() => this.#reviving.delete(term));
    this.#reviving.set(term, now);
    return now;
  }
  async #revive(term: string): Promise<{ note: string }> {
    await this.latest();
    const m = this.tabs.terms[term], info = this.#infos.get(term);
    if (!m || this.#liveOf(term)) return { note: '' };
    if (info?.exit !== null) {
      // 띄울 수 없으면 왜 끝났는지 적힌 칸을 그대로 둔다
      if (m.sid) await this.#claim(term, m.sid);
      if (info) await this.terms.drop(term);
      return { note: await this.#start(term, this.tabs.tabOf(term)!.id, { folder: m.bot ? readBot(m.bot).dir : m.folder, claude: !!(m.sid || m.bot), sid: m.sid, bot: m.bot }, () => {}) };
    }
    if (!m.sid && !m.bot) return { note: '' };
    if (this.#starting(term)) return { note: '이미 띄우는 중입니다' };
    await this.#front([info], true);
    if (this.#fronts.get(term)?.cmd) throw new Error(`이 셸에서 「${this.#fronts.get(term)!.cmd}」 이 돌고 있어 이어서 띄우지 않았습니다`);
    if (m.sid) await this.#claim(term, m.sid); else this.#launch(term);
    try {
      const at = m.bot ? readBot(m.bot).dir : m.folder, { cwd, note } = this.#folder(at, m.sid);
      // 쓰다 만 명령이 있으면 지우고 친다
      await this.terms.type(term, `\x15cd ${quote(cwd)} && ${await this.#line({ sid: m.sid, folder: at, bot: m.bot })}\r`);
      return { note };
    } catch (e) { this.#boot.delete(term); throw e; } finally { void this.refresh(); }
  }
  name(term: string, name: string): void { this.tabs.set(term, { name: name.trim().slice(0, 60) }); void this.refresh(); }
  resize(tab: string, path: number[], at: number): void { this.tabs.resize(tab, path, at); void this.refresh(); }
  order(ids: string[]): void { this.tabs.order(ids); void this.refresh(); }
  /** 카드를 치우거나(까닭) 되돌린다(null) */
  async clear(id: string, key: string, why: Reason | null, drawn?: Drawn): Promise<void> {
    const c = this.board.cards.find((x) => x.id === id && x.key && x.key === key);
    if (!c) throw new Error('그사이 바뀐 카드입니다');
    clear(c, why, drawn);
    log(why ? `치움:${why}` : '되돌림', c.sid);
    await this.latest();
  }
  /** 이 칸에서 나눈 대화. after·before 는 앞서 읽은 자리다 */
  async talk(term: string, q: URLSearchParams): Promise<Talk & { sid: string; waiting: { at: number; text: string }[] }> {
    const r = this.view.rows.find((x) => x.term === term), sid = r?.sid ?? '', path = sid ? await transcriptOf(sid, untilde(r!.folder)) : null, at = (k: string) => (/^\d{1,15}$/.test(q.get(k) ?? '') ? Number(q.get(k)) : undefined);
    // 계정이 바뀌면 같은 터미널의 기록이 다른 파일이 된다. 앞서 읽은 자리는 그 파일에서 뜻이 없다
    // 일하는 중에 보내신 말은 읽힐 때까지 기록에 없다. 보이지 않으면 안 간 줄 알고 또 보내시게 된다
    const waiting = this.#queued.filter((x) => x.term === term).map((x) => ({ at: x.after ?? x.at, text: mask(x.text.trim()) }));
    return { sid, waiting, ...(path ? await talk(path, q.get('sid') === sid ? { after: at('after'), before: at('before') } : {}) : { from: 0, to: 0, items: [] }) };
  }
  /** 하던 일을 멈춘다. 터미널의 Esc 와 같다. 창이 떠 있을 때 누르면 그 물음이 답 없이 닫히므로 일하는 중에만 누른다 */
  halt = (term: string, sid: string): Promise<{ note: string }> => inTurn(term, async () => {
    const still = { note: '멈추라고 했고, 지금도 일하는 중입니다. 줄 서 있던 말씀이 있으면 그것을 이어서 합니다.' };
    // 앞서 읽어 둔 목록이 아니라 지금 상태를 본다. 목록을 못 읽는 동안 쉬는 세션에 누르면 쓰시던 글이 지워진다
    const busy = async () => {
      const l = (await live(this.#shells()).catch(() => { throw new Error('세션 목록을 읽지 못해 지금 일하는 중인지 모릅니다. 터미널에서 봐 주세요'); })).find((x) => x.term === term);
      if (l?.sid !== sid) throw new Error('그사이 이 칸의 대화가 바뀌었습니다');
      if (l.odd) throw new Error(`이 앱이 모르는 상태(${l.odd})라 누르지 않았습니다. 터미널에서 봐 주세요`);
      return l.status === 'busy';
    };
    const idle = new Error('지금은 일하는 중이 아닙니다');
    if (!await busy()) throw idle;
    // 두 번 누르시면 둘째 것은 줄 서 있다가 막 시작한 일을 멈춘다
    if (Date.now() - (this.#halts.get(term) ?? 0) < 1500) return still;
    const at = prompt(await this.terms.text(term, 60, true));
    if (at.draft === null || at.shell) throw new Error('입력 칸이 보이지 않아 누르지 않았습니다. 기록 보기나 하위 일꾼 화면이 열려 있는지 터미널에서 봐 주세요');
    if (!await busy()) throw idle;
    await this.terms.type(term, '\x1b');
    this.#use(term, !!this.#lately(term).half);
    log('멈춤', sid);
    // 2.1.358 은 0.3초 안에 멈춘다. 줄 서 있던 말씀이 있으면 멈추고 바로 그것을 읽는다
    try {
      for (const end = Date.now() + 2000; Date.now() < end; await sleep(200)) {
        if (await busy()) continue;
        // 줄 서 있던 말씀으로 넘어가는 찰나에도 쉬는 것으로 보인다. 그대로 쉬고 있을 때만 멈췄다고 한다
        await sleep(300);
        if (!await busy()) return { note: '' };
      }
      return still;
    }
    finally { this.#halts.set(term, Date.now()); await this.latest(); }
  });
  /** 답을 보낸다. ids 는 이 글이 답하는 물음들이고, 카드 없이 하시는 말이면 비어 있다. n 은 화면이 이 보내기에 붙인 번호다 */
  answer(o: { n?: string; term: string; sid: string; ids: string[]; text: string }): Promise<Sent> { return this.#once(o, () => this.#answer(o)); }
  /** 선택지 창에 카드에서 고르신 것을 넣는다. ask 는 보시던 창의 번호이고, picks 는 물음마다 하나씩이다 */
  choose(o: { n?: string; term: string; sid: string; ask: string; picks: Choice[] }): Promise<Sent> { return this.#once(o, () => this.#choose(o)); }
  /** 마지막으로 멈추신 때 */
  #halts = new Map<string, number>();
  /** 지금 말씀을 넣고 있는 칸. 답하신 물음은 카드에서 먼저 내려가는데 세션은 아직 쉬고 있어, 그사이에 다른 세션이 닫으면 답이 사라진다 */
  #sending = new Set<string>();
  #once(o: { n?: string; term: string }, f: () => Promise<Sent>): Promise<Sent> {
    const n = o.n ?? '', going = this.#sends.get(n), before = n ? answered.get(`n|${n}`) : null;
    if (going) return going;
    if (before) return Promise.resolve({ how: before.how, why: before.why });
    // 두 화면에서 거의 동시에 답하셔도 하나씩 한다. 뒤엣것은 앞 답이 적힌 것을 보고 거절된다. 여기까지 온 뒤의 뜻밖의 오류는 글이 들어간 뒤일 수도 있다
    const r = inTurn(`답|${o.term}`, async () => { this.#sending.add(o.term); try { return await f(); } finally { this.#sending.delete(o.term); } }).catch((e: Error): Sent => ({ how: 'unknown', why: `보내다 탈이 났습니다(${e.message}). 갔는지 터미널에서 확인해 주세요` }));
    if (n) this.#sends.set(n, r);
    if (this.#sends.size > 200) this.#sends.delete(this.#sends.keys().next().value!);
    return r;
  }
  async #answer(o: { n?: string; term: string; sid: string; ids: string[]; text: string }): Promise<Sent> {
    // 이 세션의 기록만은 끝까지 읽고 본다. 밀린 채로 보내면 이미 지나간 물음에 답하게 된다
    const path = await transcriptOf(o.sid);
    if (path) await digest(path).catch(() => null);
    await this.latest();
    const no = (why: string): Sent => ({ how: 'refused', why }), l = this.#liveOf(o.term), card = this.board.cards.find((c) => c.terminal === o.term);
    if (l?.sid !== o.sid) return no('그사이 이 칸의 대화가 바뀌었습니다. 다시 보고 보내 주세요');
    const keys = o.ids.map((i) => `${o.sid}|${i}`), marks = [...keys, ...(o.n ? [`n|${o.n}`] : [])];
    if (!o.ids.every((i) => card?.items.some((x) => x.id === i))) return no(card?.by === 'pending' ? '새 보고를 읽는 중이라 보내지 않았습니다. 몇 초 뒤에 다시 보내 주세요' : '그사이 물음이 바뀌었거나 이미 답하신 것입니다. 카드를 다시 보고 보내 주세요');
    const at = Date.now(), r = await this.#put(o.term, marks, at, (door) => send(o.term, o.sid, o.text, door));
    if (r.queued) this.#queued.push({ term: o.term, pid: l.pid, keys, at, text: o.text });
    log(`답:${r.how}`, o.sid);
    // 바뀐 카드가 먼저 가고 결과가 뒤에 가야, 화면이 답한 물음을 다시 그리지 않는다
    await this.latest();
    return r;
  }
  async #choose(o: { n?: string; term: string; sid: string; ask: string; picks: Choice[] }): Promise<Sent> {
    const path = await transcriptOf(o.sid), d = path ? await digest(path).catch(() => null) : null;
    await this.latest();
    const no = (why: string): Sent => ({ how: 'refused', why }), qs = d?.ask?.questions ?? [];
    if (this.#liveOf(o.term)?.sid !== o.sid) return no('그사이 이 칸의 대화가 바뀌었습니다. 다시 보고 골라 주세요');
    if (!path || !d?.ask || d.ask.id !== o.ask) return no('그사이 창이 바뀌었거나 이미 고르신 것입니다. 카드를 다시 보고 골라 주세요');
    // 창은 한 줄로 받는다. 줄이 바뀌는 글자가 들어가면 거기서 제출된다
    if (!qs.length || !qs.every((q) => q.options.length)) return no('이 앱이 모르는 꼴의 물음이라 누르지 않았습니다. 터미널에서 답해 주세요');
    const picks = o.picks.map((p) => ({ at: [...new Set(p.at)].sort((a, b) => a - b), text: clean(p.text).replace(/\s+/g, ' ') }));
    if (picks.length !== qs.length || !picks.every((p, i) => p.at.every((k) => Number.isInteger(k) && k >= 0 && k < qs[i].options.length) && (qs[i].multiSelect ? p.at.length > 0 || !!p.text : p.at.length + Number(!!p.text) === 1))) return no('아직 고르지 않으신 물음이 있어 보내지 않았습니다');
    const r = await this.#put(o.term, [...qs.map((_, i) => `${o.sid}|${o.ask}|${i}`), ...(o.n ? [`n|${o.n}`] : [])], Date.now(), (door) => pick(o.term, o.sid, qs, picks, {
      ...door, plain: () => this.terms.text(o.term, 200), got: async () => { const { picked } = await digest(path); return picked?.id === o.ask ? picked : null; },
      size: async () => { const { cols, rows } = (await this.terms.list()).find((i) => i.id === o.term) ?? this.#infos.get(o.term)!; return { cols, rows }; }, resize: (c, r) => this.terms.size(o.term, c, r),
    }));
    log(`고름:${r.how}`, o.sid);
    await this.latest();
    return r;
  }
  /** 터미널에 글이나 글쇠를 넣고 그 결과를 적는다 */
  async #put(term: string, marks: string[], t: number, f: (door: Door) => Promise<Sent>): Promise<Sent> {
    const was = marks.map((k) => [k, answered.get(k)] as const);
    try {
      // 보내는 사이에 서버가 꺼져도 두 번 나가지 않게 먼저 적는다
      if (marks.length) answered.set(marks, { how: 'unknown', why: '보내는 중에 끊겨 받았는지 모릅니다. 터미널에서 확인해 주세요', t });
    } catch (e) { return { how: 'refused', why: `디스크에 적지 못해 보내지 않았습니다. 남은 공간을 봐 주세요 (${(e as Error).message})` }; }
    const r = await f({
      live: async () => (await live(this.#shells())).find((x) => x.term === term), type: (d) => { take(term); return this.terms.type(term, d); }, screen: () => this.terms.text(term, 60, true), path: transcriptOf, keyed: () => this.keyed.get(term) ?? 0,
    });
    // 못 적으면 「모름」으로 남는다. 간 것을 안 갔다고 하는 것보다 낫다
    try { if (r.how === 'refused') { answered.drop((k) => marks.includes(k)); /* 앞서 고르다 멈춘 것은 그대로 반쯤 골라져 있다 */ for (const [k, a] of was) if (a) answered.set([k], a); } else if (marks.length) answered.set(marks, { how: r.how, why: r.why, t }); } catch { /* 위에 적은 까닭 */ }
    if (r.how !== 'refused') this.#use(term, false);
    return r;
  }

  /** 대역 명령과 우편이 빌려 쓰는 것 */
  readonly desk: Room = {
    list: async () => this.view.rows.flatMap((r): DeskTerm[] => {
      const i = this.#infos.get(r.term), l = this.#liveOf(r.term);
      return i?.exit === null ? [{ id: r.term, title: r.name, folder: untilde(r.folder), branch: this.view.branches[r.folder] ?? '', tab: r.tab, sid: l?.sid ?? null, pid: l?.pid ?? null, busy: r.state === 'working', out: i.out, used: this.desk.used(r.term), keyed: Math.max(this.keyed.get(r.term) ?? 0, this.#lately(r.term).typed ?? 0), half: !!this.#lately(r.term).half, mine: !!this.tabs.terms[r.term]?.mine }] : [];
    }),
    text: (id, lines, solid) => this.terms.text(id, lines, solid),
    type: (id, d) => this.terms.type(id, d),
    hold: async (id) => {
      const l = (await live(this.#shells())).find((x) => x.term === id);
      if (!l) return 'Claude 가 떠 있지 않습니다';
      if (l.status === 'waiting') return '은석님의 답을 기다리는 창이 떠 있습니다';
      if (l.odd) return `이 앱이 모르는 상태(${l.odd})입니다`;
      return Date.now() - (this.keyed.get(id) ?? 0) < 3000 ? '은석님이 글을 쓰고 계십니다' : '';
    },
    open: async ({ id, folder, title = '', line = '', agent = false, near, dir }) => {
      const term = await this.open({ id, folder, claude: agent, near, dir, ...(agent ? { auto: { name: title, line } } : {}) });
      if (title) this.name(term, title);
      // 치기 바로 앞에서 적는다. 먼저 적으면 그사이 누르신 Enter 하나로 은석님이 돌려받으신 칸이 된다
      if (line && !agent) void typeWhenReady(this.terms, term, line, () => lend(term)).catch(() => {});
      await this.latest();
      return term;
    },
    close: async (id) => { await this.close(id, true); await this.latest(); },
    row: (id) => this.view.rows.find((r) => r.term === id),
    used: (id) => (this.#sending.has(id) ? Date.now() : this.#lately(id).typed ?? 0),
    read: (id, signal) => this.read(id, signal),
    sure: async () => { await this.latest(); return !this.view.error; },
    name: (id, name) => this.name(id, name),
    lend,
    sealed: (id) => !!this.tabs.terms[id]?.sealed,
    tell: (title, body, path) => this.on({ ev: 'notify', id: `desk:${randomUUID()}`, title, body, path }),
    autos: this.autos,
  };
}

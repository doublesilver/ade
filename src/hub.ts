// 터미널·세션·카드·배치를 한데 모아 화면에 보일 것을 만든다. 화면은 여기서 준 것을 그리기만 한다.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync, watch } from 'node:fs';
import { join } from 'node:path';
import { Autos, type Auto } from './auto.ts';
import { board, type Board, type Card } from './cards.ts';
import type { Desk, DeskTerm } from './desk.ts';
import type { Info } from './host.ts';
import { branchOf } from './git.ts';
import { command, spec, typeWhenReady } from './launch.ts';
import { live, sys, tilde, untilde, type Live } from './live.ts';
import { mask } from './mask.ts';
import { send, type Sent } from './send.ts';
import { plainName, toSession, transcriptOf } from './sources.ts';
import { answered, log, put, type Reason } from './state.ts';
import { Tabs, type Closed, type Meta, type Tab } from './tabs.ts';
import type { Terms } from './terms.ts';
import { digest } from './transcript.ts';

export type RowState = 'window' | 'working' | 'background' | 'idle' | 'shell' | 'starting' | 'ended' | 'lost';
export type Row = {
  term: string; tab: string; folder: string; name: string;
  /** 은석님이 직접 붙이신 이름인가 */
  named: boolean;
  state: RowState;
  /** 답하실 것의 수 */
  asks: number;
  /** 지금 어떤지 한 줄 */
  line: string;
  /** 이 상태가 된 때 */
  since: number;
  /** 마지막으로 보신 뒤에 끝났다 */
  fresh: boolean;
  sid: string;
};
export type View = {
  tabs: readonly Tab[]; rows: Row[]; error: string;
  /** 폴더마다 지금 보고 있는 브랜치. 저장소가 아니면 없다 */
  branches: Record<string, string>;
  closed: { term: string; name: string; folder: string; at: number }[];
  autos: (Pick<Auto, 'id' | 'name' | 'on' | 'every' | 'at' | 'bad' | 'why'> & { term: string })[];
};
export type Push = { ev: 'view'; view: View } | { ev: 'board'; board: Board } | { ev: 'notify'; id: string; title: string; body: string; path: string } | { ev: 'badge'; count: number };
/** 닫기 전에 보여 드릴 것 */
export type CloseAsk = { name: string; line: string; working: boolean; running: string[]; asks: string[] };
export type Open = { folder: string; claude: boolean; near?: string; dir?: 'row' | 'col'; sid?: string; size?: { cols: number; rows: number };
  /** 자동 처리가 띄울 때: 그 이름과 셸에 칠 줄 */
  auto?: { name: string; line: string };
};


/** Claude 가 뜨기 전에 막아서는 창들. 셋 다 기본 선택이 「끝내기」이거나 되돌릴 수 없어, 기계가 대신 누르지 않고 알리기만 한다 */
const GATES: [RegExp, string][] = [
  [/Trust this folder\?|Do you trust the files/, '이 폴더를 믿을지 묻는 창이 떠 있습니다'],
  [/belongs to another account/, '다른 계정에서 하던 대화라는 창이 떠 있습니다. 「Copy to … and continue」를 고르시면 이어집니다'],
  [/Resume from summary|Resume full session/, '요약해서 이을지 통째로 이을지 묻는 창이 떠 있습니다'],
];

/** 상태 신호에서 글을 꺼낸다(OSC 7501, 글은 base64) */
const field = (raw: string, k: string) => {
  const v = new RegExp(`(?:^|:)${k}=([^:]*)`).exec(raw)?.[1] ?? '';
  return k === 'msg' || k === 'title' ? mask(Buffer.from(v, 'base64').toString('utf8')) : v;
};
const running = (i: Info) => Object.entries(i.said).filter(([id, d]) => id && field(d, 'state') === 'working').map(([, d]) => field(d, 'title')).filter(Boolean);
const mine = (c: Card) => c.lane === '답할 것' || c.lane === '손이 필요한 것';

export class Hub {
  readonly tabs = new Tabs();
  readonly terms: Terms;
  /** 은석님이 자판을 치신 때 */
  readonly keyed = new Map<string, number>();
  /** 화면마다 지금 보고 계신 터미널 */
  readonly looking = new Map<object, { terms: string[]; front: boolean }>();
  on: (p: Push) => void = () => {};
  view: View = { tabs: [], rows: [], closed: [], branches: {}, autos: [], error: '' };
  board: Board = { cards: [], error: '' };
  #infos = new Map<string, Info>();
  #lives: Live[] = [];
  #since = new Map<string, { state: RowState; at: number }>();
  /** Claude 를 띄웠거나 사라진 때. 등록부에 (다시) 적히기까지 잠깐을 「빈 셸」로 보이지 않기 위해서다 */
  #boot = new Map<string, number>();
  /** 여는 중이라 아직 배치에 적히지 않은 터미널 */
  #opening = new Set<string>();
  /** 다른 앱(오르카)에서 돌다가 사라진 세션. 계정을 바꾸느라 잠깐 꺼진 것인지 보고 나서 「닫은 세션」에 올린다 */
  #left = new Map<string, { l: Live; at: number; title: string }>();
  #told: Set<string> | null = null;
  #sent = { view: '', board: '', badge: -1 };
  #run: Promise<void> | null = null;
  #again = false;
  #stop: (() => void)[] = [];
  #awake: ChildProcess | null = null;

  readonly autos = new Autos({
    open: (a, line) => this.open({ folder: a.folder, claude: true, auto: { name: a.name, line } }),
    busy: (term) => ['working', 'background', 'window', 'starting'].includes(this.view.rows.find((r) => r.term === term)?.state ?? ''),
    tell: (title, body) => this.on({ ev: 'notify', id: `auto:${Date.now()}`, title, body, path: '/' }),
    changed: () => void this.refresh(),
  });

  constructor(terms: Terms) { this.terms = terms; }

  start(): void {
    let timer: NodeJS.Timeout | null = null;
    const soon = () => { timer ??= setTimeout(() => { timer = null; void this.refresh(); }, 80); };
    this.terms.on = (e) => { if (e.ev === 'changed') soon(); };
    // 폴더가 아직 없거나 잠깐 사라져도 아래 되풀이가 메운다
    try { const w = watch(join(sys.home, '.claude', 'sessions'), soon); w.on('error', () => {}); this.#stop.push(() => w.close()); } catch { /* 되풀이로 본다 */ }
    const t = setInterval(soon, 2000);
    const auto = setInterval(() => void this.autos.tick(), 20_000);
    this.#stop.push(() => clearInterval(t), () => clearInterval(auto), () => { if (timer) clearTimeout(timer); }, () => { this.#awake?.kill(); });
    soon();
  }
  stop(): void { this.terms.on = () => {}; for (const f of this.#stop) f(); this.#stop = []; }

  /** 겹쳐 부르면 하나로 합치고, 도는 중에 또 부르면 끝난 뒤 한 번 더 돈다 */
  refresh(): Promise<void> {
    if (this.#run) { this.#again = true; return this.#run; }
    this.#run = this.#refresh().finally(() => { this.#run = null; if (this.#again) { this.#again = false; void this.refresh(); } });
    return this.#run;
  }
  /** 지금부터 새로 읽은 것 */
  async latest(): Promise<void> { if (this.#run) await this.#run; await this.refresh(); }

  #shells = () => new Map([...this.#infos.values()].filter((i) => i.exit === null).map((i) => [i.pid, i.id]));
  #liveOf = (term: string) => this.#lives.find((l) => l.term === term);

  async #refresh(): Promise<void> {
    const now = Date.now();
    try {
      const infos = await this.terms.list();
      this.#infos = new Map(infos.map((i) => [i.id, i]));
      const lives = await live(this.#shells());
      for (const old of this.#lives) {
        if (old.term) { if (!lives.some((l) => l.term === old.term)) this.#boot.set(old.term, now); continue; }
        const card = this.board.cards.find((c) => c.sid === old.sid);
        if (!lives.some((l) => l.pid === old.pid)) this.#left.set(old.sid, { l: old, at: now, title: card?.by === 'model' ? card.title : '' });
      }
      this.#lives = lives;
      const cards = await board(await Promise.all(lives.map(toSession)), now);
      for (const i of infos) {
        // 배치 파일을 잃어도 돌고 있는 터미널은 반드시 목록에 있어야 한다
        if (i.exit === null && !this.tabs.terms[i.id] && !this.#opening.has(i.id)) this.tabs.add(i.id, { folder: sys.home });
        // 셸이 멀쩡히 끝났으면(exit) 칸도 닫는다. 세션이 돌던 칸은 「닫은 것」에서 되살릴 수 있다
        if (i.exit === 0 && this.tabs.terms[i.id]) { this.tabs.close(i.id); await this.terms.drop(i.id); this.#infos.delete(i.id); }
      }
      const rows = await Promise.all(Object.keys(this.tabs.terms).map((t) => this.#row(t, cards, now)));
      await this.#adopt(now);
      this.board = { cards: [...cards, ...rows.flatMap((r) => this.#gate(r))], error: '' };
      this.#show(rows, '');
    } catch (e) {
      // 못 읽은 것을 「할 일 없음」으로 보이지 않는다. 마지막으로 읽은 것을 두고 오류를 얹는다
      this.board = { ...this.board, error: (e as Error).message };
      this.#show(this.view.rows, (e as Error).message);
    }
    this.#tell();
  }

  async #row(term: string, cards: Card[], now: number): Promise<Row> {
    const m = this.tabs.terms[term], info = this.#infos.get(term), l = this.#liveOf(term), card = cards.find((c) => c.terminal === term);
    if (l) await this.#follow(term, m, l, card);
    let state: RowState, line = '';
    if (!info) { state = 'lost'; line = '맥이나 터미널 프로세스가 꺼져 끊겼습니다'; }
    else if (info.exit !== null) { state = 'ended'; line = `프로그램이 끝났습니다(코드 ${info.exit})`; }
    else if (l) {
      this.#boot.delete(term);
      state = ({ waiting: 'window', busy: 'working', shell: 'background', idle: 'idle' } as const)[l.status];
      line = state === 'window' ? field(info.said[''] ?? '', 'msg') || card?.title || '고르는 창이 떠 있습니다'
        : card?.stuck ? card.stuck.split('\n')[0]
          : state === 'background' ? running(info).join(', ') || '뒤에서 도는 것이 있습니다'
            : (state === 'idle' ? card?.done : card?.now) ?? '';
    } else {
      const seen = await this.terms.text(term, 40).catch(() => ''), gate = GATES.find(([re]) => re.test(seen));
      state = gate ? 'window' : now - (this.#boot.get(term) ?? 0) < 20_000 ? 'starting' : 'shell';
      line = gate?.[1] ?? (state === 'starting' ? 'Claude 를 띄우는 중입니다' : '');
    }
    const items = card && mine(card) ? card.items : [];
    if (items.length) line = items[0].ask;
    if (this.#since.get(term)?.state !== state) this.#since.set(term, { state, at: l?.since || now });
    const since = this.#since.get(term)!.at;
    if (since > m.seen && this.#watched(term)) this.tabs.set(term, { seen: now });
    const first = l && !m.name && !m.title ? await this.#first(l.sid) : '';
    return {
      term, tab: this.tabs.tabOf(term)?.id ?? '', folder: tilde(m.folder), name: m.name || m.title || first || m.auto || (l || m.sid ? '새 세션' : '셸'), named: !!m.name,
      state, asks: items.length, line, since, fresh: state === 'idle' && since > m.seen, sid: m.sid,
    };
  }
  /** 오르카에서 닫으신 세션을 「닫은 세션」에 올려, 여기서 이어 여실 수 있게 한다 */
  async #adopt(now: number): Promise<void> {
    for (const [sid, { l, at, title }] of this.#left) {
      if (now - at < sys.leftFor) continue;
      this.#left.delete(sid);
      const path = await transcriptOf(sid), first = await this.#first(sid);
      // 말을 나눈 적 없는 세션은 이을 것이 없다
      if (!path || !(await digest(path)).human) continue;
      // 계정을 바꾸면 같은 대화가 새 번호로 이어진다. 닫으신 것이 아니다
      if (first && (await Promise.all(this.#lives.map((x) => this.#first(x.sid)))).includes(first)) continue;
      this.tabs.remember({ term: `other_${sid}`, sid, folder: l.cwd, name: '', title: title || first || plainName(l.name), born: at, seen: at, at });
    }
  }
  #first = async (sid: string) => { const p = await transcriptOf(sid); return p ? mask((await digest(p)).first) : ''; };
  /** 칸에 적어 둔 대화 번호·이름·폴더를 지금 도는 것에 맞춘다 */
  async #follow(term: string, m: Meta, l: Live, card: Card | undefined): Promise<void> {
    if (l.sid !== m.sid) {
      // 계정이 바뀌면 같은 대화가 새 번호로 복사된다. 그때까지 이름이 바뀌면 찾지 못하신다
      const same = m.sid && m.title && await this.#first(m.sid) === await this.#first(l.sid);
      this.tabs.set(term, { sid: l.sid, ...(same ? {} : { title: '' }) });
    }
    if (l.cwd !== m.folder) this.tabs.set(term, { folder: l.cwd });
    // 이름이 보고마다 바뀌면 찾기 어렵다. 한 번 지으면 대화가 바뀔 때까지 둔다
    if (!m.title && card?.by === 'model') this.tabs.set(term, { title: card.title });
  }

  /** Claude 가 뜨기 전의 창은 대화 기록이 없어 카드가 저절로 생기지 않는다 */
  #gate(r: Row): Card[] {
    if (r.state !== 'window' || this.#liveOf(r.term)) return [];
    return [{
      id: r.term, sid: '', lane: '손이 필요한 것', name: r.name, title: r.line, folder: r.folder, terminal: r.term, pid: 0, at: r.since, items: [], done: '', running: '', now: '', working: false,
      plans: [], unread: 0, by: 'none', report: '', order: '', orderAt: 0, link: '', after: 0, stuck: '', key: '', put: null, sent: null,
    }];
  }

  #watched = (term: string) => [...this.looking.values()].some((v) => v.front && v.terms.includes(term));

  #show(rows: Row[], error: string): void {
    this.view = {
      tabs: this.tabs.tabs, rows, error,
      branches: Object.fromEntries([...new Set(rows.map((r) => r.folder))].map((f) => [f, branchOf(untilde(f))] as const).filter(([, b]) => b)),
      closed: this.tabs.closed.filter((c) => !this.#lives.some((l) => l.sid === c.sid)).map((c) => ({ term: c.term, name: c.name || c.title || '이름 없는 세션', folder: tilde(c.folder), at: c.at })),
      autos: this.autos.all.map(({ id, name, on, every, at, bad, why, ran }) => ({ id, name, on, every, at, bad, why, term: ran.find((r) => this.tabs.terms[r.term])?.term ?? '' })),
    };
    const v = JSON.stringify(this.view), b = JSON.stringify(this.board);
    if (v !== this.#sent.view) { this.#sent.view = v; this.on({ ev: 'view', view: this.view }); }
    if (b !== this.#sent.board) { this.#sent.board = b; this.on({ ev: 'board', board: this.board }); }
    this.#keepAwake(rows.some((r) => r.state === 'working' || r.state === 'background'));
  }

  /** 새 물음만 알린다. 켜자마자 묵은 것을 쏟아 내지 않고, 보고 계신 세션은 알리지 않는다 */
  #tell(): void {
    const open = this.board.cards.filter(mine), ids = (c: Card) => (c.items.length ? c.items.map((i) => `${c.sid}|${i.id}`) : [`${c.id}|${c.title}`]);
    if (open.length !== this.#sent.badge) { this.#sent.badge = open.length; this.on({ ev: 'badge', count: open.length }); }
    const told = this.#told ?? new Set(open.flatMap(ids));
    for (const c of open) {
      const fresh = ids(c).filter((i) => !told.has(i));
      for (const i of fresh) told.add(i);
      if (!fresh.length || !c.terminal || this.#watched(c.terminal)) continue;
      const row = this.view.rows.find((r) => r.term === c.terminal);
      this.on({ ev: 'notify', id: `${c.id}:${c.at}`, title: row?.name ?? c.title, body: c.items.find((i) => fresh.includes(`${c.sid}|${i.id}`))?.ask ?? (c.stuck.split('\n')[0] || c.title), path: `/s/${c.terminal}` });
    }
    this.#told = told;
  }

  /** 세션이 도는 동안만 맥이 잠들지 않게 한다. 화면은 꺼져도 된다 */
  #keepAwake(on: boolean): void {
    if (on === !!this.#awake) return;
    if (!on) { this.#awake?.kill(); this.#awake = null; return; }
    const p = this.#awake = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
    p.on('error', () => {}).on('exit', () => { if (this.#awake === p) this.#awake = null; });
  }

  // ── 은석님이 시키신 일

  /** 새 터미널. claude 면 셸이 뜬 뒤 ccr 를 친다. sid 를 주면 그 대화를 잇는다 */
  async open(o: Open): Promise<string> {
    const id = `term_${randomUUID()}`;
    await this.#start(id, this.tabs.tabOf(o.near ?? '')?.id ?? randomUUID(), o, () => this.tabs.add(id, { folder: untilde(o.folder), auto: o.auto?.name }, o.near, o.dir));
    return id;
  }
  async #start(id: string, tab: string, o: Open, then: () => void): Promise<void> {
    const cwd = untilde(o.folder.trim() || '~');
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error(`없는 폴더입니다: ${o.folder}`);
    if (o.sid) await this.#notTwice(o.sid);
    this.#opening.add(id);
    try { await this.terms.open(spec(id, tab, cwd, o.size ?? { cols: 120, rows: 40 })); then(); } finally { this.#opening.delete(id); }
    if (o.claude) { this.#boot.set(id, Date.now() + 10_000); void typeWhenReady(this.terms, id, o.auto?.line ?? command(o.sid)).catch(() => {}); }
    void this.refresh();
  }
  /** 같은 대화를 두 곳에서 열면 Claude 는 막지 않고, 둘이 서로 모른 채 같은 일을 한다 */
  async #notTwice(sid: string): Promise<void> {
    const l = (await live(this.#shells())).find((x) => x.sid === sid);
    if (l) throw new Error(l.term ? '이미 다른 칸에 열려 있는 대화입니다' : '다른 앱(오르카)에 열려 있는 대화입니다. 그쪽을 먼저 닫아 주세요');
  }
  /** 닫는다. Claude 가 떠 있으면 무엇이 남았는지를 돌려주고, 확인(sure)을 받아야 닫는다 */
  async close(term: string, sure: boolean): Promise<CloseAsk | null> {
    await this.latest();
    const l = this.#liveOf(term), info = this.#infos.get(term);
    if (l && !sure) {
      const card = this.board.cards.find((c) => c.terminal === term), row = this.view.rows.find((r) => r.term === term);
      return { name: row?.name ?? '', line: card?.done || card?.report.split('\n').find((x) => x.trim()) || '', working: l.status === 'busy', running: info ? running(info) : [], asks: card?.items.map((i) => i.ask) ?? [] };
    }
    this.tabs.close(term);
    if (info) await this.terms.drop(term);
    void this.refresh();
    return null;
  }
  /** 닫은 세션을 되살린다. 고르지 않으면 여기서 가장 나중에 닫은 것 */
  async reopen(term = ''): Promise<string | null> {
    const c: Closed | undefined = this.tabs.closed.find((x) => (term ? x.term === term : !x.term.startsWith('other_')));
    if (!c) return null;
    const id = await this.open({ folder: c.folder, claude: true, sid: c.sid });
    this.tabs.set(id, { name: c.name, title: c.title, sid: c.sid });
    this.tabs.take(c.term);
    return id;
  }
  /** 맥이 꺼졌다 켜진 뒤 같은 자리에 되살린다. 셸이었으면 빈 셸을 다시 연다 */
  async revive(term: string): Promise<void> {
    await this.latest();
    const m = this.tabs.terms[term], info = this.#infos.get(term);
    if (!m || info?.exit === null) return;
    if (m.sid) await this.#notTwice(m.sid);
    if (info) await this.terms.drop(term);
    await this.#start(term, this.tabs.tabOf(term)!.id, { folder: m.folder, claude: !!m.sid, sid: m.sid }, () => {});
  }
  name(term: string, name: string): void { this.tabs.set(term, { name: name.trim().slice(0, 60) }); void this.refresh(); }
  resize(tab: string, path: number[], at: number): void { this.tabs.resize(tab, path, at); void this.refresh(); }
  order(ids: string[]): void { this.tabs.order(ids); void this.refresh(); }
  /** 카드를 치우거나(까닭) 되돌린다(null). 답을 미뤄 두신 물음은 보고가 바뀌어도 남으므로 따로 적는다 */
  async clear(id: string, key: string, why: Reason | null): Promise<void> {
    const c = this.board.cards.find((x) => x.id === id && x.key && x.key === key);
    if (!c) throw new Error('그사이 바뀐 카드입니다');
    if (why) put.set([key, ...c.items.filter((i) => i.left).map((i) => `${c.sid}|${i.id}`)], { why, t: Date.now() });
    else put.drop((k) => k === key || k.startsWith(`${c.sid}|left|`));
    log(why ? `치움:${why}` : '되돌림', c.sid);
    await this.latest();
  }
  /** 답을 보낸다. ids 는 이 글이 답하는 물음들이고, 카드 없이 하시는 말이면 비어 있다 */
  async answer(o: { term: string; sid: string; ids: string[]; text: string }): Promise<Sent> {
    await this.latest();
    const no = (why: string): Sent => ({ how: 'refused', why }), l = this.#liveOf(o.term), card = this.board.cards.find((c) => c.terminal === o.term);
    if (l?.sid !== o.sid) return no('그사이 이 칸의 대화가 바뀌었습니다. 다시 보고 보내 주세요');
    if (!o.ids.every((i) => card?.items.some((x) => x.id === i))) return no('그사이 물음이 바뀌었거나 이미 답하신 것입니다. 카드를 다시 보고 보내 주세요');
    const keys = o.ids.map((i) => `${o.sid}|${i}`);
    // 보내는 사이에 같은 답이 또 들어오거나 서버가 꺼져도 두 번 나가지 않게 먼저 적는다
    if (keys.length) answered.set(keys, { how: 'unknown', why: '보내는 중에 끊겨 받았는지 모릅니다. 터미널에서 확인해 주세요', t: Date.now() });
    const r = await send(o.term, o.text, { live: async () => (await live(this.#shells())).find((x) => x.term === o.term), type: (d) => this.terms.type(o.term, d), screen: () => this.terms.text(o.term, 60, true), path: transcriptOf })
      .catch((e: Error): Sent => no(e.message));
    if (keys.length) { if (r.how === 'refused') answered.drop((k) => keys.includes(k)); else answered.set(keys, { how: r.how, why: r.why, t: Date.now() }); }
    log(`답:${r.how}`, o.sid);
    // 바뀐 카드가 먼저 가고 결과가 뒤에 가야, 화면이 답한 물음을 다시 그리지 않는다
    await this.latest();
    return r;
  }

  /** 대역 명령과 우편이 빌려 쓰는 것 */
  readonly desk: Desk = {
    list: async () => this.view.rows.flatMap((r): DeskTerm[] => {
      const i = this.#infos.get(r.term);
      return i?.exit === null ? [{ id: r.term, title: r.name, folder: untilde(r.folder), branch: this.view.branches[r.folder] ?? '', tab: r.tab, sid: this.#liveOf(r.term)?.sid ?? null, busy: r.state === 'working', out: i.out, keyed: this.keyed.get(r.term) ?? 0 }] : [];
    }),
    text: (id, lines, solid) => this.terms.text(id, lines, solid),
    type: (id, d) => this.terms.type(id, d),
    hold: async (id) => {
      const l = (await live(this.#shells())).find((x) => x.term === id);
      if (!l) return 'Claude 가 떠 있지 않습니다';
      if (l.status === 'waiting') return '은석님의 답을 기다리는 창이 떠 있습니다';
      return Date.now() - (this.keyed.get(id) ?? 0) < 3000 ? '은석님이 글을 쓰고 계십니다' : '';
    },
  };
}

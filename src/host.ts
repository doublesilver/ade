// 터미널을 붙들고 있는 상주 프로세스. 화면과 서버를 껐다 켜도 세션은 여기서 계속 돈다.
// 이 파일을 고치면 새 세션만 새 프로세스에서 뜨고, 돌던 세션은 옛 프로세스가 끝까지 붙든다(terms.ts).
// 그래서 판단은 전부 서버에 두고 여기는 작게 두며, 주고받는 말(Ask·Event)은 옛것과 어긋나지 않게 더하기만 한다.
import { appendFileSync, chmodSync, rmSync } from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { SerializeAddon } from '@xterm/addon-serialize';
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes';
import headless from '@xterm/headless';
import { spawn, type IPty } from 'node-pty';

export type Tag = Record<string, unknown>;
export type Spec = { id: string; file: string; args: string[]; cwd: string; env: Record<string, string>; cols: number; rows: number; tag: Tag; fg?: string; bg?: string };
/** said: 프로그램이 스스로 알리는 상태(OSC 7501)를 받은 글 그대로. 열쇠는 하위 일 이름이고 본체는 '' 다 */
export type Info = { id: string; pid: number; cols: number; rows: number; title: string; born: number; out: number; typed: number; exit: number | null; said: Record<string, string>; tag: Tag };
export type Ask =
  | { do: 'list' } | { do: 'bye' } | { do: 'open'; spec: Spec } | { do: 'watch' | 'unwatch' | 'kill' | 'drop'; id: string }
  | { do: 'ack'; id: string; size: number } | { do: 'type'; id: string; d: string } | { do: 'size'; id: string; cols: number; rows: number }
  | { do: 'text'; id: string; lines: number; solid?: boolean } | { do: 'tag'; id: string; tag: Tag };
export type Event = { ev: 'snap'; id: string; d: string; cols: number; rows: number } | { ev: 'out'; id: string; d: string } | { ev: 'size'; id: string; cols: number; rows: number } | { ev: 'exit'; id: string; code: number } | { ev: 'changed' };

const SCROLLBACK = 5000;
/** 화면이 아직 그리지 못한 글이 이만큼 밀리면 더 보내지 않고, 따라잡았을 때 지금 화면을 통째로 다시 보낸다 */
const AHEAD = 1_500_000;
/** 해석이 이만큼 밀리면 프로그램의 출력을 잠시 막는다 */
const HIGH = 2_000_000, LOW = 200_000;

type Client = { sock: Socket };
/** ahead: 보냈지만 아직 그렸다는 답이 없는 글자 수 · wait: 묶어 보내려고 잠깐 쥐고 있는 글 */
type Sub = { ahead: number; behind: boolean; wait: string; timer: NodeJS.Timeout | null };
type Term = { info: Info; pty: IPty | null; vt: InstanceType<typeof headless.Terminal>; ser: SerializeAddon; subs: Map<Client, Sub>; pending: number; held: boolean; hidden: boolean };
const terms = new Map<string, Term>();
const clients = new Set<Client>();
const send = (c: Client, m: object) => { if (!c.sock.destroyed) c.sock.write(`${JSON.stringify(m)}\n`); };
const changed = () => { for (const c of clients) send(c, { ev: 'changed' } satisfies Event); };

/** 되살리기 부품이 빠뜨리는 것: 커서 자리(맨 아랫줄이 폭 끝까지 차 있으면 한 칸 밀린다), 감춘 커서, 확장 키(없으면 Shift+Enter 가 글을 보내 버린다), 마우스 방식(없으면 휠이 먹지 않는다) */
function modes(t: Term): string {
  const b = t.vt.buffer.active;
  // 공개된 길이 없어 안쪽을 들여다본다. xterm 판을 올리면 host 시험의 「되살린다」가 먼저 깨진다
  const core = (t.vt as unknown as { _core: { coreService: { kittyKeyboard: { flags: number } }; mouseStateService: { activeEncoding: string } } })._core;
  const keys = core.coreService.kittyKeyboard.flags, mouse = core.mouseStateService.activeEncoding;
  // 줄 끝에 걸친 커서는 숫자로 적을 수 없다. 그때는 부품이 맞게 되살린다
  return (b.cursorX < t.info.cols && !t.vt.modes.originMode ? `\x1b[${b.cursorY + 1};${b.cursorX + 1}H` : '') + (t.hidden ? '\x1b[?25l' : '') + (keys ? `\x1b[=${keys};1u` : '') + (mouse === 'SGR' ? '\x1b[?1006h' : mouse === 'SGR_PIXELS' ? '\x1b[?1016h' : '');
}
/** 띄엄띄엄 오는 글(친 글자의 되돌이)은 곧바로, 쏟아지는 글은 5ms 씩 묶어 보낸다 */
function relay(id: string, c: Client, s: Sub, d: string): void {
  s.wait += d;
  if (s.timer) return;
  flush(id, c, s);
  s.timer = setTimeout(() => { s.timer = null; if (s.wait) relay(id, c, s, ''); }, 5);
}
function flush(id: string, c: Client, s: Sub): void {
  if (s.wait) send(c, { ev: 'out', id, d: s.wait } satisfies Event);
  s.wait = '';
}
/** 글이 아닌 사건은 쥐고 있던 글 뒤에 간다 */
const tell = (t: Term, m: Event) => { for (const [c, s] of t.subs) { flush(t.info.id, c, s); send(c, m); } };
function leave(t: Term, c: Client): void {
  const s = t.subs.get(c);
  if (s?.timer) clearTimeout(s.timer);
  t.subs.delete(c);
}
function snap(t: Term, c: Client): void {
  const d = t.ser.serialize({ scrollback: SCROLLBACK }) + modes(t);
  leave(t, c);
  t.subs.set(c, { ahead: d.length, behind: false, wait: '', timer: null });
  send(c, { ev: 'snap', id: t.info.id, d, cols: t.info.cols, rows: t.info.rows } satisfies Event);
}
/** 지금까지 받은 출력을 다 해석한 바로 그 자리에서 한다. 그래야 화면 되살리기와 뒤 출력 사이에 빠지거나 겹치는 글자가 없다 */
const inOrder = (t: Term, f: () => void) => t.vt.write(new Uint8Array(0), f);

function heard(t: Term, d: string): void {
  t.info.out = Date.now();
  t.pending += d.length;
  if (t.pending > HIGH && !t.held) { t.held = true; t.pty?.pause(); }
  t.vt.write(d, () => {
    t.pending -= d.length;
    if (t.held && t.pending < LOW) { t.held = false; t.pty?.resume(); }
    for (const [c, s] of t.subs) {
      if (s.behind) continue;
      if (s.ahead > AHEAD) { s.behind = true; continue; }
      s.ahead += d.length;
      relay(t.info.id, c, s, d);
    }
  });
}

/** Claude Code 는 이 물음에 답을 받아야 무엇을 묻고 있는지, 뒤에서 무엇이 도는지 알려 준다. 터미널 종류를 묻는 말보다 먼저 답해야 한다 */
function status(t: Term, d: string): void {
  if (d === '?') return void t.pty?.write('\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\');
  const said = t.info.said, id = /(?:^|:)id=([^:]*)/.exec(d)?.[1] ?? '';
  if (!/(?:^|:)state=clear(?::|$)/.test(d)) { if (id in said || Object.keys(said).length < 64) said[id] = d.slice(0, 4096); }
  else for (const k of Object.keys(said)) if (!id || k === id || k.startsWith(`${id}/`)) delete said[k];
  changed();
}

const rgb = (hex: string) => `rgb:${[1, 3, 5].map((i) => hex.slice(i, i + 2).repeat(2)).join('/')}`;
function open(spec: Spec): Info {
  if (terms.has(spec.id)) throw new Error('같은 번호의 터미널이 이미 있습니다');
  const { cols, rows } = spec;
  const pty = spawn(spec.file, spec.args, { name: 'xterm-256color', cwd: spec.cwd, env: spec.env, cols, rows });
  const vt = new headless.Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true, vtExtensions: { kittyKeyboard: true } }), ser = new SerializeAddon();
  vt.loadAddon(ser as never);
  vt.loadAddon(new UnicodeGraphemesAddon() as never); // 글자 폭을 화면(web/term.ts)과 똑같이 재야 한다
  const now = Date.now();
  const t: Term = { info: { id: spec.id, pid: pty.pid, cols, rows, title: '', born: now, out: now, typed: 0, exit: null, said: {}, tag: spec.tag }, pty, vt, ser, subs: new Map(), pending: 0, held: false, hidden: false };
  terms.set(spec.id, t);
  // 터미널에 묻는 말(커서 위치·색)에는 여기서만 답한다. 화면이 하나도 안 붙어 있어도 답이 가야 하고, 여럿 붙어 있어도 한 번만 가야 한다
  vt.onData((d) => t.pty?.write(d));
  for (const [code, hex] of [[10, spec.fg], [11, spec.bg]] as const) vt.parser.registerOscHandler(code, (d) => { if (d !== '?' || !hex) return false; t.pty?.write(`\x1b]${code};${rgb(hex)}\x1b\\`); return true; });
  vt.parser.registerOscHandler(7501, (d) => { status(t, d.trim()); return true; });
  for (const final of ['h', 'l'] as const) vt.parser.registerCsiHandler({ prefix: '?', final }, (ps) => { if (ps.includes(25)) t.hidden = final === 'l'; return false; });
  vt.onTitleChange((s) => { t.info.title = s; });
  pty.onData((d) => heard(t, d));
  pty.onExit(({ exitCode, signal }) => {
    t.pty = null;
    // 신호로 죽으면 코드가 0 이라 멀쩡히 끝난 것과 구별되지 않는다. 음수로 적는다
    const code = signal ? -signal : exitCode;
    inOrder(t, () => {
      t.info.exit = code;
      tell(t, { ev: 'exit', id: spec.id, code });
      changed();
    });
  });
  changed();
  return t.info;
}

function kill(t: Term): void {
  const pid = t.info.pid, gone = () => t.pty === null;
  // 셸 아래 프로그램까지 함께 끝나도록 묶음 전체에 보낸다
  const all = (sig: NodeJS.Signals) => { try { process.kill(-pid, sig); } catch { try { process.kill(pid, sig); } catch { /* 이미 끝남 */ } } };
  all('SIGHUP');
  setTimeout(() => { if (!gone()) all('SIGTERM'); }, 3000);
  setTimeout(() => { if (!gone()) all('SIGKILL'); }, 6000);
}

/** 화면에 보이는 글자만, 글이 있는 마지막 줄부터 위로 lines 줄. solid 면 흐린 글자를 뺀다(입력 칸의 자리 표시와 진짜 쓰다 만 글을 가르는 길이 이것뿐이다) */
function text(t: Term, lines: number, solid = false): string {
  const b = t.vt.buffer.active, row = (i: number) => {
    const l = b.getLine(i);
    if (!l || !solid) return l?.translateToString(true) ?? '';
    let s = '';
    for (let x = 0; x < l.length; x++) { const c = l.getCell(x)!; if (c.getWidth()) s += c.isDim() ? ' '.repeat(c.getWidth()) : c.getChars() || ' '; }
    return s.trimEnd();
  };
  let end = b.length;
  while (end > 0 && !row(end - 1).trim()) end--;
  return Array.from({ length: Math.min(lines, end) }, (_, i) => row(end - Math.min(lines, end) + i)).join('\n');
}

function handle(c: Client, m: Ask, reply: (v: object) => void): void {
  if (m.do === 'list') return reply({ list: [...terms.values()].map((t) => t.info) });
  if (m.do === 'open') return reply({ info: open(m.spec) });
  if (m.do === 'bye') {
    const live = [...terms.values()].filter((t) => t.pty).length;
    reply({ live });
    if (!live) setTimeout(quit, 50);
    return;
  }
  const t = terms.get(m.id);
  if (!t) return reply({ error: '없는 터미널입니다' });
  switch (m.do) {
    case 'watch': return inOrder(t, () => { snap(t, c); if (t.info.exit !== null) send(c, { ev: 'exit', id: m.id, code: t.info.exit } satisfies Event); });
    case 'unwatch': return leave(t, c);
    case 'ack': {
      const s = t.subs.get(c);
      if (!s) return;
      s.ahead = Math.max(0, s.ahead - m.size);
      if (s.behind && s.ahead < AHEAD / 8) inOrder(t, () => { if (t.subs.has(c)) snap(t, c); });
      return;
    }
    case 'type': t.info.typed = Date.now(); return void t.pty?.write(m.d);
    case 'size': {
      const cols = Math.min(500, Math.max(20, m.cols | 0)), rows = Math.min(300, Math.max(5, m.rows | 0));
      if (t.info.cols === cols && t.info.rows === rows) return;
      // resize 는 밀린 글을 옛 크기로 다 그린 뒤에 크기를 바꾼다. inOrder 안에서 부르면 뒤에 온 크기가 먼저 먹고 앞선 크기로 끝난다
      t.vt.resize(cols, rows);
      t.pty?.resize(cols, rows);
      Object.assign(t.info, { cols, rows });
      return tell(t, { ev: 'size', id: m.id, cols, rows });
    }
    case 'text': return inOrder(t, () => reply({ text: text(t, m.lines, m.solid) }));
    case 'tag': Object.assign(t.info.tag, m.tag); changed(); return reply({ info: t.info });
    case 'kill': kill(t); return reply({});
    case 'drop':
      if (t.pty) kill(t);
      tell(t, { ev: 'exit', id: m.id, code: t.info.exit ?? 0 });
      for (const w of [...t.subs.keys()]) leave(t, w);
      terms.delete(m.id);
      t.vt.dispose();
      changed();
      return reply({});
  }
}

function serve(sock: Socket): void {
  const c: Client = { sock };
  clients.add(c);
  sock.setEncoding('utf8');
  let rest = '';
  sock.on('data', (chunk: string) => {
    const parts = (rest + chunk).split('\n');
    rest = parts.pop()!;
    for (const line of parts) {
      let n: number | undefined;
      const reply = (v: object) => { if (n !== undefined) send(c, { n, ...v }); };
      try { const m = JSON.parse(line) as Ask & { n?: number }; n = m.n; handle(c, m, reply); } catch (e) { reply({ error: (e as Error).message }); }
    }
  });
  sock.on('error', () => {});
  sock.on('close', () => { clients.delete(c); for (const t of terms.values()) leave(t, c); });
}

/** 스스로 내려갈 때는 소켓 파일도 치운다 */
let leaving = () => {};
function quit(): void { leaving(); process.exit(0); }

if (process.argv[1] === import.meta.filename) {
  const path = process.argv[2];
  leaving = () => rmSync(path, { force: true });
  // 여기서 죽으면 모든 세션이 함께 죽는다. 적어 두고 계속 돈다
  const note = (e: unknown) => { try { appendFileSync(join(dirname(path), 'host.log'), `${new Date().toISOString()} ${(e as Error)?.stack ?? e}\n`, { mode: 0o600 }); } catch { /* 디스크가 차도 돈다 */ } };
  process.on('uncaughtException', note);
  process.on('unhandledRejection', note);
  process.on('SIGHUP', () => {});
  const server = createServer(serve);
  const listen = () => server.listen(path, () => { chmodSync(path, 0o600); });
  server.once('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE') { note(e); process.exit(1); }
    // 소켓 파일이 남아 있을 때: 살아 있는 상주 프로세스가 있으면 물러나고, 죽은 흔적이면 치우고 선다
    createConnection(path).on('connect', () => process.exit(0)).on('error', () => { rmSync(path, { force: true }); listen(); });
  });
  listen();
  // 붙든 터미널도 붙은 화면도 없으면 스스로 내려간다
  let quiet = 0;
  setInterval(() => { quiet = clients.size || [...terms.values()].some((t) => t.pty) ? 0 : quiet + 1; if (quiet >= 10) quit(); }, 60_000).unref();
}

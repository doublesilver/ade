// 이 맥에서만 열리는 서버. 화면·맥 앱·대역 명령이 모두 여기에 붙는다. 다시 켜도 세션은 산다(host.ts 가 붙들고 있다).
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { probe, proof } from './boot.ts';
import { botActs, orcaBots } from './bots.ts';
import { deps, type Card, type Drawn } from './cards.ts';
import { hand, type Act } from './browser/stream.ts';
import { serveCli } from './cli.ts';
import { body, Refuse, replier, same, savePicture } from './http.ts';
import { Hub, type Open, type Push } from './hub.ts';
import { openInOrca } from './orca.ts';
import { Phone } from './phone.ts';
import type { Choice } from './pick.ts';
import { folders } from './sources.ts';
import { log, secret, stateDir, writeState, type Reason } from './state.ts';
import { Terms, type Link } from './terms.ts';
import { steer, web } from './web.ts';

const file = (n: string) => readFileSync(new URL(`../public/${n}`, import.meta.url));
const STATIC: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
};
/** 화면 묶음이 바뀌면 열려 있던 화면이 스스로 다시 읽는다 */
const build = () => createHash('sha256').update(file('app.js')).update(file('app.css')).digest('hex').slice(0, 12);
/** 자판이 아닌 것: 초점이 오갔다는 알림과 마우스 */
const NOT_TYPED = /^(?:\x1b\[(?:[IO]|<[\d;]+[Mm]|M[\s\S]{3}))+$/;

export type App = { server: Server; url(): string; phone: Phone; /** 카드를 보실 화면(맥 앱·브라우저·폰)이 있는가 */ seen(): boolean; close(): void };
export function app(port: number, hub: Hub, token: string): App {
  // 주소에는 한 번짜리 표만 싣는다 — 방문 기록에 남아도 다시 쓸 수 없다. 화면이 이것을 열쇠로 바꿔 간다(web/key.ts)
  let ticket = '';
  const url = () => `http://127.0.0.1:${port}/?k=${ticket = randomBytes(24).toString('hex')}`;
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const shells = new Set<ServerResponse>(), views = new Set<WebSocket>();

  // 화면에는 바뀐 카드만 보낸다. 보고 원문까지 들어 있어 통째로 보내면 크다
  let known = new Map<string, string>();
  const boardMsg = (cards: Card[]) => JSON.stringify({ ev: 'board', order: hub.board.cards.map((c) => c.id), cards, error: hub.board.error });
  const all = (s: string) => { for (const v of views) v.send(s); phone.tell(s); };
  // 폰은 다른 포트의 다른 문으로 들어온다. 켜시기 전에는 열리지 않는다
  const phone = new Phone(hub, port + 1, () => [JSON.stringify({ ev: 'view', view: hub.view }), boardMsg(hub.board.cards)], (v) => { for (const w of views) w.send(JSON.stringify({ ev: 'phone', phone: v })); });
  const shell = (m: object) => { for (const r of shells) r.write(`data: ${JSON.stringify(m)}\n\n`); };
  hub.on = (p: Push) => {
    phone.hear(p);
    if (p.ev === 'view') return all(JSON.stringify(p));
    if (p.ev === 'board') {
      const now = new Map(p.board.cards.map((c) => [c.id, JSON.stringify(c)])), was = known;
      known = now;
      return all(boardMsg(p.board.cards.filter((c) => was.get(c.id) !== now.get(c.id))));
    }
    const { ev, ...rest } = p;
    shell({ type: ev, ...rest });
  };
  const listed = (term: unknown): string => { if (!hub.view.rows.some((r) => r.term === term)) throw new Refuse(404, '목록에 없는 세션입니다'); return term as string; };
  const badge = () => ({ type: 'badge', count: hub.count });

  const DO: Record<string, (b: any) => unknown> = {
    new: async (b: { run: string } & Open) => ({ term: await hub.open({ ...b, claude: b.run === 'claude', auto: undefined }) }),
    close: async (b: { term: string; sure?: boolean; calm?: boolean }) => ({ ask: await hub.close(b.term, b.sure === true, b.calm === true) }),
    reopen: async (b: { term?: string }) => await hub.reopen(b.term) ?? { term: null },
    revive: (b: { term: string }) => hub.revive(b.term),
    name: (b: { term: string; name: string }) => hub.name(b.term, b.name),
    resize: (b: { tab: string; path: number[]; at: number }) => hub.resize(b.tab, b.path, b.at),
    order: (b: { tabs: string[] }) => hub.order(b.tabs),
    send: (b: { n?: string; term: string; sid: string; ids: string[]; text: string }) => hub.answer(b),
    pick: (b: { n?: string; term: string; sid: string; ask: string; picks: Choice[] }) => hub.choose(b),
    halt: (b: { term: string; sid: string }) => hub.halt(listed(b.term), b.sid),
    put: (b: { id: string; key: string; why: Reason | null } & Drawn) => hub.clear(b.id, b.key, b.why, b),
    orca: async (b: { pid: number }) => {
      const c = hub.board.cards.find((x) => x.pid === b.pid && !x.terminal);
      if (!c) throw new Refuse(404, '목록에 없는 세션입니다');
      log('오르카에서 열기', c.sid);
      return { open: await openInOrca(c.pid) };
    },
    bring: (b: { key: string; sid: string }) => hub.bring(b.key, b.sid),
    auto: (b: { id: string; on: boolean }) => hub.autos.turn(b.id, b.on === true),
    'auto-run': async (b: { id: string }) => ({ term: (await hub.autos.run(b.id)).term }),
    'auto-drop': (b: { id: string }) => hub.autos.remove(b.id),
    ticket: () => ({ url: url() }),
    ...botActs(hub),
    web: (b: { term: string; go: string; page?: string; text?: string }) => steer(listed(b.term), String(b.go), String(b.page ?? ''), String(b.text ?? '')),
    hand: (b: { term: string; page: string; acts: Act[] }) => hand(listed(b.term), String(b.page), Array.isArray(b.acts) ? b.acts.slice(0, 200) : []),
    phone: (b: { on: boolean }) => (b.on === true ? phone.on() : phone.off()),
    'phone-ticket': async (b: { off?: boolean }) => { if (b.off) return phone.forget(); await phone.check(); return phone.ticket(); },
    'phone-answer': (b: { id: string; ok: boolean }) => phone.answer(b.id, b.ok === true),
    'phone-drop': (b: { id: string }) => phone.drop(b.id),
  };

  // 터미널 부품이 색과 자리를 style 로 넣는다
  const { reply, json, plain } = replier(() => `style-src 'self' 'unsafe-inline'; connect-src 'self' ${hosts.map((h) => `ws://${h}`).join(' ')}; img-src 'self' data: blob:; font-src 'self' data:`);
  const allowed = (req: IncomingMessage) => same(/^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? /^ade, ?(\S+)$/.exec(req.headers['sec-websocket-protocol'] ?? '')?.[1] ?? '', token);

  const server = createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? '';
      // 다른 사이트가 이 주소로 이름을 돌려 읽어 가는 것(DNS rebinding)을 막는다
      if (!hosts.includes(host)) return json(res, 403, { error: '허용되지 않은 주소' });
      const { pathname, searchParams } = new URL(req.url ?? '/', `http://${host}`);
      // 화면 파일에는 은석님 것이 하나도 없어 열쇠를 묻지 않는다. 열쇠는 화면이 뜬 뒤에 받는다
      const s = req.method === 'GET' && STATIC[pathname.startsWith('/s/') ? '/' : pathname];
      if (s) return reply(res, 200, s[1], file(s[0]));
      // 붙는 쪽이 열쇠를 보내기 전에, 여기가 이 번호를 차지한 다른 프로그램이 아닌지 묻는다
      if (req.method === 'GET' && pathname === '/hello') {
        const n = searchParams.get('n') ?? '';
        return /^[0-9a-f]{32,64}$/.test(n) ? plain(res, 200, proof(token, port, n)) : plain(res, 400, '물음의 꼴이 맞지 않습니다');
      }
      if (req.method === 'POST' && pathname === '/enter' && req.headers.origin === `http://${host}`) {
        const { k } = JSON.parse((await body(req, 1024)).toString('utf8')) as { k?: unknown };
        if (!ticket || !same(String(k ?? ''), ticket)) return json(res, 403, { error: '이미 쓴 주소입니다' });
        ticket = '';
        return json(res, 200, { key: token });
      }
      if (!allowed(req)) return plain(res, 401, '열쇠가 없습니다');
      if (req.method === 'GET') {
        if (pathname === '/shell/events') {
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
          res.write(`data: ${JSON.stringify(badge())}\n\n`);
          shells.add(res);
          req.on('close', () => shells.delete(res));
          return;
        }
        if (pathname === '/api/folders') return json(res, 200, { folders: await folders() });
        if (pathname === '/api/orcabots') return json(res, 200, { bots: orcaBots() });
        if (pathname === '/api/theirs') return json(res, 200, { theirs: await hub.theirs() });
        if (pathname === '/api/phone') return json(res, 200, phone.view);
        if (pathname === '/api/talk') return json(res, 200, await hub.talk(listed(searchParams.get('term')), searchParams));
        if (pathname === '/api/web') return json(res, 200, await web(listed(searchParams.get('term')), searchParams.get('page') ?? ''));
        return plain(res, 404, '');
      }
      if (req.method !== 'POST') return json(res, 405, { error: '없는 기능' });
      // 다른 사이트의 화면이 은석님 이름으로 누르지 못하게 한다
      if (req.headers.origin !== `http://${host}`) return json(res, 403, { error: '허용되지 않은 요청' });
      if (pathname === '/api/picture') return json(res, 200, { path: await savePicture(req) });
      const act = pathname.startsWith('/api/') && Object.hasOwn(DO, pathname.slice(5)) ? DO[pathname.slice(5)] : null;
      if (!act) return json(res, 404, { error: '없는 기능' });
      if (req.headers['content-type'] !== 'application/json') return json(res, 415, { error: '허용되지 않은 요청' });
      return json(res, 200, await act(JSON.parse((await body(req, 1024 * 1024)).toString('utf8'))));
    } catch (e) {
      if (!res.headersSent) json(res, e instanceof Refuse ? e.code : 500, { error: (e as Error).message });
      else res.end();
    }
  });

  server.once('listening', () => phone.start());

  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 32 * 1024 * 1024 });
  server.on('upgrade', (req, sock, head) => {
    // 거절하는 답을 쓰는 사이에 저쪽이 끊으면 나는 오류를 받아 두지 않으면 서버가 꺼진다
    sock.on('error', () => {});
    const refuse = () => void sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    try {
      const host = req.headers.host ?? '';
      if (req.url !== '/ws' || !hosts.includes(host) || req.headers.origin !== `http://${host}` || !allowed(req)) return refuse();
      wss.handleUpgrade(req, sock, head, attach);
    } catch (e) { console.error(`${new Date().toISOString()} ${(e as Error).stack}`); refuse(); }
  });
  function attach(ws: WebSocket): void {
    /** 화면마다 터미널마다 줄을 따로 둔다. 한 화면이 느려도 다른 화면이 밀리지 않는다 */
    const wires = new Map<string, Promise<Link | null>>();
    const say = (m: object) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
    const drop = (id: string) => { void wires.get(id)?.then((l) => l?.close()); wires.delete(id); };
    ws.on('error', () => {});
    ws.on('close', () => { views.delete(ws); hub.looking.delete(ws); for (const id of [...wires.keys()]) drop(id); });
    ws.on('message', async (raw) => {
      const m = JSON.parse(String(raw)) as { do: string; id: string; d: string; cols: number; rows: number; size: number; terms: string[]; front: boolean };
      if (m.do === 'look') { hub.looking.set(ws, { terms: m.terms, front: m.front }); void hub.refresh(); return; }
      if (m.do === 'unwatch') return drop(m.id);
      if (m.do === 'watch') {
        drop(m.id);
        const w: Promise<Link | null> = hub.terms.wire(m.id).then((l) => {
          l.on = say;
          l.closed = () => { if (wires.get(m.id) === w) { wires.delete(m.id); say({ ev: 'gone', id: m.id }); } };
          l.tell({ do: 'watch', id: m.id });
          return l;
        }, () => { say({ ev: 'gone', id: m.id }); return null; });
        wires.set(m.id, w);
        return;
      }
      if (m.do === 'type' && !NOT_TYPED.test(m.d)) { hub.touch(m.id, m.d); if (hub.hold(m.id, m.d)) return; }
      // 앞서 온 말이 먼저 가도록 줄이 이어지기를 기다린다
      (await wires.get(m.id))?.tell(m.do === 'type' ? { do: 'type', id: m.id, d: m.d } : m.do === 'size' ? { do: 'size', id: m.id, cols: m.cols, rows: m.rows } : { do: 'ack', id: m.id, size: m.size });
    });
    say({ ev: 'hello', build: build() });
    void hub.first().then(() => {
      if (ws.readyState !== ws.OPEN) return;
      say({ ev: 'view', view: hub.view });
      ws.send(boardMsg(hub.board.cards));
      say({ ev: 'phone', phone: phone.view });
      views.add(ws);
    });
  }
  return { server, url, phone, seen: () => shells.size + views.size > 0 || phone.view.on, close: () => { phone.close(); for (const v of views) v.terminate(); for (const r of shells) r.end(); server.close(); } };
}

if (process.argv[1] === import.meta.filename) {
  const port = Number(process.env.PORT ?? 4417), token = secret(), at = `http://127.0.0.1:${port}`;
  const hub = new Hub(new Terms()), { server, url, seen } = app(port, hub, token);
  // 앱을 끄셔도 서버는 남는다. 보실 화면이 없는 동안에는 판정을 부르지 않는다
  deps.seen = seen;
  const show = (u: string) => (process.argv.includes('--open') ? void execFile('open', [u]) : process.stdout.isTTY && console.log(`여는 주소(한 번만 쓸 수 있음): ${u}`));
  // 여기서 죽어도 세션은 살지만 화면이 끊긴다. 적어 두고 계속 돈다
  const note = (e: unknown) => console.error(`${new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' })} ${(e as Error)?.stack ?? e}`);
  process.on('unhandledRejection', note);
  server.once('error', async (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE') throw e;
    const r = await probe(at, token) !== 'ours' ? null : await fetch(`${at}/api/ticket`, { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: at, 'content-type': 'application/json' }, body: '{}' }).then((x) => x.json() as Promise<{ url?: string }>).catch(() => null);
    // 돌려받은 주소를 그대로 열지 않는다. 표만 꺼내 우리 주소에 붙인다
    const k = /\?k=([0-9a-f]{48})$/.exec(String(r?.url))?.[1];
    if (!k) { console.error(`${port}번을 다른 프로그램이 쓰고 있습니다. PORT=4500 npm start 처럼 다른 번호로 띄워 주세요.`); process.exit(1); }
    console.log('이미 켜져 있어 화면만 엽니다.');
    show(`${at}/?k=${k}`);
  });
  server.listen(port, '127.0.0.1', async () => {
    // 포트만 잡고 나머지를 켜지 못한 서버가 남으면, 앱은 붙는데 자동 처리도 세션들의 orca 명령도 돌지 않는다. 끝내면 맥이 다시 띄운다
    try {
      writeState('conn.json', { url: at, token });
      hub.start();
      await serveCli(join(stateDir(), 'cli.sock'), hub.desk);
    } catch (e) { note(new Error(`켜지 못해 끝냅니다: ${(e as Error).message}`)); process.exit(1); }
    process.on('uncaughtException', note);
    // 처음 켰을 때 한 번, 오르카에 걸어 두신 자동화를 꺼진 채로 옮겨 적는다. 적은 것이 있으면 다 지우셨더라도 다시 적지 않는다
    if (!process.env.GYEOLJAE_STATE && !existsSync(join(stateDir(), 'autos.json')) && hub.autos.orca()) void hub.autos.bring().catch((e: Error) => console.error(e.message));
    console.log(`ADE: ${at}/`);
    show(url());
  });
}

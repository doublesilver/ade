// 폰이 들어오는 문. 맥 문(server.ts)과 포트를 나눠, 폰에서 온 요청은 여기 적힌 일밖에 못 한다.
// 앞에는 tailscale serve 가 서서 HTTPS 를 풀어 넘긴다. tailnet 에는 은석님 계정으로 붙은 매장·사무실 기계도 많으므로
// 「tailnet 안이다」 「은석님 계정이다」는 문턱일 뿐이고, 맥에서 허락하신 기기에 내준 열쇠가 있어야 한다.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { body, Refuse, replier, same, savePicture } from './http.ts';
import type { Hub, Push } from './hub.ts';
import { sys } from './live.ts';
import { mask } from './mask.ts';
import type { Choice } from './pick.ts';
import { inTurn } from './prompt.ts';
import { checked, push, vapid, type Sub, type Vapid } from './push.ts';
import type { Sent } from './send.ts';
import { folders } from './sources.ts';
import { log, readState, writeState, type Reason } from './state.ts';
import { BIN, me, nodeAt, serve, serving, unserve } from './tail.ts';
import { screenText } from './talk.ts';

/** hash: 열쇠의 지문. 열쇠 자체는 폰에만 있다 · ips: 연결하실 때 그 기기가 쓰던 Tailscale 주소. 열쇠가 새도 다른 기기에서는 쓸 수 없다 */
type Device = { id: string; hash: string; name: string; os: string; ips: string[]; born: number; seen: number; push?: Sub };
/** host: 문을 켤 때의 맥 이름. 이름이 바뀌면 Tailscale 에 건 설정은 옛 이름으로 남는다 */
type Saved = { on: boolean; devices: Device[]; vapid?: Vapid; host?: string };
/** 맥 화면의 「폰」 창에 보일 것 */
export type PhoneView = {
  on: boolean; url: string;
  /** 켜 두셨는데 열지 못한 까닭 */
  why: string;
  devices: { id: string; name: string; os: string; born: number; seen: number; here: boolean; push: boolean }[];
  asking: { id: string; name: string; os: string; ip: string; code: string } | null;
};

/** 시험에서 줄이는 시간들(ms) */
export const pace = {
  ticket: 5 * 60_000, ask: 2 * 60_000, block: 10 * 60_000, beat: 20_000, retry: 30_000,
  /** 맥에서 먼저 보실 틈 */
  push: 10_000,
  /** 맥에 마지막으로 손대신 지 몇 ms 지났는가. 모르면 자리에 안 계신 것으로 본다. 알림은 못 받는 것보다 한 번 더 받는 편이 낫다 */
  idle: async (): Promise<number> => { const n = /"HIDIdleTime" = (\d+)/.exec(await sys.run('/usr/sbin/ioreg', ['-n', 'IOHIDSystem', '-d', '1', '-r', '-k', 'HIDIdleTime']).catch(() => ''))?.[1]; return n ? Number(n) / 1e6 : Infinity; },
};
/** 이만큼 틀린 표를 넣은 기계는 한동안 받지 않는다. 떠 있는 표는 버리지 않는다. 표는 128비트라 5분 안에 맞힐 수 없고, 버리면 tailnet 의 아무 기계나 연결을 훼방한다 */
const WRONG = 5;

const file = (n: string) => readFileSync(new URL(`../public/${n}`, import.meta.url));
/** 껍데기 화면. 은석님 것이 하나도 없어 열쇠를 묻지 않는다 */
const STATIC: Record<string, [string, string]> = {
  '/': ['phone.html', 'text/html; charset=utf-8'], '/phone.js': ['phone.js', 'text/javascript; charset=utf-8'], '/phone.css': ['phone.css', 'text/css; charset=utf-8'], '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/phone.webmanifest': ['phone.webmanifest', 'application/manifest+json'], ...Object.fromEntries(['icon-192.png', 'icon-512.png', 'icon-full.png', 'badge.png'].map((f) => [`/${f}`, [f, 'image/png']])),
};
const build = () => createHash('sha256').update(file('phone.js')).update(file('phone.css')).digest('hex').slice(0, 12);
const print = (key: string) => createHash('sha256').update(key).digest('hex');
/** 100.64.0.0/10 과 fd7a:115c:a1e0::/48 */
const inTailnet = (ip: string) => /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(ip) || /^fd7a:115c:a1e0:[0-9a-f:]+$/.test(ip);
const text = (v: unknown, n: number) => (typeof v === 'string' ? v : '').slice(0, n);
const NO_SHELL = '셸에 넣은 글은 맥에서 그대로 명령으로 실행되어, 폰에서는 셸에 글을 넣지 않습니다. 맥에서 해 주세요';
const mine = (lane?: string) => lane === '답할 것' || lane === '손이 필요한 것';
/** 폰이 그대로 되돌려 주거나 그것으로 찾는 값. 가리면 누르기와 열기가 깨진다 */
const EXACT = new Set(['ev', 'build', 'term', 'terminal', 'tab', 'tabs', 'sid', 'id', 'ids', 'key', 'folder', 'folders', 'path', 'vapid', 'lane', 'state']);
/** 폰으로 나가는 글은 마지막에 한 번 더 가린다. order 는 목록이면 카드 번호이고, 글이면 은석님 말씀이다 */
const veil = (v: unknown, k = ''): unknown => (EXACT.has(k) || (k === 'order' && Array.isArray(v)) ? v : typeof v === 'string' ? mask(v)
  : Array.isArray(v) ? v.map((x) => veil(x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([n, x]) => [n, veil(x, n)])) : v);
const veiled = (s: string) => JSON.stringify(veil(JSON.parse(s)));

export class Phone {
  readonly #hub: Hub;
  readonly #port: number;
  /** 새로 붙은 화면이 받을 첫 소식(목록과 카드 모두) */
  readonly #first: () => string[];
  /** 맥 화면에 보일 것이 바뀌었다 */
  readonly #changed: (v: PhoneView) => void;
  #s: Saved;
  #server: Server | null = null;
  #host = '';
  #login = '';
  #why = '';
  #socks = new Map<WebSocket, string>();
  #ticket = { k: '', until: 0 };
  #wrong = new Map<string, { n: number; until: number }>();
  #asking: { id: string; wait: string; code: string; name: string; os: string; ip: string; ips: string[]; until: number; said: 'wait' | 'yes' | 'no'; device: string } | null = null;
  #timers = new Set<NodeJS.Timeout>();
  #retry: NodeJS.Timeout | null = null;

  constructor(hub: Hub, port: number, first: () => string[], changed: (v: PhoneView) => void) {
    [this.#hub, this.#port, this.#first, this.#changed] = [hub, port, first, changed];
    // 깨진 파일이면 연결된 기기가 없는 것으로 시작한다. 옛 사본으로 되돌리면 끊으신 기기가 되살아난다
    const s = readState<Partial<Saved>>('phone.json', {});
    this.#s = { on: s.on === true, devices: Array.isArray(s.devices) ? s.devices.filter((d) => /^[0-9a-f]{64}$/.test(d?.hash) && Array.isArray(d.ips)) : [], vapid: s.vapid, host: s.host };
  }
  /** 켜 두셨던 문이면 다시 연다. 맥 문이 포트를 잡은 뒤에 부른다. 이미 떠 있는 서버 옆에서 잠깐 뜬 것이 문을 빼앗으면 안 된다 */
  start(): void { if (this.#s.on) void this.#resume(); }

  // ── 맥에서 하시는 일
  get view(): PhoneView {
    const a = this.#asking, here = new Set(this.#socks.values());
    return {
      on: !!this.#server, url: this.#server ? `https://${this.#host}/` : '', why: this.#why,
      devices: this.#s.devices.map(({ id, name, os, born, seen, push: p }) => ({ id, name, os, born, seen, here: here.has(id), push: !!p })),
      asking: a && a.said === 'wait' && a.until > Date.now() ? { id: a.id, name: a.name, os: a.os, ip: a.ip, code: a.code } : null,
    };
  }
  #tell(): void { this.#changed(this.view); }
  #turn = <T>(f: () => Promise<T>) => inTurn('폰 문', f);

  on(): Promise<PhoneView> {
    return this.#turn(async () => {
      if (this.#server) return this.view;
      const { host, login } = await me(), now = await serving(host, this.#port);
      if (now === 'other') throw new Error(await this.#taken(host));
      await this.#listen(host, login);
      try {
        if (now === 'free') await serve(this.#port);
        if (await serving(host, this.#port) !== 'ours') throw new Error(`Tailscale 에 건 설정이 뜻한 것과 달라 열지 않았습니다. 터미널에서 ${BIN} serve status 로 봐 주세요`);
        this.#save({ on: true, host });
      } catch (e) {
        this.#shut();
        // 우리가 건 것만 되돌린다
        if (now === 'free' && await serving(host, this.#port).catch(() => '') === 'ours') await unserve().catch(() => {});
        throw e;
      }
      this.#why = '';
      log('폰 문 켬', '');
      this.#tell();
      return this.view;
    });
  }
  /** 문부터 닫는다. Tailscale 쪽을 지우지 못해도 여기로는 들어올 수 없다 */
  off(): Promise<PhoneView> {
    return this.#turn(async () => {
      const host = this.#host;
      this.#shut();
      this.#why = '';
      let bad = '';
      try { this.#save({ on: false }); } catch (e) { bad = `문은 닫았지만 디스크에 적지 못해, 앱을 다시 켜면 열릴 수 있습니다 (${(e as Error).message})`; }
      try { const at = host || (await me()).host; if (await serving(at, this.#port) === 'ours') await unserve(); } catch (e) { bad ||= `문은 닫았지만 Tailscale 에 건 설정은 지우지 못했습니다. 폰에서는 들어올 수 없습니다 (${(e as Error).message})`; }
      log('폰 문 끔', '');
      this.#tell();
      if (bad) throw new Error(bad);
      return this.view;
    });
  }
  /** 서버를 다시 켰을 때 켜 두셨던 문을 다시 연다. Tailscale 설정은 읽기만 하고, 사라졌거나 바뀌었으면 닫힌 채로 까닭을 보인다 */
  async #resume(): Promise<void> {
    await this.#turn(async () => {
      if (!this.#s.on || this.#server) return;
      const was = this.#why;
      try {
        const { host, login } = await me(), now = await serving(host, this.#port);
        if (now !== 'ours') throw new Error(now === 'free' ? 'Tailscale 에 걸어 둔 설정이 사라져 닫혀 있습니다. 다시 켜 주세요' : await this.#taken(host));
        await this.#listen(host, login);
        this.#why = '';
        if (this.#s.host !== host) try { this.#save({ host }); } catch { /* 이름이 바뀌었을 때의 안내만 덜 자세해진다 */ }
      } catch (e) {
        this.#why = (e as Error).message;
        // 맥을 켠 직후에는 Tailscale 이 아직 안 떠 있다
        this.#retry = setTimeout(() => void this.#resume(), pace.retry);
        this.#retry.unref();
      }
      if (this.#server || was !== this.#why) this.#tell();
    });
  }
  /** 443 이 우리 것이 아닌 까닭. 옛 이름으로 건 것은 `serve --https=443 off` 로는 지워지지 않는다(지금 이름의 것만 찾는다) */
  async #taken(host: string): Promise<string> {
    const was = this.#s.host;
    return was && was !== host && await serving(was, this.#port) === 'ours'
      ? `맥의 Tailscale 이름이 바뀌었는데 옛 이름(${was})으로 건 설정이 남아 있어 폰에서 열 수 없습니다. 터미널에서 ${BIN} serve reset 으로 지우고, 스위치를 ${this.#server ? '껐다 켜' : '다시 켜'} 주세요(따로 걸어 두신 serve 설정이 있으면 함께 지워집니다). 주소가 바뀌었으니 폰도 새로 연결하셔야 합니다`
      : `이 맥의 443 번에 다른 것이 걸려 있어 열지 않았습니다. 터미널에서 ${BIN} serve status 로 무엇인지 봐 주세요`;
  }
  /** QR 을 띄우기 전에. 앞의 Tailscale 이 꺼졌거나 맥의 이름이 바뀌면, 문은 열려 있어도 폰에서는 열리지 않는다 */
  async check(): Promise<void> {
    if (!this.#server) return; // 켜시라고 ticket() 이 말한다
    const { host } = await me(), now = await serving(host, this.#port);
    if (now === 'other') throw new Error(await this.#taken(host));
    if (host !== this.#host || now !== 'ours') throw new Error('Tailscale 에 걸어 둔 설정이 사라졌거나 맥의 이름이 바뀌었습니다. 스위치를 껐다 켜 주세요');
  }
  /** QR 에 실을 주소. 표는 # 뒤에 싣는다. 브라우저가 서버로 보내지 않는 자리라 어디의 기록에도 남지 않는다 */
  ticket(): { url: string; until: number } {
    if (!this.#server) throw new Error('폰에서 여는 스위치를 먼저 켜 주세요');
    this.#asking = null;
    this.#ticket = { k: randomBytes(16).toString('base64url'), until: Date.now() + pace.ticket };
    this.#tell();
    return { url: `https://${this.#host}/#k=${this.#ticket.k}`, until: this.#ticket.until };
  }
  /** 창을 닫으시면 떠 있던 표도 버린다 */
  forget(): void { this.#ticket = { k: '', until: 0 }; }
  answer(id: string, ok: boolean): PhoneView {
    const a = this.#asking;
    if (a?.id !== id || a.said !== 'wait' || a.until < Date.now()) throw new Error('이미 지나간 연결 요청입니다. QR 을 다시 띄워 주세요');
    a.said = ok ? 'yes' : 'no';
    a.until = Date.now() + 60_000;
    this.#tell();
    return this.view;
  }
  /** 끊는다. 열쇠가 죽고, 열려 있던 연결도 그 자리에서 끊긴다 */
  drop(id: string): PhoneView {
    if (this.#asking?.device === id) this.#asking = null;
    const devices = this.#s.devices.filter((d) => d.id !== id), was = this.#s.devices.length;
    this.#s.devices = devices;
    this.#kick(id);
    if (was !== devices.length) log('폰 끊음', id);
    this.#tell();
    try { this.#save({}); } catch (e) { throw new Error(`지금은 끊었지만 디스크에 적지 못해, 앱을 다시 켜면 되살아날 수 있습니다 (${(e as Error).message})`); }
    return this.view;
  }
  close(): void { this.#shut(); for (const t of this.#timers) clearTimeout(t); }

  #save(patch: Partial<Saved>): void { this.#s = { ...this.#s, ...patch }; writeState('phone.json', this.#s); }
  #kick(id: string): void { for (const [ws, d] of this.#socks) if (d === id) { this.#socks.delete(ws); this.#hub.looking.delete(ws); ws.terminate(); } }
  #shut(): void {
    if (this.#retry) clearTimeout(this.#retry);
    this.#server?.close();
    this.#server?.closeAllConnections();
    this.#server = this.#asking = null;
    this.forget();
    for (const id of new Set(this.#socks.values())) this.#kick(id);
  }
  async #listen(host: string, login: string): Promise<void> {
    const server = createServer((req, res) => void this.#serve(req, res)), wss = new WebSocketServer({ noServer: true, perMessageDeflate: { threshold: 2048 }, maxPayload: 64 * 1024 });
    server.on('upgrade', (req, sock, head) => {
      sock.on('error', () => {});
      try {
        const from = this.#from(req), d = from && req.url === '/ws' && req.headers.origin === `https://${host}` ? this.#device(req, from) : null;
        if (!d) return void sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');
        wss.handleUpgrade(req, sock, head, (ws) => this.#attach(ws, d));
      } catch (e) { console.error(`${new Date().toISOString()} ${(e as Error).stack}`); sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); }
    });
    await new Promise<void>((ok, no) => server.once('error', (e: NodeJS.ErrnoException) => no(e.code === 'EADDRINUSE' ? new Error(`${this.#port}번을 다른 프로그램이 쓰고 있어 열지 못했습니다`) : e)).listen(this.#port, '127.0.0.1', ok));
    [this.#server, this.#host, this.#login] = [server, host, login];
  }

  // ── 문 앞에서
  /** Tailscale 이 넘긴, 은석님 계정 기기의 요청이면 그 기기의 주소. 머리글은 Tailscale 이 손님이 쓴 것을 지우고 새로 적는다(serve.go).
   *  계정이 없는 기계(tagged)와 인터넷(funnel)에서 온 것에는 계정 이름이 없다 */
  #from(req: IncomingMessage): string {
    const h = req.headers, ip = String(h['x-forwarded-for'] ?? '');
    return h.host === this.#host && h['tailscale-user-login'] === this.#login && !h['tailscale-funnel-request'] && h['x-forwarded-proto'] === 'https' && inTailnet(ip) ? ip : '';
  }
  /** 열쇠의 앞 16자가 기기 이름표이고, 나머지까지 지문이 맞아야 한다 */
  #device(req: IncomingMessage, from: string): Device | null {
    const key = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization ?? '')?.[1] ?? /^ade, ?([0-9a-f]{64})$/.exec(req.headers['sec-websocket-protocol'] ?? '')?.[1] ?? '';
    const d = this.#s.devices.find((x) => x.id === key.slice(0, 16));
    if (!d || !same(print(key), d.hash) || !d.ips.includes(from)) return null;
    if (this.#asking?.device === d.id) this.#asking = null; // 열쇠를 잘 받았다. 더 내주지 않는다
    if (Date.now() - d.seen > 60_000) { d.seen = Date.now(); try { this.#save({}); } catch { /* 마지막 접속 때만 옛것으로 남는다 */ } }
    return d;
  }

  async #serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { reply, json } = replier(() => `style-src 'self'; connect-src 'self' wss://${this.#host}; img-src 'self' data: blob:; manifest-src 'self'; worker-src 'self'`);
    // 짝짓기의 답(열쇠)만 그대로 나간다
    const give = (code: number, v: unknown) => json(res, code, veil(v) as object);
    let mate = false;
    try {
      const from = this.#from(req);
      if (!from) return json(res, 403, { error: '허용되지 않은 주소' });
      const u = URL.parse(req.url ?? '/', `https://${this.#host}`), get = req.method === 'GET';
      if (u?.host !== this.#host) return json(res, 400, { error: '읽을 수 없는 주소' });
      const { pathname, searchParams } = u;
      const s = get && STATIC[pathname.startsWith('/s/') ? '/' : pathname];
      if (s) return reply(res, 200, s[1], file(s[0]));
      if (!get && req.method !== 'POST') return json(res, 405, { error: '없는 기능' });
      // 다른 사이트의 화면이 은석님 이름으로 누르지 못하게 한다
      if (!get && req.headers.origin !== `https://${this.#host}`) return json(res, 403, { error: '허용되지 않은 요청' });
      const read = async (max: number) => { if (req.headers['content-type'] !== 'application/json') throw new Refuse(415, '허용되지 않은 요청'); try { return Object(JSON.parse((await body(req, max)).toString('utf8'))) as Record<string, unknown>; } catch (e) { throw e instanceof Refuse ? e : new Refuse(400, '읽을 수 없는 요청'); } };
      if (!get && pathname === '/pair') return json(res, 200, await this.#pair(from, await read(2048)));
      if (!get && pathname === '/pair/wait') return json(res, 200, this.#waited(from, await read(2048)));
      const d = this.#device(req, from);
      if (!d) return json(res, 401, { error: '연결되지 않은 기기입니다. 맥의 「폰」 창에서 다시 연결해 주세요' });
      mate = true;
      if (get) {
        if (pathname === '/api/me') return give(200, { name: d.name, push: !!d.push, vapid: this.#vapid().pub });
        if (pathname === '/api/folders') return give(200, { folders: await folders() });
        if (pathname === '/api/talk') return give(200, await this.#hub.talk(this.#row(searchParams.get('term')).term, searchParams));
        if (pathname === '/api/screen') return give(200, await this.#screen(searchParams.get('term') ?? ''));
        return json(res, 404, { error: '없는 기능' });
      }
      if (pathname === '/api/picture') return give(200, { path: await savePicture(req) });
      const act = pathname.startsWith('/api/') && Object.hasOwn(this.#do, pathname.slice(5)) ? this.#do[pathname.slice(5)] : null;
      if (!act) return json(res, 404, { error: '폰에서는 할 수 없는 일입니다' });
      const b = await read(1024 * 1024);
      // 본문을 받는 사이에 끊으셨을 수 있다
      if (!this.#s.devices.includes(d)) return json(res, 401, { error: '연결이 끊긴 기기입니다' });
      return give(200, await act(b, d));
    } catch (e) {
      // 맥이 낸 오류에는 폴더 이름이 들어 있기도 하다. 열쇠를 보인 폰에만 그대로 말한다
      const say = e instanceof Refuse || mate ? (e as Error).message : '처리하지 못했습니다';
      if (say !== (e as Error).message) console.error(`${new Date().toISOString()} 폰 문: ${(e as Error).stack}`);
      if (!res.headersSent) give(e instanceof Refuse ? e.code : 500, { error: say });
      else res.end();
    }
  }

  // ── 짝짓기
  async #pair(ip: string, b: Record<string, unknown>): Promise<object> {
    const now = Date.now(), t = this.#ticket;
    if (this.#misses(ip, now) >= WRONG) throw new Refuse(429, '틀린 주소로 여러 번 와서 이 기기의 연결을 10분 동안 받지 않습니다');
    if (t.until < now || !same(text(b.k, 100), t.k)) {
      await this.#missed(ip, now);
      throw new Refuse(403, '이미 쓰였거나 시간이 지난 QR 입니다. 맥의 「폰」 창에서 새로 띄워 주세요');
    }
    // 묻는 사이에 같은 표로 또 들어오지 못하게 먼저 버린다
    this.forget();
    const n = await nodeAt(ip).catch(() => null);
    if (!n) throw new Refuse(503, 'Tailscale 에서 이 기기를 찾지 못했습니다. 맥에서 QR 을 새로 띄워 다시 해 주세요');
    const wait = randomBytes(24).toString('hex');
    // 두 화면의 숫자가 같아야 은석님 손에 있는 그 폰이다
    this.#asking = { id: randomBytes(8).toString('hex'), wait, code: String(parseInt(print(wait).slice(0, 8), 16) % 10000).padStart(4, '0'), name: n.name.slice(0, 60), os: n.os.slice(0, 20), ip, ips: n.ips, until: now + pace.ask, said: 'wait', device: '' };
    this.#tell();
    return { wait, code: this.#asking.code };
  }
  /** 이 주소에서 틀린 횟수. 막는 시간이 지났으면 처음부터 다시 센다 */
  #misses(ip: string, now: number): number { const w = this.#wrong.get(ip); return w && w.until >= now ? w.n : 0; }
  /** 틀린 표를 넣은 기계를 센다. 누구인지 묻기 전에 세어야 한다. 물은 뒤에 세면, 한꺼번에 들이민 것이 모두 지나가 그 수만큼 Tailscale 명령이 뜬다 */
  async #missed(ip: string, now: number): Promise<void> {
    const n = this.#misses(ip, now) + 1, until = now + pace.block;
    this.#wrong.set(ip, { n, until });
    const who = await nodeAt(ip).catch(() => null), ips = who?.ips ?? [], most = Math.max(n, ...ips.map((i) => this.#misses(i, now)));
    // 한 기계는 IPv4 와 IPv6 로 온다. 기계의 모든 주소에 같은 횟수를 적는다
    for (const i of ips) this.#wrong.set(i, { n: most, until });
    if (n !== WRONG) return;
    log(`폰 문 막음: ${who?.name ?? ip}`, '');
    this.#hub.on({ ev: 'notify', id: `phone:wrong:${who?.name ?? ip}`, title: `폰 연결을 여러 번 틀린 기기를 막았습니다: ${who?.name ?? ip}`, body: '10분 동안 받지 않습니다. 은석님의 폰이면 그 뒤에 QR 을 새로 띄워 주세요', path: '/' });
  }
  /** 폰이 허락을 기다리며 되묻는다. 답이 가다 끊길 수 있어, 폰이 열쇠를 써 볼 때까지는 다시 물으면 새 열쇠를 준다 */
  #waited(ip: string, b: Record<string, unknown>): object {
    const a = this.#asking;
    if (!a || a.ip !== ip || !same(text(b.wait, 100), a.wait) || a.until < Date.now()) throw new Refuse(403, '연결 요청이 지나갔습니다. 맥에서 QR 을 새로 띄워 주세요');
    if (a.said === 'wait') return { state: 'wait' };
    if (a.said === 'no') { this.#asking = null; throw new Refuse(403, '맥에서 연결하지 않겠다고 하셨습니다'); }
    const id = a.device || randomBytes(8).toString('hex'), key = id + randomBytes(24).toString('hex'), now = Date.now(), { devices } = this.#s;
    try { this.#save({ devices: [...devices.filter((d) => d.id !== id), { id, hash: print(key), name: a.name, os: a.os, ips: a.ips, born: now, seen: now }] }); } catch (e) {
      // 폰은 열쇠를 받지 못했다. 목록에 두면 연결된 것으로 보인다
      this.#s.devices = devices;
      this.#why = `디스크에 적지 못해 「${a.name}」을 연결하지 못했습니다 (${(e as Error).message})`;
      this.#tell();
      throw new Refuse(500, '맥이 디스크에 적지 못해 연결하지 못했습니다. 맥의 「폰」 창에 까닭이 적혀 있습니다');
    }
    this.#why = '';
    if (!a.device) {
      log('폰 연결', id);
      // 같은 계정의 프로그램이 혼자 짝짓기를 마칠 수 있어, 적어도 아셔야 한다
      this.#hub.on({ ev: 'notify', id: `phone:${id}`, title: `새 폰이 연결됐습니다: ${a.name}`, body: '모르시는 기기면 맥의 「폰」 창에서 끊으십시오', path: '/' });
    }
    a.device = id;
    this.#tell();
    return { key };
  }

  // ── 폰에서 하실 수 있는 일. 여기 없는 것(셸, 옮겨 오기, 자판 치기, 터미널 크기, 기기 관리, 이 문을 여닫기)은 맥에서만 된다
  #do: Record<string, (b: any, d: Device) => unknown> = {
    new: async (b) => ({ term: await this.#hub.open({ folder: text(b.folder, 1000), claude: true }) }),
    close: async (b) => ({ ask: await this.#hub.close(this.#row(b.term).term, b.sure === true) }),
    reopen: async (b) => await this.#hub.reopen(text(b.term, 100)) ?? { term: null },
    // 있는 봇을 띄우는 것까지만. 만들고 옮겨 오는 일은 맥에서 하신다
    bot: (b) => this.#hub.openBot(text(b.name, 200)),
    revive: (b) => { const r = this.#row(b.term); if (!r.sid) throw new Error('하던 대화가 없는 셸이라 폰에서는 열지 않습니다'); return this.#hub.revive(r.term); },
    name: (b) => this.#hub.name(this.#row(b.term).term, text(b.name, 200)),
    halt: (b) => this.#hub.halt(this.#row(b.term).term, text(b.sid, 100)),
    put: (b) => this.#hub.clear(text(b.id, 200), text(b.key, 200), (['이미 처리함', '물음이 아님'] as Reason[]).find((x) => x === b.why) ?? null, b),
    auto: (b) => this.#hub.autos.turn(text(b.id, 200), b.on === true),
    send: (b): Promise<Sent> | Sent => {
      const no = (why: string): Sent => ({ how: 'refused', why }), n = text(b.n, 100), term = text(b.term, 100), say = text(b.text, 200_000), ids = Array.isArray(b.ids) ? b.ids.filter((x: unknown): x is string => typeof x === 'string').slice(0, 100) : [];
      // 번호가 없으면 끊겼다 이어질 때 두 번 나가는 것을 막지 못한다
      if (!/^[\w-]{8,100}$/.test(n)) return no('보내기 번호가 없어 보내지 않았습니다');
      if (this.#hub.view.rows.find((r) => r.term === term)?.state.match(/^(?:shell|program)$/)) return no(NO_SHELL);
      // 보이지 않는 글자를 앞에 두면 화면에서는 멀쩡해 보이는데 Claude 는 그것을 버리고 읽는다
      // 눈에 안 보이는 것: 빈칸, 제어·서식 글자, 조합 표시, 한글 채움 글자 같은 것, 점자 빈칸
      if (/^[\s\p{C}\p{M}\p{Default_Ignorable_Code_Point}\u2800]*[!！]/u.test(say.normalize('NFC'))) return no(NO_SHELL);
      return this.#hub.answer({ n, term, sid: text(b.sid, 100) || '없음', ids, text: say });
    },
    // 보내는 것은 고르신 자리와 직접 쓰신 글뿐이다. 창이 그 물음의 창인지는 맥이 화면과 기록으로 다시 본다
    pick: (b): Promise<Sent> | Sent => {
      const n = text(b.n, 100), picks = (Array.isArray(b.picks) ? b.picks.slice(0, 20) : []).map((p: { at?: unknown; text?: unknown } | null): Choice => ({ at: Array.isArray(p?.at) ? p.at.filter((k: unknown): k is number => typeof k === 'number').slice(0, 20) : [], text: text(p?.text, 20_000) }));
      if (!/^[\w-]{8,100}$/.test(n)) return { how: 'refused', why: '보내기 번호가 없어 보내지 않았습니다' };
      return this.#hub.choose({ n, term: text(b.term, 100), sid: text(b.sid, 100) || '없음', ask: text(b.ask, 200), picks });
    },
    push: (b, d) => {
      if (b.sub === null) delete d.push; else d.push = checked(b.sub);
      this.#save({});
      this.#tell();
      return { push: !!d.push };
    },
  };
  #row(term: unknown) { const r = this.#hub.view.rows.find((x) => x.term === term); if (!r) throw new Error('목록에 없는 세션입니다'); return r; }
  /** 지금 화면을 글로만. 크기를 바꾸지도 자판을 넘기지도 않는다 */
  async #screen(term: string): Promise<object> {
    const r = this.#row(term), cols = (await this.#hub.terms.list()).find((i) => i.id === r.term)?.cols;
    if (!cols) throw new Error('꺼진 터미널입니다');
    // 넉넉히 읽어 가린 뒤에 자른다. 먼저 자르면 개인키의 머리줄이 잘려 나가 본문이 그대로 남는다.
    // 터미널이 지닌 5000줄을 다 가리면 긴 값이 이어진 화면에서 서버가 1분 넘게 멈춘다. 가리는 것은 끝 300줄이고, 그 앞은 열린 채인 머리줄만 찾는다
    const lines = (await this.#hub.terms.text(r.term, 6000)).split('\n'), tail = lines.slice(-300), before = lines.slice(0, -300).join('\n');
    const head = [...before.matchAll(/-----BEGIN [A-Z ]*PRIVATE KEY[A-Z ]*-----/g)].at(-1);
    if (head && !before.includes('-----END ', head.index)) tail.unshift(head[0]);
    return { text: screenText(tail.join('\n'), cols).split('\n').slice(-200).join('\n') };
  }

  // ── 화면에 알리기
  /** 맥 화면에 가는 소식(목록·카드)이 그대로 간다. 카드의 글은 이미 가린 것이다 */
  tell(s: string): void {
    if (!this.#socks.size) return;
    const out = veiled(s);
    for (const ws of this.#socks.keys()) {
      // 신호가 약해 밀리면 쌓아 두지 않고 끊는다. 다시 붙으면 처음부터 새것을 받는다
      if (ws.bufferedAmount > 8 * 1024 * 1024) ws.terminate(); else ws.send(out);
    }
  }
  #attach(ws: WebSocket, d: Device): void {
    let alive = true;
    // 지하철에서 끊긴 줄은 한참 동안 살아 있는 것으로 보인다. 그동안 「보고 계신다」고 치면 알림이 하나도 안 간다
    const beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, pace.beat);
    ws.on('pong', () => { alive = true; });
    ws.on('error', () => {});
    ws.on('close', () => { clearInterval(beat); this.#hub.looking.delete(ws); if (this.#socks.delete(ws)) this.#tell(); });
    ws.on('message', (raw) => {
      alive = true;
      let m: { do?: unknown; terms?: unknown; front?: unknown };
      try { m = Object(JSON.parse(String(raw))); } catch { return; }
      // 자판과 크기는 아예 받지 않는다
      if (m.do !== 'look' || !this.#socks.has(ws)) return;
      this.#hub.looking.set(ws, { terms: Array.isArray(m.terms) ? m.terms.filter((x) => typeof x === 'string').slice(0, 8) : [], front: m.front === true });
      void this.#hub.refresh();
    });
    ws.send(JSON.stringify({ ev: 'hello', build: build() }));
    void this.#hub.first().then(() => {
      if (ws.readyState !== ws.OPEN || !this.#s.devices.includes(d)) return ws.terminate();
      this.#socks.set(ws, d.id);
      for (const s of this.#first()) ws.send(veiled(s));
      this.#tell();
    });
  }

  // ── 폰 알림
  #vapid(): Vapid { if (!this.#s.vapid) this.#save({ vapid: vapid() }); return this.#s.vapid!; }
  /** 맥에 알린 것을 폰에도 알린다. 맥에서 먼저 보시거나 답하실 틈을 두고 다시 본다 */
  hear(p: Push): void {
    if (p.ev !== 'notify' || !this.#server || !this.#s.devices.some((d) => d.push)) return;
    const t = setTimeout(() => { this.#timers.delete(t); void this.#send(p).catch((e: Error) => console.error(`폰 알림 실패: ${e.message}`)); }, pace.push);
    this.#timers.add(t);
  }
  async #send(p: Extract<Push, { ev: 'notify' }>): Promise<void> {
    const term = /^\/s\/(.+)$/.exec(p.path)?.[1] ?? '', card = this.#hub.board.cards.find((c) => c.terminal === term), row = this.#hub.view.rows.find((r) => r.term === term), kind = /^(done|lost|unread|auto):/.exec(p.id)?.[1] ?? 'ask';
    // 그사이 답하셨거나 보셨다
    if (kind === 'ask' && !mine(card?.lane)) return;
    if (kind === 'done' && !row?.fresh) return;
    // 맥에서 이 앱을 앞에 두고 쓰고 계시면 거기서 보신다. 앞에 둔 채 자리를 뜨셨을 수 있어 손대신 때도 본다
    const front = [...this.#hub.looking].some(([who, v]) => v.front && !this.#socks.has(who as WebSocket));
    if (front && await pace.idle() < 60_000) return;
    // 푸시 회사를 거쳐 가고 잠긴 화면에도 뜬다. 세션 이름까지만 싣고, 물음과 보고의 글은 싣지 않는다
    const say = { ask: card?.items.length ? `물음 ${card.items.length}개가 답을 기다립니다` : '봐 주셔야 할 것이 있습니다', done: '', lost: '열어서 되살리시면 이어집니다', unread: '보내신 말이 전해지지 않았을 수 있습니다', auto: '' }[kind];
    const message = { title: mask(p.title).slice(0, 80), body: say, path: p.path, tag: term || kind, silent: p.silent === true }, topic = createHash('sha256').update(message.tag).digest('base64url').slice(0, 32);
    await Promise.all(this.#s.devices.map(async (d) => {
      const to = d.push;
      if (!to || await push(to, this.#vapid(), message, topic) !== 'gone' || d.push !== to || !this.#s.devices.includes(d)) return;
      delete d.push;
      this.#save({});
      this.#tell();
    }));
  }
}

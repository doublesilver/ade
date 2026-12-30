import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { createConnection, createServer as createSocket, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { WebSocket } from 'ws';
import { probe } from '../src/boot.ts';
import { rig } from './rig.ts';
import { scratch } from './scratch.ts';

const r = await rig(), { hub, wait, row, card } = r;
const { server, url } = await r.serve();
hub.start();
after(() => r.close());
const port = Number(new URL(r.at()).port), key = { authorization: `Bearer ${r.token}` }, origin = r.at();
type Res = { status: number; headers: Record<string, string | string[] | undefined>; body: string };
/** Host 까지 마음대로 적어 보낸다. fetch 로는 못 한다 */
const call = (path: string, o: { method?: string; headers?: Record<string, string>; body?: string | Buffer } = {}) => new Promise<Res>((ok, no) => {
  const q = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: { host: `127.0.0.1:${port}`, ...o.headers } }, (x) => {
    let body = '';
    x.on('data', (c) => (body += c)).on('end', () => ok({ status: x.statusCode!, headers: x.headers, body }));
  });
  q.on('error', no);
  q.end(o.body);
});
const status = async (...a: Parameters<typeof call>) => (await call(...a)).status;
const json = { ...key, origin, 'content-type': 'application/json' };

test('열쇠 주소는 한 번만 통하고, 열쇠 없이는 아무것도 읽거나 시킬 수 없다', async () => {
  assert.equal((server.address() as { address: string }).address, '127.0.0.1', '이 맥에서만 열린다');
  // 화면 파일 셋에는 은석님 것이 없다. 나머지는 모두 열쇠가 있어야 한다
  for (const p of ['/', '/?k=x', '/app.js', '/app.css', '/s/term_1']) assert.equal(await status(p), 200, p);
  for (const p of ['/api/folders', '/api/theirs', '/shell/events', '/token', '/app.js/x']) assert.equal(await status(p), 401, p);
  const bare = { origin, 'content-type': 'application/json' };
  assert.equal(await status('/api/ticket', { method: 'POST', headers: bare, body: '{}' }), 401);
  for (const h of [{ authorization: 'Bearer cd' }, { cookie: `gyeoljae=${r.token}` }] as Record<string, string>[]) assert.equal(await status('/api/folders', { headers: h }), 401, '쿠키는 이 맥의 다른 서버에도 실려 가므로 받지 않는다');
  assert.equal(await status('/api/folders', { headers: key }), 200);

  const swap = (u: string, h: Record<string, string> = bare) => call('/enter', { method: 'POST', headers: h, body: JSON.stringify({ k: new URL(u).searchParams.get('k') }) }), one = url();
  for (const o of ['', 'http://evil.example', `http://127.0.0.1:${port + 1}`]) assert.equal((await swap(one, { ...bare, origin: o })).status, 401, o);
  for (const k of ['', 'x', 'a'.repeat(48)]) assert.equal((await swap(`http://x/?k=${k}`)).status, 403, k);
  const first = await swap(one);
  assert.deepEqual([first.status, JSON.parse(first.body), first.headers['set-cookie']], [200, { key: r.token }, undefined]);
  assert.equal((await swap(one)).status, 403, '한 번 쓴 표');
  assert.equal((await swap(`http://x/?k=`)).status, 403, '표를 내지 않은 동안의 빈 표');
  const { url: again } = JSON.parse((await call('/api/ticket', { method: 'POST', headers: json, body: '{}' })).body) as { url: string };
  assert.equal((await swap(again)).status, 200, '켜져 있을 때 다시 열 수 있다');
});

test('다른 사이트가 이름을 돌리거나 대신 누르지 못한다', async () => {
  assert.equal(await status('/', { headers: { ...key, host: 'evil.example' } }), 403);
  const post = (h: Record<string, string>, path = '/api/new') => status(path, { method: 'POST', headers: { ...json, ...h }, body: JSON.stringify({ folder: '~', run: 'shell' }) });
  for (const h of [{ origin: '' }, { origin: 'http://evil.example' }, { origin: `http://127.0.0.1:${port + 1}` }]) assert.equal(await post(h), 403, h.origin);
  assert.equal(await post({ 'content-type': 'text/plain' }), 415);
  assert.equal(hub.view.rows.length, 0, '아무 터미널도 열리지 않았다');
  for (const p of ['/api/toString', '/api/__proto__', '/api/', '/new']) assert.equal(await post({}, p), 404, p);
  assert.equal(await status('/api/new', { method: 'PUT', headers: json }), 405);
  assert.equal(await status('/api/name', { method: 'POST', headers: json, body: 'x'.repeat(1024 * 1024 + 1) }), 413);
  for (const p of ['/../src/server.ts', '/%2e%2e/src/server.ts', '/s/../../package.json']) assert.ok([404, 200].includes(await status(p, { headers: key })) && !(await call(p, { headers: key })).body.includes('"dependencies"'), p);
  const csp = String((await call('/')).headers['content-security-policy']);
  assert.match(csp, /default-src 'none'; script-src 'self';/);
  const dial = (headers: Record<string, string>, with_: string[] = []) => new Promise<string>((ok) => { const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, with_, { headers }); w.on('open', () => { ok(`열림 ${w.protocol}`); w.close(); }).on('error', (e) => ok(e.message)); });
  assert.match(await dial({ origin }), /403/, '열쇠 없는 연결 줄');
  assert.match(await dial({ ...key, origin: 'http://evil.example' }), /403/, '다른 사이트의 연결 줄');
  assert.match(await dial(key), /403/, '출처 없는 연결 줄');
  assert.match(await dial({ origin, cookie: `gyeoljae=${r.token}` }), /403/, '쿠키로는 들어오지 못한다');
  assert.match(await dial({ origin }, ['ade', 'cd'.repeat(24)]), /403/);
  assert.equal(await dial({ ...key, origin }), '열림 ', '맥 앱');
  assert.equal(await dial({ origin }, ['ade', r.token]), '열림 ade', '브라우저. 답에는 열쇠를 되돌려 적지 않는다');
});

test('연결 줄: 화면을 그대로 이어 받고, 친 글이 닿고, 바뀐 카드만 온다', async () => {
  const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { ...key, origin } }), got: any[] = [];
  w.on('message', (m) => got.push(JSON.parse(String(m))));
  const tell = (m: object) => w.send(JSON.stringify(m)), of = (ev: string) => got.filter((m) => m.ev === ev), out = (id: string) => got.filter((m) => m.id === id && m.d).map((m) => m.d).join('');
  await wait(() => of('board').length > 0, '첫 소식');
  assert.match(of('hello')[0].build, /^[0-9a-f]{12}$/);
  const made = await r.post('new', { folder: '~/projects/가나', run: 'shell' }), id = made.body.term as string;
  await wait(() => of('view').at(-1)?.view.rows.some((x: { term: string }) => x.term === id), '목록에 나타남');
  tell({ do: 'watch', id });
  tell({ do: 'size', id, cols: 77, rows: 20 });
  tell({ do: 'type', id, d: 'echo 안녕-$(stty size)\r' });
  await wait(() => out(id).includes('안녕-20 77'), '친 글의 결과');
  assert.ok(Date.now() - hub.keyed.get(id)! < 5000, '치신 때를 적어 둔다');
  hub.keyed.clear();
  tell({ do: 'type', id, d: '\x1b[I\x1b[<35;1;1M' });
  await r.claude();
  assert.equal(hub.keyed.size, 0, '초점과 마우스는 치신 것이 아니다');
  // 휠을 굴리시면 화살표 글쇠로 온다. 그 순간 글을 겹쳐 넣지는 않되, 치신 칸으로 적어 두지는 않는다
  const { body: { term: wheel } } = await r.post('new', { folder: '~/projects/가나', run: 'shell' });
  await wait(() => row(wheel)?.state === 'shell', '셸');
  tell({ do: 'type', id: wheel, d: '\x1bOA\x1bOA\x1bOA' });
  await wait(() => hub.keyed.has(wheel), '글쇠가 옴');
  const used = async () => (await hub.desk.list()).find((x) => x.id === wheel)!.used;
  assert.deepEqual([await used(), hub.tabs.terms[wheel].typed], [0, undefined]);
  tell({ do: 'type', id: wheel, d: 'l' });
  await wait(async () => (await used()) > 0, '글자는 치신 것이다');

  const [a] = hub.view.rows.filter((x) => x.state === 'idle').map((x) => x.term), b = await r.claude();
  await wait(() => of('board').at(-1).order.length === 2, '카드 둘');
  got.length = 0;
  await hub.answer({ term: a, sid: row(a)!.sid, ids: [], text: '물어봐' });
  await wait(() => card(a)?.lane === '답할 것' && of('board').at(-1)?.cards.some((x: { lane: string }) => x.lane === '답할 것'), '물음이 옴');
  assert.ok(of('board').every((m) => m.cards.every((x: { terminal: string }) => x.terminal !== b)), '바뀌지 않은 카드는 다시 보내지 않는다');
  assert.equal(of('board').at(-1).order.length, 2);
  // 없는 터미널을 보자고 하면 조용히 있지 않고 없다고 한다
  tell({ do: 'watch', id: 'term_없음' });
  await wait(() => of('gone').length > 0, '없다는 답');
  w.close();
});

test('맥 앱에는 숫자와 알림이 가고, 보고 계신 세션은 알리지 않는다', async () => {
  const res = await fetch(`${r.at()}/shell/events`, { headers: { authorization: `Bearer ${r.token}` } }), heard: any[] = [], reader = res.body!.getReader();
  void (async () => { for (let buf = ''; ;) { const { done, value } = await reader.read(); if (done) return; buf += new TextDecoder().decode(value); for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) heard.push(JSON.parse(buf.slice(6, i))); } })().catch(() => {});
  await wait(() => heard.length > 0, '첫 숫자');
  assert.deepEqual(heard[0], { type: 'badge', count: 1 });
  const [a, b] = await Promise.all([r.claude(), r.claude()]);
  hub.looking.set({}, { terms: [a], front: true });
  await Promise.all([a, b].map((t) => hub.answer({ term: t, sid: row(t)!.sid, ids: [], text: '물어봐' })));
  await wait(() => heard.some((m) => m.type === 'badge' && m.count === 3), '숫자가 는다');
  await wait(() => heard.some((m) => m.type === 'notify'), '알림');
  assert.deepEqual(heard.filter((m) => m.type === 'notify').map((m) => [m.path, m.body]), [[`/s/${b}`, '크롤러를 운영에 배포할까요?']]);
  await reader.cancel();
});

test('카드를 치우시면 그 화면에 그려져 있던 것만 치운다', async () => {
  const t = await r.claude();
  await hub.answer({ term: t, sid: row(t)!.sid, ids: [], text: '물어봐' });
  await wait(() => card(t)?.items.length === 2, '물음 둘');
  const [one, two] = card(t)!.items.map((i) => i.id), drop = (ids: string[]) => r.post('put', { id: card(t)!.id, key: card(t)!.key, why: '이미 처리함', ids, seen: [], stuck: false });
  await drop([one]);
  assert.deepEqual([card(t)!.put, card(t)!.items.map((i) => i.id)], [null, [two]]);
  await drop([two]);
  assert.equal(card(t)!.put, '이미 처리함');
});

test('붙여 넣은 그림은 본인만 읽는 파일로 남고, 그림이 아니면 받지 않는다', async () => {
  const png = Buffer.from('89504e470d0a1a0a00', 'hex');
  const ok = await call('/api/picture', { method: 'POST', headers: { ...key, origin, 'content-type': 'image/png' }, body: png }), { path } = JSON.parse(ok.body) as { path: string };
  assert.ok(path.startsWith(join(r.home, 'state/pictures/')) && path.endsWith('.png'));
  assert.deepEqual([readFileSync(path), statSync(path).mode & 0o777], [png, 0o600]);
  assert.equal(await status('/api/picture', { method: 'POST', headers: { ...key, origin, 'content-type': 'image/svg+xml' }, body: '<svg/>' }), 415);
});

test('없는 폴더·없는 카드·사라진 칸에는 까닭을 말한다', async () => {
  assert.match((await r.post('new', { folder: '~/없는 폴더', run: 'shell' })).body.error, /없는 폴더/);
  assert.match((await r.post('put', { id: 'x', key: 'y', why: '이미 처리함' })).body.error, /바뀐 카드/);
  assert.equal((await r.post('send', { term: 'term_없음', sid: 'x', ids: [], text: '안녕' })).body.how, 'refused');
  const { folders } = JSON.parse((await call('/api/folders', { headers: key })).body) as { folders: string[] };
  assert.deepEqual(folders, ['~/projects/가나', '~/projects/다라']);
});

const proof = (token: string, at: number, n: string) => createHmac('sha256', token).update(`ade:${at}:${n}`).digest('hex');

test('열쇠 없이 물으면 열쇠를 안다는 증명만 하고, 다른 포트에서 되물어 온 답은 받아들이지 않는다', async () => {
  const n = randomBytes(16).toString('hex'), hi = await call(`/hello?n=${n}`);
  assert.deepEqual([hi.status, hi.body], [200, proof(r.token, port, n)]);
  assert.equal(await status(`/hello?n=${n}`, { headers: { host: 'evil.example' } }), 403);
  for (const bad of ['', '?n=', `?n=${n.slice(1)}`, `?n=${'a'.repeat(65)}`, `?n=${n.toUpperCase()}g`, `?n=${n}%0a`]) assert.equal(await status(`/hello${bad}`), 400, bad);
  assert.equal(await status(`/hello?n=${n}`, { method: 'POST' }), 401);
  assert.equal(await probe(r.at(), r.token), 'ours');
  assert.equal(await probe(r.at(), 'cd'.repeat(24)), 'other');
  const relay = createServer(async (q, a) => { a.end((await call(q.url!)).body); });
  await new Promise<void>((ok) => relay.listen(0, '127.0.0.1', ok));
  assert.equal(await probe(`http://127.0.0.1:${(relay.address() as AddressInfo).port}`, r.token), 'other');
  relay.closeAllConnections();
  relay.close();
});

// ── 서버를 따로 띄워 본다. 집과 상태 폴더는 임시이고, open 은 받은 인자만 적는 가짜다 ──
const TOKEN = 'cd'.repeat(24);
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
function alone(at: number, args: string[] = [], env: Record<string, string> = {}, before = (_state: string) => {}) {
  const home = scratch('srv-'), state = join(home, 'state'), bin = join(home, 'bin'), opened = join(home, 'opened');
  for (const d of [state, bin, join(home, '.claude/sessions'), join(home, '.claude/projects')]) mkdirSync(d, { recursive: true, mode: 0o700 });
  writeFileSync(join(state, 'token'), TOKEN, { mode: 0o600 });
  writeFileSync(join(bin, 'open'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${opened}'\n`);
  chmodSync(join(bin, 'open'), 0o755);
  before(state);
  const p = spawn(process.execPath, [new URL('../src/server.ts', import.meta.url).pathname, ...args], { env: { HOME: home, PATH: bin, GYEOLJAE_STATE: state, PORT: String(at), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { said += d; });
  const gone = new Promise<number | null>((ok) => p.on('exit', (code) => ok(code)));
  return { p, home, gone, said: () => said, opened: () => (existsSync(opened) ? readFileSync(opened, 'utf8').trim() : ''), alive: () => p.exitCode === null && p.signalCode === null, stop: async () => { if (p.exitCode === null && p.signalCode === null) p.kill(); await gone; } };
}
const free = () => new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address() as AddressInfo; s.close(() => ok(p)); }); });

test('열쇠 없는 연결도, 붙잡지 못한 오류도 서버를 끄지 못한다. 두 번째로 켜면 떠 있는 서버의 한 번짜리 주소를 연다', async () => {
  const hook = join(scratch('hook-'), 'throw.mjs');
  writeFileSync(hook, `process.on('SIGUSR2', () => { throw new Error('시험으로 던진 오류'); });`);
  const at = await free(), a = alone(at, [], { NODE_OPTIONS: `--import=${hook}` });
  try {
    await wait(() => a.said().includes('ADE: http'), '서버가 뜸');
    const dial = (auth: string, cut = false) => new Promise<string>((ok) => {
      const s = createConnection(at, '127.0.0.1');
      let got = '';
      s.on('data', (d) => { got += d; }).on('error', () => {}).on('close', () => ok(got));
      s.write(Buffer.from(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${at}\r\nOrigin: http://127.0.0.1:${at}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nAuthorization: Bearer ${auth}\r\n\r\n`, 'latin1'), () => cut && s.resetAndDestroy());
      s.on('end', () => s.end());
    });
    // 길이만 맞춘 비ASCII, 짧은 것, 긴 것
    for (const auth of [`${'a'.repeat(47)}\xe9`, 'a', 'a'.repeat(500)]) assert.match(await dial(auth), /^HTTP\/1\.1 403/, auth.slice(0, 5));
    // 거절하는 답을 쓰기 전에 끊어 버린다
    for (let i = 0; i < 20; i++) await dial('a', true);
    await sleep(200);
    assert.ok(a.alive(), a.said());
    assert.doesNotMatch(a.said(), /Error/, '여기까지는 오류로 남을 일도 아니다');
    a.p.kill('SIGUSR2');
    await wait(() => a.said().includes('시험으로 던진 오류') || !a.alive(), '적힘');
    assert.equal(await probe(`http://127.0.0.1:${at}`, TOKEN), 'ours', '오류를 적고 계속 돈다');

    const b = alone(at, ['--open']);
    await b.gone;
    await sleep(100);
    assert.match(b.opened(), new RegExp(`^http://127\\.0\\.0\\.1:${at}/\\?k=[0-9a-f]{48}$`), b.said());
    const u = new URL(b.opened()), got = await fetch(`${u.origin}/enter`, { method: 'POST', headers: { origin: u.origin, 'content-type': 'application/json' }, body: JSON.stringify({ k: u.searchParams.get('k') }) });
    assert.deepEqual(await got.json(), { key: TOKEN });
  } finally { await a.stop(); }
});

test('앱을 끄시면 서버는 남아도 판정을 부르지 않는다. 다시 켜시면 그때의 보고를 읽는다', async () => {
  const bin = scratch('judge-'), calls = join(bin, 'calls'), n = () => (existsSync(calls) ? readFileSync(calls, 'utf8').length : 0), sid = 'seen-1';
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\ncat > /dev/null\nprintf x >> '${calls}'\necho '${JSON.stringify({ structured_output: { title: '시험', items: [], plans: [], done: '', running: '' } })}'\n`, { mode: 0o755 });
  const at = await free(), a = alone(at, [], { PATH: `${bin}:/usr/bin:/bin` }), claude = spawn('/bin/sleep', ['60'], { stdio: 'ignore' }), said: string[] = [];
  const line = (o: object) => `${JSON.stringify({ timestamp: new Date().toISOString(), ...o })}\n`, log = join(a.home, '.claude/projects/x', `${sid}.jsonl`);
  const report = (text: string) => { said.push(line({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text }] } })); writeFileSync(log, said.join('')); };
  /** 맥 앱이 거는 줄 */
  const open = async () => { const off = new AbortController(); await fetch(`http://127.0.0.1:${at}/shell/events`, { headers: { authorization: `Bearer ${TOKEN}` }, signal: off.signal }); return () => off.abort(); };
  try {
    await wait(() => a.said().includes('ADE: http'), '서버가 뜸');
    mkdirSync(join(a.home, '.claude/projects/x'), { recursive: true });
    said.push(line({ type: 'user', promptSource: 'typed', origin: { kind: 'human' }, message: { content: '해줘' } }));
    report('첫 보고입니다.');
    writeFileSync(join(a.home, '.claude/sessions', `${claude.pid}.json`), JSON.stringify({ pid: claude.pid, sessionId: sid, cwd: a.home, name: '세션', status: 'idle', statusUpdatedAt: 1, entrypoint: 'cli', procStart: '1' }));
    const quit = await open();
    await wait(() => n() === 1, '첫 보고를 읽음');
    quit();
    await sleep(300);
    report('앱을 끈 뒤의 보고입니다.');
    await sleep(4500);
    assert.equal(n(), 1);
    const bye = await open();
    await wait(() => n() === 2, '다시 켠 뒤에 읽음');
    bye();
  } finally { claude.kill(); await a.stop(); }
});

test('포트를 잡지 못하면 돌지 않고 끝난다', async () => {
  for (const bad of [1, 99999]) {
    const a = alone(bad);
    await Promise.race([a.gone, sleep(10_000)]);
    const up = a.alive();
    await a.stop();
    assert.ok(!up, `${bad}번: ${a.said()}`);
    assert.match(a.said(), /EACCES|ERR_SOCKET_BAD_PORT/);
  }
});

test('포트만 잡고 나머지를 켜지 못한 서버는 남지 않는다. 남으면 앱은 붙는데 자동 처리도 세션들의 명령도 돌지 않는다', async () => {
  const other = createSocket();
  try {
    for (const [why, before] of [[/EISDIR/, (s: string) => mkdirSync(join(s, 'conn.json.tmp'))], [/이미 대역 명령을 받고/, (s: string) => void other.listen(join(s, 'cli.sock'))]] as const) {
      const a = alone(await free(), [], {}, before), code = await Promise.race([a.gone, sleep(15_000)]);
      await a.stop();
      assert.equal(code, 1, a.said());
      assert.match(a.said(), why);
      assert.match(a.said(), /켜지 못해 끝냅니다/, '앱은 한글이 있는 줄을 까닭으로 옮긴다');
    }
  } finally { other.close(); }
});

test('포트를 차지한 프로그램에는 열쇠를 보내지 않고, 돌려받은 주소를 그대로 열지 않는다', async () => {
  const twinAt = port;
  let seen: string[] = [], hello = async (_n: string) => '', back = '';
  const other = createServer(async (q: IncomingMessage, a: ServerResponse) => {
    seen.push(String(q.headers.authorization ?? q.headers.cookie ?? ''));
    if (q.url!.startsWith('/hello')) return a.end(await hello(q.url!.split('n=')[1]));
    if (q.url === '/api/ticket') return a.end(JSON.stringify({ url: back }));
    if (!q.headers.authorization) { a.statusCode = 401; return a.end(); }
    a.writeHead(200, { 'content-type': 'text/event-stream' });
    a.write('\n\n');
  });
  await new Promise<void>((ok) => other.listen(0, '127.0.0.1', ok));
  const at = (other.address() as AddressInfo).port;
  const run = async () => { seen = []; const a = alone(at, ['--open']), code = await a.gone; await sleep(100); return { code, opened: a.opened(), said: a.said(), keys: seen.filter((s) => s.includes(TOKEN)).length }; };
  try {
    back = '/Users/Shared/planted.app';
    for (const f of [async () => '', async (n: string) => n, async (n: string) => (await call(`/hello?n=${n}`)).body, async (n: string) => proof(TOKEN, twinAt, n)]) {
      hello = f;
      const got = await run();
      assert.deepEqual([got.code, got.opened, got.keys], [1, '', 0]);
      assert.match(got.said, /다른 프로그램이 쓰고 있습니다/);
    }
    // 열쇠를 아는 쪽이 준 것이라도 표만 받는다
    hello = async (n) => proof(TOKEN, at, n);
    for (back of ['/Users/Shared/planted.app', 'http://evil.example/', `http://evil.example/?k=${'a'.repeat(47)}`, `-a Calculator ?k=${'A'.repeat(48)}`]) assert.deepEqual((await run()).opened, '', back);
    back = `http://evil.example/?k=${'a'.repeat(48)}`;
    assert.equal((await run()).opened, `http://127.0.0.1:${at}/?k=${'a'.repeat(48)}`);
  } finally { other.closeAllConnections(); other.close(); }
});

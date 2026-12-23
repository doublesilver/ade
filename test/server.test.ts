import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { WebSocket } from 'ws';
import { rig } from './rig.ts';

const r = await rig(), { hub, wait, row, card } = r;
const { server, url } = await r.serve();
hub.start();
after(() => r.close());
const port = Number(new URL(r.at()).port), cookie = `gyeoljae=${r.token}`, origin = r.at();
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
const json = { cookie, origin, 'content-type': 'application/json' };

test('열쇠 주소는 한 번만 통하고, 열쇠 없이는 아무것도 읽거나 시킬 수 없다', async () => {
  assert.equal((server.address() as { address: string }).address, '127.0.0.1', '이 맥에서만 열린다');
  for (const p of ['/', '/app.js', '/s/term_1', '/api/folders', '/shell/events']) assert.equal(await status(p), 401, p);
  assert.equal(await status('/api/ticket', { method: 'POST', headers: { ...json, cookie: '' }, body: '{}' }), 401);
  const key = new URL(url()).search, first = await call(`/${key}`), set = String(first.headers['set-cookie']);
  assert.equal(first.status, 303);
  assert.match(set, /HttpOnly; SameSite=Strict/);
  assert.equal(await status(`/${key}`), 403);
  assert.equal(await status('/', { headers: { cookie: set.split(';')[0] } }), 200);
  assert.equal(await status('/', { headers: { authorization: `Bearer ${r.token}` } }), 200, '맥 앱이 들어오는 길');
  assert.equal(await status('/', { headers: { authorization: 'Bearer 아님' } }).catch(() => 401), 401);
  const again = new URL((JSON.parse((await call('/api/ticket', { method: 'POST', headers: json, body: '{}' })).body) as { url: string }).url);
  assert.equal(await status(`/${again.search}`), 303, '켜져 있을 때 다시 열 수 있다');
});

test('다른 사이트가 이름을 돌리거나 대신 누르지 못한다', async () => {
  assert.equal(await status('/', { headers: { cookie, host: 'evil.example' } }), 403);
  const post = (h: Record<string, string>, path = '/api/new') => status(path, { method: 'POST', headers: { ...json, ...h }, body: JSON.stringify({ folder: '~', run: 'shell' }) });
  for (const h of [{ origin: '' }, { origin: 'http://evil.example' }, { origin: `http://127.0.0.1:${port + 1}` }]) assert.equal(await post(h), 403, h.origin);
  assert.equal(await post({ 'content-type': 'text/plain' }), 415);
  assert.equal(hub.view.rows.length, 0, '아무 터미널도 열리지 않았다');
  for (const p of ['/api/toString', '/api/__proto__', '/api/', '/new']) assert.equal(await post({}, p), 404, p);
  assert.equal(await status('/api/new', { method: 'PUT', headers: json }), 405);
  assert.equal(await status('/api/name', { method: 'POST', headers: json, body: 'x'.repeat(1024 * 1024 + 1) }), 413);
  for (const p of ['/../src/server.ts', '/%2e%2e/src/server.ts', '/s/../../package.json']) assert.ok([404, 200].includes(await status(p, { headers: { cookie } })) && !(await call(p, { headers: { cookie } })).body.includes('"dependencies"'), p);
  const csp = String((await call('/', { headers: { cookie } })).headers['content-security-policy']);
  assert.match(csp, /default-src 'none'; script-src 'self';/);
  const dial = (headers: Record<string, string>) => new Promise<string>((ok) => { const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers }); w.on('open', () => { ok('열림'); w.close(); }).on('error', (e) => ok(e.message)); });
  assert.match(await dial({ origin }), /403/, '열쇠 없는 연결 줄');
  assert.match(await dial({ cookie, origin: 'http://evil.example' }), /403/, '다른 사이트의 연결 줄');
  assert.match(await dial({ cookie }), /403/, '출처 없는 연결 줄');
  assert.equal(await dial({ cookie, origin }), '열림');
});

test('연결 줄: 화면을 그대로 이어 받고, 친 글이 닿고, 바뀐 카드만 온다', async () => {
  const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie, origin } }), got: any[] = [];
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

test('붙여 넣은 그림은 본인만 읽는 파일로 남고, 그림이 아니면 받지 않는다', async () => {
  const png = Buffer.from('89504e470d0a1a0a00', 'hex');
  const ok = await call('/api/picture', { method: 'POST', headers: { cookie, origin, 'content-type': 'image/png' }, body: png }), { path } = JSON.parse(ok.body) as { path: string };
  assert.ok(path.startsWith(join(r.home, 'state/pictures/')) && path.endsWith('.png'));
  assert.deepEqual([readFileSync(path), statSync(path).mode & 0o777], [png, 0o600]);
  assert.equal(await status('/api/picture', { method: 'POST', headers: { cookie, origin, 'content-type': 'image/svg+xml' }, body: '<svg/>' }), 415);
});

test('없는 폴더·없는 카드·사라진 칸에는 까닭을 말한다', async () => {
  assert.match((await r.post('new', { folder: '~/없는 폴더', run: 'shell' })).body.error, /없는 폴더/);
  assert.match((await r.post('put', { id: 'x', key: 'y', why: '이미 처리함' })).body.error, /바뀐 카드/);
  assert.equal((await r.post('send', { term: 'term_없음', sid: 'x', ids: [], text: '안녕' })).body.how, 'refused');
  const { folders } = JSON.parse((await call('/api/folders', { headers: { cookie } })).body) as { folders: string[] };
  assert.deepEqual(folders, ['~/projects/가나', '~/projects/다라']);
});

import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { WebSocket } from 'ws';
import { checked, net as wire, push, seal, ticket as sign, vapid } from '../src/push.ts';
import { HOST, LOGIN, net, OTHER, ours, PHONE, real, STORE, via } from './fake-tail.ts';
import { rig } from './rig.ts';

const r = await rig(), { hub, wait, row, card } = r, { Phone, pace } = await import('../src/phone.ts'), { screenText, talk, unfold } = await import('../src/talk.ts');
const { phone, seen } = await r.serve(), port = Number(new URL(r.at()).port) + 1, origin = `https://${HOST}`;
hub.start();
after(() => r.close());
type Heads = Record<string, string | undefined>;
type Res = { status: number; headers: Record<string, string | string[] | undefined>; body: any; text: string };
const only = (h: Heads) => Object.fromEntries(Object.entries({ ...via(PHONE[0]), ...h }).filter(([, v]) => v !== undefined)) as Record<string, string>;
/** 폰 문에 바로 말한다. 머리글을 마음대로 꾸민다 */
const call = (path: string, o: { method?: string; headers?: Heads; body?: string | Buffer } = {}) => new Promise<Res>((ok, no) => {
  const q = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: only(o.headers ?? {}) }, (x) => { let s = ''; x.on('data', (c) => (s += c)).on('end', () => ok({ status: x.statusCode!, headers: x.headers, text: s, body: (() => { try { return JSON.parse(s); } catch { return null; } })() })); });
  q.on('error', no);
  q.end(o.body);
});
const say = (path: string, body: object, headers: Heads = {}) => call(path, { method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const auth = (key: string) => ({ authorization: `Bearer ${key}` });
const ticket = () => new URLSearchParams(new URL(phone.ticket().url).hash.slice(1)).get('k')!;
const pair = async (ip = PHONE[0]): Promise<string> => {
  const a = await say('/pair', { k: ticket() }, { 'x-forwarded-for': ip });
  assert.equal(a.status, 200, a.text);
  phone.answer(phone.view.asking!.id, true);
  return (await say('/pair/wait', { wait: a.body.wait }, { 'x-forwarded-for': ip })).body.key;
};
/** 붙으면 그 줄, 막히면 상태 번호 */
const dial = (key: string, headers: Heads = {}) => new Promise<WebSocket | number>((ok) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, key ? ['ade', key] : [], { headers: only({ origin, ...headers }) });
  ws.on('open', () => ok(ws)).on('unexpected-response', (_, x) => ok(x.statusCode!)).on('error', () => ok(0));
});
const knocks = () => new Promise<boolean>((ok) => { const s = createConnection(port, '127.0.0.1', () => { s.destroy(); ok(true); }).on('error', () => ok(false)); });
const saved = () => JSON.parse(readFileSync(join(r.home, 'state/phone.json'), 'utf8'));
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

test('꺼진 채로 시작하고, 꺼져 있으면 문이 없다', async () => {
  assert.deepEqual([phone.view.on, phone.view.devices.length, await knocks()], [false, 0, false]);
  assert.throws(() => phone.ticket(), /먼저 켜/);
  assert.deepEqual(net.ran, [], '켜시기 전에는 Tailscale 에 아무것도 묻지 않는다');
  await assert.rejects(real(['serve', '--help']), /시험 중인 서버/, '시험이 진짜 설정을 바꾸지 못한다');
});

test('폰 문이 켜져 있거나 브라우저가 붙어 있으면 카드를 볼 화면이 있는 것이다', async () => {
  assert.equal(seen(), false);
  await phone.on();
  assert.equal(seen(), true);
  await phone.off();
  assert.equal(seen(), false);
  const w = new WebSocket(`${r.at().replace('http', 'ws')}/ws`, { headers: { authorization: `Bearer ${r.token}`, origin: r.at() } });
  await Promise.all([wait(seen, '브라우저가 붙음'), new Promise((ok) => w.on('open', ok))]);
  w.close();
  await wait(() => !seen(), '브라우저를 닫음');
});

test('443 을 다른 것이 쓰고 있으면 덮지 않는다', async () => {
  const shared = ours(port);
  (shared.Web[`${HOST}:443`].Handlers as Record<string, object>)['/blog'] = { Path: '/srv' };
  for (const [what, serve] of Object.entries({
    '다른 포트로 넘김': ours(3000), '우리 것에 다른 길이 섞임': shared, '날것 TCP': { TCP: { 443: { TCPForward: '127.0.0.1:22' } } }, '터미널에서 잠깐 띄움': { Foreground: { a: ours(port) } },
    '인터넷에 열려 있음': { ...ours(port), AllowFunnel: { [`${HOST}:443`]: true } }, '다른 이름': { TCP: { 443: { HTTPS: true } }, Web: { 'x.ts.net:443': { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } } },
  })) {
    [net.serve, net.ran] = [serve, []];
    await assert.rejects(phone.on(), /443/, what);
    assert.deepEqual([net.ran.some((c) => /--bg|off/.test(c)), net.serve, await knocks()], [false, serve, false], what);
  }
  // 다른 포트에 걸린 것은 상관없다
  net.serve = { TCP: { 8443: { HTTPS: true } }, Web: { [`${HOST}:8443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } } };
  await phone.on();
  assert.equal(await knocks(), true);
  await phone.off();
  net.serve = {};
});

test('켜지 못하면 문도 열리지 않고 까닭을 말한다', async () => {
  for (const [set, why] of [[() => { net.up = false; }, /꺼져/], [() => { net.cert = false; }, /인증서/], [() => { net.dead = 'serve --bg'; }, /답하지/]] as const) {
    set();
    await assert.rejects(phone.on(), why);
    assert.deepEqual([await knocks(), phone.view.on], [false, false]);
    Object.assign(net, { up: true, cert: true, dead: '' });
  }
});

test('켜면 이 맥 안에서만 듣고, 끄면 바로 닫힌다', async () => {
  net.ran = [];
  const v = await phone.on();
  assert.deepEqual([v.on, v.url], [true, `${origin}/`]);
  assert.ok(net.ran.includes(`serve --bg --https=443 http://127.0.0.1:${port}`) && !net.ran.some((c) => c.includes('funnel')));
  assert.equal(statSync(join(r.home, 'state/phone.json')).mode & 0o777, 0o600);
  const ws = await dial(await pair()) as WebSocket, shut = new Promise((ok) => ws.on('close', ok));
  // Tailscale 쪽을 지우지 못해도 문은 닫힌다
  net.dead = 'serve --https=443 off';
  await assert.rejects(phone.off(), /지우지 못했습니다/);
  await shut;
  assert.deepEqual([await knocks(), saved().on], [false, false]);
  net.dead = '';
  await phone.off();
  assert.deepEqual(net.serve, {});
  await phone.on();
});

test('Tailscale 을 거치지 않았거나 은석님 계정이 아닌 요청은 껍데기 화면조차 받지 못한다', async () => {
  const key = await pair(), bad: Record<string, Heads> = {
    '이름을 돌린 사이트': { host: 'evil.example' }, '맥 안에서 바로': { host: `127.0.0.1:${port}` }, '포트를 붙인 이름': { host: `${HOST}:443` },
    '다른 계정': { 'tailscale-user-login': 'someone@example.com' }, '계정 없는 기계': { 'tailscale-user-login': undefined }, '인터넷에서': { 'tailscale-funnel-request': '?1' },
    '주소 없음': { 'x-forwarded-for': undefined }, '주소를 여럿 적음': { 'x-forwarded-for': `${PHONE[0]}, 1.2.3.4` }, 'tailnet 밖': { 'x-forwarded-for': '192.168.0.10' }, 'HTTP': { 'x-forwarded-proto': 'http' },
  };
  for (const [what, headers] of Object.entries(bad)) {
    for (const p of ['/', '/api/me', '/phone.js']) assert.equal((await call(p, { headers: { ...auth(key), ...headers } })).status, 403, `${what} ${p}`);
    assert.equal(await dial(key, headers), 403, `${what} ws`);
  }
  const page = await call('/');
  assert.equal(page.status, 200);
  assert.match(String(page.headers['content-security-policy']), /default-src 'none'; script-src 'self'; style-src 'self';/);
  assert.equal(page.headers['cache-control'], 'no-store');
});

test('열쇠 없이는 껍데기 말고 아무것도 못 보고 못 시킨다. 맥의 주 열쇠도 여기서는 통하지 않는다', async () => {
  const key = await pair();
  for (const p of ['/', '/s/term_1', '/phone.js', '/phone.css', '/sw.js', '/phone.webmanifest', '/icon-192.png', '/icon-full.png', '/badge.png']) assert.equal((await call(p)).status, 200, p);
  for (const k of ['', r.token, 'ab'.repeat(32), key.slice(0, 63), key.slice(0, 16) + 'a'.repeat(48), key.replace(/^./, 'A')]) {
    for (const p of ['/api/me', '/api/folders', '/api/talk?term=x', '/api/screen?term=x', '/app.js', '/nope']) assert.equal((await call(p, { headers: k ? auth(k) : {} })).status, 401, p);
    for (const p of ['new', 'close', 'send', 'pick', 'push', 'phone', 'phone-drop']) assert.equal((await say(`/api/${p}`, {}, k ? auth(k) : {})).status, 401, p);
    assert.equal(await dial(k), 403);
  }
  for (const h of [{ cookie: `device=${key}` }, { authorization: `Basic ${key}` }] as Heads[]) assert.equal((await call('/api/me', { headers: h })).status, 401);
  assert.equal((await call('/api/me', { headers: auth(key) })).status, 200);
  assert.ok(!readFileSync(join(r.home, 'state/phone.json'), 'utf8').includes(key.slice(16)), '열쇠 원문은 어디에도 적지 않는다');
  // 거꾸로 폰의 열쇠로 맥의 문은 못 연다
  assert.equal((await fetch(`${r.at()}/api/folders`, { headers: auth(key) })).status, 401);
});

test('다른 사이트가 대신 누르거나 다른 기기가 훔친 열쇠로 붙지 못한다', async () => {
  const key = await pair();
  for (const o of [undefined, '', 'null', 'https://evil.example', `http://${HOST}`, `${origin}:8443`]) {
    assert.equal((await say('/api/new', { folder: '~' }, { ...auth(key), origin: o })).status, 403, String(o));
    assert.equal((await say('/pair', { k: 'x' }, { origin: o })).status, 403);
    assert.equal(await dial(key, { origin: o }), 403, `ws ${o}`);
  }
  assert.equal((await say('/api/new', { folder: '~' }, { ...auth(key), 'content-type': 'text/plain' })).status, 415);
  // 같은 계정의 매장 기계가 열쇠를 베껴 가도 주소가 달라 쓸 수 없다
  for (const ip of [...OTHER, ...STORE]) { assert.equal((await call('/api/me', { headers: { ...auth(key), 'x-forwarded-for': ip } })).status, 401, ip); assert.equal(await dial(key, { 'x-forwarded-for': ip }), 403, ip); }
  assert.equal((await call('/api/me', { headers: { ...auth(key), 'x-forwarded-for': PHONE[1] } })).status, 200, '같은 폰의 IPv6 주소');
  assert.equal(hub.view.rows.length, 0, '아무 세션도 열리지 않았다');
});

test('짝짓기: 표는 한 번, 맥에서 누르셔야 열쇠가 나가고, 가로챌 수 없다', async () => {
  const n = phone.view.devices.length, k = ticket(), a = await say('/pair', { k });
  assert.match(a.body.code, /^\d{4}$/);
  assert.deepEqual([phone.view.asking!.code, phone.view.asking!.name, phone.view.asking!.os], [a.body.code, 'galaxy', 'android']);
  assert.equal((await say('/pair', { k })).status, 403, '한 번 쓴 표');
  assert.deepEqual((await say('/pair/wait', { wait: a.body.wait })).body, { state: 'wait' }, '누르시기 전');
  assert.equal(phone.view.devices.length, n);
  for (const [b, ip] of [[{ wait: 'x' }, PHONE[0]], [{}, PHONE[0]], [{ wait: a.body.wait }, STORE[0]]] as const) assert.equal((await say('/pair/wait', b, { 'x-forwarded-for': ip })).status, 403);
  assert.throws(() => phone.answer('x', true), /지나간/);
  phone.answer(phone.view.asking!.id, true);
  assert.equal((await say('/pair/wait', { wait: a.body.wait }, { 'x-forwarded-for': STORE[0] })).status, 403, '허락하신 뒤에도 그 기기만');
  const one = (await say('/pair/wait', { wait: a.body.wait })).body.key, two = (await say('/pair/wait', { wait: a.body.wait })).body.key;
  assert.match(one, /^[0-9a-f]{64}$/);
  assert.equal((await call('/api/me', { headers: auth(one) })).status, 401, '답이 끊겨 다시 받으면 앞 열쇠는 죽는다');
  assert.equal((await call('/api/me', { headers: auth(two) })).status, 200);
  assert.equal((await say('/pair/wait', { wait: a.body.wait })).status, 403, '써 본 뒤에는 더 내주지 않는다');
  assert.equal(phone.view.devices.length, n + 1);

  // 거절
  const b = await say('/pair', { k: ticket() });
  phone.answer(phone.view.asking!.id, false);
  assert.equal((await say('/pair/wait', { wait: b.body.wait })).status, 403);
  // 창을 닫으면 떠 있던 표도 죽는다
  const c = ticket();
  phone.forget();
  assert.equal((await say('/pair', { k: c }, { 'x-forwarded-for': OTHER[0] })).status, 403);
  // 시간이 지난 표
  pace.ticket = -1;
  const d = ticket();
  pace.ticket = 300_000;
  assert.equal((await say('/pair', { k: d }, { 'x-forwarded-for': OTHER[0] })).status, 403);
  phone.forget();
  assert.equal((await say('/pair', { k: '' }, { 'x-forwarded-for': OTHER[1] })).status, 403, '표가 없을 때의 빈 표');
  // Tailscale 이 모르는 주소
  assert.equal((await say('/pair', { k: ticket() }, { 'x-forwarded-for': '100.64.0.99' })).status, 503);
  assert.equal(phone.view.asking, null);
});

test('열쇠를 보이지 않은 쪽에는 맥이 낸 오류를 옮기지 않고, 읽을 수 없는 주소는 거절한다', async () => {
  for (const path of ['//', '//evil.example/api/me', '/\\evil.example/']) assert.deepEqual([(await call(path)).status, (await call(path)).body], [400, { error: '읽을 수 없는 주소' }], path);
  const a = await say('/pair', { k: ticket() }), block = join(r.home, 'state/phone.json.tmp');
  phone.answer(phone.view.asking!.id, true);
  const n = phone.view.devices.length;
  mkdirSync(block);
  const { status, body } = await say('/pair/wait', { wait: a.body.wait });
  rmdirSync(block);
  assert.deepEqual([status, body], [500, { error: '맥이 디스크에 적지 못해 연결하지 못했습니다. 맥의 「폰」 창에 까닭이 적혀 있습니다' }]);
  assert.match(phone.view.why, /^디스크에 적지 못해 「galaxy」을 연결하지 못했습니다 \(.+\)$/);
  assert.equal(phone.view.devices.length, n, '열쇠를 받지 못한 폰이 연결된 것으로 보이지 않는다');
  assert.match((await say('/pair/wait', { wait: a.body.wait })).body.key, /^[0-9a-f]{64}$/, '적을 수 있게 되면 이어서 된다');
  assert.deepEqual([phone.view.devices.length, phone.view.why], [n + 1, '']);
});

test('QR 을 띄우기 전에 Tailscale 이 켜져 있고 이름과 설정이 그대로인지 본다', async () => {
  const ask = async () => { const { status, body } = await r.post('phone-ticket', {}); return status === 200 ? String(body.url) : String(body.error); };
  assert.match(await ask(), /#k=/);
  for (const [set, why] of [[{ up: false }, /꺼져/], [{ serve: ours(3000) }, /다른 것이 걸려/], [{ serve: {} }, /사라졌거나 .*껐다 켜 주세요/]] as const) {
    const was = { up: net.up, host: net.host, serve: net.serve };
    Object.assign(net, set);
    assert.match(await ask(), why);
    Object.assign(net, was);
  }
  // 이름이 바뀌었으면 껐다 켜는 것으로는 풀리지 않는다. 처음부터 풀리는 길을 말한다
  net.host = 'newmac.tail0000.ts.net';
  assert.match(await ask(), /이름이 바뀌었는데 .*serve reset 으로 지우고, 스위치를 껐다 켜 주세요/);
  await assert.rejects(phone.off(), /지우지 못했습니다/);
  await assert.rejects(phone.on(), /serve reset 으로 지우고, 스위치를 다시 켜 주세요/);
  net.serve = {};
  assert.equal((await phone.on()).url, 'https://newmac.tail0000.ts.net/');
  await phone.off();
  net.host = HOST;
  await phone.on();
});

test('표를 자꾸 틀리면 그 기계만 막는다. 남이 틀려도 떠 있는 QR 은 살아 있다', async () => {
  const k = ticket(), at = (ip: string) => ({ 'x-forwarded-for': ip }), told: string[] = [], on = hub.on;
  hub.on = (e) => { if (e.ev === 'notify') told.push(e.title); on(e); };
  // 한 기계가 IPv4 와 IPv6 를 번갈아 써도 한 기계다. 막음이 풀리면 처음부터 다시 세고, 또 막히면 또 알린다
  const { block } = pace, miss = async (i: number) => assert.equal((await say('/pair', { k: `x${i}` }, at(STORE[i % 2]))).status, 403);
  for (let i = 0; i < 4; i++) await miss(i);
  pace.block = -1;
  await miss(4);
  pace.block = block;
  for (let i = 0; i < 5; i++) await miss(i);
  for (const ip of STORE) assert.equal((await say('/pair', { k }, at(ip))).status, 429, '막힌 기계는 맞는 표를 넣어도 안 된다');
  assert.deepEqual(told, Array(2).fill('폰 연결을 여러 번 틀린 기기를 막았습니다: store'), '막히는 순간마다 한 번만 알린다');
  // 한꺼번에 들이밀어도 다섯 번까지만 받는다. 누구인지는 Tailscale 에 묻는데, 물을 때마다 프로그램이 하나씩 뜬다
  net.ran = [];
  const all = (await Promise.all(Array.from({ length: 40 }, (_, i) => say('/pair', { k: `y${i}` }, at('100.64.3.3'))))).map((x) => x.status);
  assert.deepEqual([all.filter((x) => x === 403).length, all.filter((x) => x === 429).length, net.ran.length], [5, 35, 5]);
  hub.on = on;
  // Tailscale 이 모르는 주소는 주소로 센다
  for (let i = 0; i < 5; i++) await say('/pair', { k: 'x' }, at('100.64.1.1'));
  assert.equal((await say('/pair', { k }, at('100.64.1.1'))).status, 429);
  for (let i = 0; i < 25; i++) await say('/pair', { k: 'x' }, at(`100.64.2.${i}`));
  assert.equal((await say('/pair', { k })).status, 200, '진짜 폰의 진짜 표');
  phone.answer(phone.view.asking!.id, false);
});

test('끊으면 열쇠가 죽고 열린 연결도 바로 끊긴다. 다른 폰은 그대로다', async () => {
  const one = await pair(), two = await pair(OTHER[0]), a = await dial(one) as WebSocket, b = await dial(two, { 'x-forwarded-for': OTHER[0] }) as WebSocket;
  await wait(() => phone.view.devices.filter((d) => d.here).length === 2, '둘 다 붙음');
  const shut = new Promise((ok) => a.on('close', ok));
  phone.drop(one.slice(0, 16));
  await shut;
  assert.equal((await call('/api/me', { headers: auth(one) })).status, 401);
  assert.equal(await dial(one), 403);
  assert.equal(b.readyState, WebSocket.OPEN);
  assert.ok(!JSON.stringify(saved()).includes(one.slice(0, 16)), '디스크에서도 지워진다');
  b.close();
});

test('서버를 다시 켜면 켜 두신 문만, 설정이 그대로일 때만 다시 연다', async () => {
  const key = await pair(), again = async () => { const p = new Phone(hub, port, () => [], () => {}); p.start(); await wait(() => p.view.on || p.view.why, '다시 켬'); return p; };
  phone.close();
  net.ran = [];
  const p = await again();
  assert.deepEqual([p.view.on, (await call('/api/me', { headers: auth(key) })).status, net.ran.some((c) => /--bg|off/.test(c))], [true, 200, false]);
  p.close();
  for (const [serve, why] of [[{}, /사라져/], [ours(3000), /다른 것/]] as const) {
    net.serve = serve;
    const q = await again();
    assert.match(q.view.why, why);
    assert.deepEqual([q.view.on, await knocks(), net.serve], [false, false, serve]);
    q.close();
  }
  net.serve = ours(port);
  // 맥의 이름을 바꾸셨다. 옛 이름으로 건 것이 남아 있어 「다른 것이 걸려 있다」고만 하면 무엇인지 모르신다
  net.host = 'newmac.tail0000.ts.net';
  const n = await again();
  assert.match(n.view.why, new RegExp(`옛 이름\\(${HOST.replaceAll('.', '\\.')}\\)으로 건 설정이 남아 있어`));
  n.close();
  net.host = HOST;
  // 깨진 파일이면 연결된 기기가 없는 것으로 시작한다
  const was = readFileSync(join(r.home, 'state/phone.json'));
  writeFileSync(join(r.home, 'state/phone.json'), '{"on":tru');
  const q = new Phone(hub, port, () => [], () => {});
  assert.deepEqual([q.view.on, q.view.devices.length], [false, 0]);
  q.close();
  writeFileSync(join(r.home, 'state/phone.json'), was);
  await phone.on();
});

test('폰에서 되는 일과 안 되는 일', async () => {
  const key = auth(await pair()), act = (what: string, b: object) => say(`/api/${what}`, b, key), folder = join(r.home, 'projects/가나');
  // 맥에서만 되는 것은 이름조차 없다
  for (const p of ['phone', 'phone-ticket', 'phone-answer', 'phone-drop', 'ticket', 'orca', 'bring', 'botNew', 'botBring', 'resize', 'order', 'toString', '__proto__', '']) assert.equal((await act(p, { on: false, id: 'x' })).status, 404, p);
  for (const p of ['/api/phone', '/api/theirs', '/api/orcabots', '/shell/events', '/token', '/app.js', '/index.html']) assert.equal((await call(p, { headers: key })).status, 404, p);
  assert.equal((await call('/api/me', { method: 'PUT', headers: { ...key, origin } })).status, 405);
  assert.ok((await call('/api/folders', { headers: key })).body.folders);

  // 셸을 열라고 꾸며도 Claude 만 뜬다
  const t = (await act('new', { folder, run: 'shell', auto: { name: 'x', line: 'echo 뚫림' }, sid: 'x', near: 'x' })).body.term as string;
  await wait(() => row(t)?.state === 'idle', '폰에서 띄운 Claude');
  const send = (text: string, term = t, extra: object = {}) => act('send', { n: randomBytes(8).toString('hex'), term, sid: row(term)?.sid ?? '', ids: [], text, ...extra });
  for (const x of ['!ls', '  !ls', '\n!ls', '\u200b!ls', '\u2060 \ufeff!ls', '\uff01ls', '\x1b!ls', '\x7f!ls']) { const a = (await send(x)).body; assert.deepEqual([a.how, /셸/.test(a.why)], ['refused', true], JSON.stringify(x)); }
  assert.equal((await send('안녕', t, { n: '' })).body.how, 'refused', '번호가 없으면 두 번 나가는 것을 막지 못한다');

  const s0 = await hub.open({ folder, claude: true });
  await wait(() => row(s0)?.state === 'idle', '다른 칸');

  // 같은 번호는 몇 번을 보내도 한 번이다
  const same = { n: 'phone-same-1' }, all = await Promise.all([send('첫 말씀입니다', t, same), send('첫 말씀입니다', t, same)]), late = await send('첫 말씀입니다', t, same);
  assert.deepEqual([...all, late].map((x) => x.body.how), ['sent', 'sent', 'sent']);
  await wait(() => card(t)?.lane === '끝남', '한 번 답함');
  const log = readFileSync(join(r.home, '.claude/projects/x', `${row(t)!.sid}.jsonl`), 'utf8');
  assert.equal(log.split('첫 말씀입니다').length - 1, 2, '말씀 한 번과 그 답 한 번');

  // 선택지 창: 번호가 없거나, 보시던 창이 아니거나, 고르신 것이 모자라거나, 꼴이 이상하면 글쇠를 하나도 누르지 않는다
  const opts = ['왼쪽', '오른쪽'].map((label) => ({ label, description: `${label} 으로` })), file = join(r.home, '.claude/projects/x', `${row(t)!.sid}.jsonl`);
  await r.terms.type(t, `\x1b[200~골라 ${JSON.stringify([{ question: '어느 쪽으로 할까요?', header: '방향', multiSelect: false, options: opts }, { question: '언제 할까요?', header: '때', multiSelect: false, options: opts }])}\x1b[201~\r`);
  await wait(() => card(t)?.items.length === 2, '창');
  const ask = card(t)!.items[0].id.split('|')[0], both = [{ at: [1], text: '' }, { at: [0], text: '' }], choose = (extra: object = {}) => act('pick', { n: randomBytes(8).toString('hex'), term: t, sid: row(t)!.sid, ask, picks: both, ...extra });
  await new Promise((ok) => setTimeout(ok, 3100)); // 방금 치신 글이 있으면 누르지 않으므로 그 까닭과 섞이지 않게 한다
  const still = await r.terms.text(t, 40);
  for (const [extra, why] of [[{ n: '' }, /번호가 없어/], [{ n: 'x' }, /번호가 없어/], [{ ask: 'toolu_딴것' }, /창이 바뀌었거나/], [{ ask: '' }, /창이 바뀌었거나/], [{ sid: '' }, /대화가 바뀌었/], [{ term: s0 }, /대화가 바뀌었/],
    [{ picks: null }, /고르지 않으신/], [{ picks: [null, null] }, /고르지 않으신/], [{ picks: [both[0]] }, /고르지 않으신/], [{ picks: [{ at: ['1'], text: '' }, both[1]] }, /고르지 않으신/], [{ picks: [{ at: [2], text: '' }, both[1]] }, /고르지 않으신/], [{ picks: [{ at: [-1], text: '' }, both[1]] }, /고르지 않으신/],
    [{ picks: [{ at: [0.5], text: '' }, both[1]] }, /고르지 않으신/], [{ picks: [{ at: [0, 1], text: '' }, both[1]] }, /고르지 않으신/], [{ picks: [{ at: [0], text: '글도' }, both[1]] }, /고르지 않으신/], [{ picks: [{ at: [], text: ' \n ' }, both[1]] }, /고르지 않으신/]] as [object, RegExp][]) {
    const a = (await choose(extra)).body;
    assert.deepEqual([a.how, why.test(a.why)], ['refused', true], `${JSON.stringify(extra)}: ${a.why}`);
  }
  assert.equal(await r.terms.text(t, 40), still, '창은 그대로다');
  const n = 'phone-pick-1', twice = await Promise.all([choose({ n }), choose({ n })]), later = await choose({ n });
  assert.deepEqual([...twice, later].map((x) => x.body.how), ['sent', 'sent', 'sent'], JSON.stringify(later.body));
  assert.equal(readFileSync(file, 'utf8').split('"toolUseResult"').length - 1, 1, '한 번만 골랐다');
  assert.equal((await choose()).body.how, 'refused', '이미 고르신 창');

  // 셸에는 아무 말도 들어가지 않는다
  const s = await hub.open({ folder, claude: false });
  await wait(() => row(s)?.state === 'shell', '셸');
  const out = (await send('echo 뚫림', s)).body;
  assert.deepEqual([out.how, /셸/.test(out.why)], ['refused', true]);
  assert.ok(!(await r.terms.text(s, 50)).includes('뚫림'));
  assert.equal((await act('revive', { term: s })).status, 500, '하던 대화가 없는 셸');

  await act('name', { term: t, name: '폰에서 지은 이름' });
  // 멈추기는 목록에 있는 세션이 일하는 중일 때만
  assert.deepEqual([(await act('halt', { term: 'term_none', sid: 'x' })).body.error, (await act('halt', { term: t, sid: '남의 대화' })).body.error], ['목록에 없는 세션입니다', '그사이 이 칸의 대화가 바뀌었습니다']);
  await wait(() => row(t)?.name === '폰에서 지은 이름', '이름');
  for (const what of ['close', 'name', 'revive']) assert.equal((await act(what, { term: 'term_none', sure: true })).status, 500, what);
  // 카드를 치우시면 폰에 그려져 있던 것만 치운다
  await send('물어봐');
  await wait(() => card(t)?.items.length === 2 && row(t)?.state === 'idle', '물음');
  const [one, two] = card(t)!.items.map((i) => i.id), drop = (ids: string[]) => act('put', { id: card(t)!.id, key: card(t)!.key, why: '이미 처리함', ids, seen: [], stuck: false });
  await drop([one]);
  assert.deepEqual([card(t)!.put, card(t)!.items.map((i) => i.id)], [null, [two]]);
  await drop([two]);
  assert.equal(card(t)!.put, '이미 처리함');
  assert.equal((await act('close', { term: s, sure: true })).body.ask, null);
  await wait(() => !row(s), '닫힘');

  // 봇은 있는 것을 띄우기만 한다
  const { createBot } = await import('../src/bots.ts');
  createBot('응석', '링크를 읽는 봇');
  assert.equal((await act('bot', { name: '../밖' })).status, 500);
  assert.equal((await act('bot', { name: '없는 봇' })).status, 500);
  const b = (await act('bot', { name: '응석' })).body.term as string;
  await wait(() => row(b)?.bot === '응석' && row(b)?.state === 'idle', '봇이 뜸');
  assert.equal((await act('bot', { name: '응석' })).body.term, b, '하나만 뜬다');
  await hub.close(b, true);

  const png = (type: string) => call('/api/picture', { method: 'POST', headers: { ...key, origin, 'content-type': type }, body: Buffer.from('89504e47', 'hex') });
  assert.match((await png('image/png')).body.path, /pictures\/.*\.png$/);
  assert.equal((await png('image/jpeg')).status, 415, '적힌 형식과 속이 다르다');
  for (const x of ['image/svg+xml', 'text/html', 'toString']) assert.equal((await png(x)).status, 415, x);
});

test('폰의 줄은 보기만 한다. 자판도 크기도 넘어가지 않고, 끊긴 줄은 「보고 계심」으로 남지 않는다', async () => {
  const key = await pair(), t = hub.view.rows.find((x) => x.sid)!.term, size = async () => { const i = (await r.terms.list()).find((x) => x.id === t)!; return [i.cols, i.rows]; }, was = await size(), before = await r.terms.text(t, 50);
  pace.beat = 150;
  const ws = await dial(key) as WebSocket, got: any[] = [];
  ws.on('message', (m) => got.push(JSON.parse(String(m))));
  await wait(() => got.some((m) => m.ev === 'board'), '첫 소식');
  assert.deepEqual(got.slice(0, 3).map((m) => m.ev), ['hello', 'view', 'board']);
  for (const m of [{ do: 'type', id: t, d: '몰래 친 글' }, { do: 'size', id: t, cols: 40, rows: 10 }, { do: 'watch', id: t }, { do: 'ack', id: t, size: 1 }]) ws.send(JSON.stringify(m));
  ws.send('깨진 {');
  ws.send(JSON.stringify({ do: 'look', terms: [t], front: true }));
  const watched = () => [...hub.looking.values()].some((v) => v.front && v.terms.includes(t));
  await wait(watched, '보고 계심');
  await sleep(400);
  assert.ok(watched(), '살아 있는 줄은 그대로 둔다');
  assert.deepEqual([await size(), await r.terms.text(t, 50)], [was, before]);
  assert.ok(got.every((m) => ['hello', 'view', 'board'].includes(m.ev)), '터미널 내용과 기기 목록은 오지 않는다');
  // 응답이 없는 줄(지하철): 핑에 답하지 않게 한다
  (ws as unknown as { _autoPong: boolean })._autoPong = false;
  await wait(() => !watched(), '응답 없는 줄을 끊음');
  pace.beat = 20_000;
});

test('대화 보기: 은석님 말씀과 세션의 글이 차례로 오고, 비밀값은 가려서 나간다', async () => {
  const key = auth(await pair()), t = hub.view.rows.find((x) => x.sid)!.term, sid = row(t)!.sid, file = join(r.home, '.claude/projects/x', `${sid}.jsonl`), secret = `AKIA${'Q'.repeat(16)}`;
  const line = (o: object) => appendFileSync(file, `${JSON.stringify({ timestamp: new Date().toISOString(), ...o })}\n`), text = (s: string) => ({ type: 'assistant', message: { content: [{ type: 'text', text: s }] } });
  const get = async (q = '') => (await call(`/api/talk?term=${t}${q}`, { headers: key })).body, a = await get();
  assert.deepEqual([a.sid, a.items[0].who, a.items[0].text, a.items[1].who], [sid, 'me', '첫 말씀입니다', 'claude']);
  line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: `aws configure set aws_access_key_id ${secret}` } }] } });
  line(text(`열쇠는 ${secret} 입니다`));
  line({ ...text('곁가지의 글'), isSidechain: true });
  line({ type: 'user', message: { content: [{ type: 'tool_result', content: `결과 ${secret}` }] } });
  appendFileSync(file, '{"type":"assistant","mess'); // 쓰는 도중인 줄
  const b = await get(`&sid=${sid}&after=${a.to}`);
  assert.deepEqual([b.from, b.items.map((x: any) => x.who)], [a.to, ['tool', 'claude']]);
  assert.ok(!JSON.stringify(b).includes(secret));
  appendFileSync(file, 'age":{"content":[{"type":"text","text":"마저 쓴 줄"}]}}\n');
  assert.deepEqual((await get(`&sid=${sid}&after=${b.to}`)).items.map((x: any) => x.text), ['마저 쓴 줄'], '쓰는 도중이던 줄은 다 쓰인 뒤에 온다');
  assert.equal((await get(`&sid=${sid}&after=99999999`)).items[0].text, '첫 말씀입니다', '없는 자리를 대면 처음처럼');
  // 고르는 창과 거기서 고르신 답
  const ask = (q: string) => ({ question: q, options: [{ label: '가' }] });
  line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'AskUserQuestion', input: { questions: [ask('어디에 둘까요?'), ask(`열쇠 ${secret} 을 쓸까요?`)] } }] } });
  line({ type: 'user', message: { content: [{ type: 'tool_result', content: '답' }] }, toolUseResult: { questions: [], answers: { '어디에 둘까요?': '창가', [`열쇠 ${secret} 을 쓸까요?`]: `아니요, ${secret} 말고` } } });
  const w = (await get(`&sid=${sid}&after=${b.to}`)).items.slice(-2);
  assert.deepEqual([w[0].who, w[0].text.startsWith('고르는 창을 띄웠습니다: 어디에 둘까요? / 열쇠 '), w[1].who, w[1].text.split('\n')[0]], ['note', true, 'me', '어디에 둘까요? → 창가']);
  assert.ok(!JSON.stringify(w).includes(secret));
  // 목록에 없는 세션이나 남의 파일은 못 읽는다
  for (const q of ['term_none', '../../etc/passwd', '']) assert.equal((await call(`/api/talk?term=${encodeURIComponent(q)}`, { headers: key })).status, 500, q);

  // 긴 기록: 끝에서부터 읽고, 앞을 더 보면 빠지거나 겹치는 말이 없다
  const long = join(r.home, 'long.jsonl'), big = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x'.repeat(900_000) }] } });
  writeFileSync(long, Array.from({ length: 300 }, (_, i) => `${JSON.stringify(text(`말 ${i}`))}\n${i % 50 ? '' : `${big}\n`}`).join(''));
  let page = await talk(long), said = page.items;
  assert.equal(said.at(-1)!.text, '말 299');
  assert.ok(said.length < 300);
  while (page.from) { page = await talk(long, { before: page.from }); said = [...page.items, ...said]; }
  assert.deepEqual(said.map((x) => x.text), Array.from({ length: 300 }, (_, i) => `말 ${i}`));
});

test('터미널 보기는 글로만 오고, 두 줄에 걸친 비밀값도 가린다', async () => {
  const key = auth(await pair()), secret = `AKIA${'Z'.repeat(16)}`, t = await hub.open({ folder: join(r.home, 'projects/가나'), claude: false, size: { cols: 40, rows: 12 } });
  await wait(() => row(t)?.state === 'shell', '셸');
  await r.terms.type(t, `clear; printf '%s' '${'가'.repeat(12)}${secret}'; echo\r`);
  await wait(async () => /^가{12}AKIA/m.test(await r.terms.text(t, 60)), '셸이 찍음');
  assert.ok((await r.terms.text(t, 60)).replace(/\s/g, '').includes(secret), '원래 화면에는 있다');
  const s = (await call(`/api/screen?term=${t}`, { headers: key })).body.text as string;
  assert.ok(/^가{12}/m.test(s) && !s.includes('ZZ'), `접힌 뒷부분도 남지 않는다: ${s}`);
  assert.equal(unfold('abcde\nfg\n한한x\n끝', 6), 'abcdefg\n한한x끝');
  await hub.close(t, true);
});

test('터미널 보기는 넉넉히 읽어 가린 뒤에 자른다. 머리줄이 200줄 밖인 개인키의 본문도 나가지 않는다', async () => {
  const key = auth(await pair()), t = await hub.open({ folder: join(r.home, 'projects/가나'), claude: false, size: { cols: 100, rows: 24 } });
  await wait(() => row(t)?.state === 'shell', '셸');
  // [본문 줄, 뒤따르는 줄]. 둘째는 머리줄이 가리는 범위(300줄)보다도 앞이다
  for (const [n, [long, after]] of [[50, 165], [400, 100]].entries()) {
    const body = Array.from({ length: long }, (_, i) => `L${String(i).padStart(3, '0')}${'aB3xYz9QwErTyUiOpAsDfGhJkLzXcVbNm0123456789+/aB3xYz9QwErTyUiO'.slice(0, 60)}`);
    writeFileSync(join(r.home, `k${n}.txt`), [`-----BEGIN ${'PRIVATE KEY'}-----`, ...body, `-----END ${'PRIVATE KEY'}-----`, ...Array.from({ length: after }, (_, i) => `${n}번 줄 ${i}`)].join('\n') + '\n');
    await r.terms.type(t, `clear; printf '\\033[3J'; cat ${join(r.home, `k${n}.txt`)}\r`);
    await wait(async () => (await r.terms.text(t, 60)).includes(`${n}번 줄 ${after - 1}`), '셸이 찍음');
    assert.ok(!(await r.terms.text(t, 200)).includes('BEGIN'), '마지막 200줄에는 머리줄이 없다');
    const s = (await call(`/api/screen?term=${t}`, { headers: key })).body.text as string;
    assert.ok(s.includes(`${n}번 줄 ${after - 1}`) && s.split('\n').length <= 200, s.slice(0, 300));
    assert.equal(s.split('\n').filter((l) => /^L\d{3}aB3/.test(l)).length, 0, `본문이 남지 않는다(${long}줄)`);
  }
  await hub.close(t, true);
});

test('여러 줄로 접힌 토큰은 끝까지 가리고, 글자로 꽉 찬 화면에도 멎지 않는다', () => {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', run = (n: number, k: number) => Array.from({ length: n }, (_, i) => abc[(i * 7 + k * 31 + ((i * i) % 13)) % abc.length]).join('');
  // 60칸에서 스무 줄에 걸친 토큰
  const token = `ey${'J'}${run(400, 1)}.${run(700, 2)}`, rows = (token.match(/.{1,57}/g) ?? []).map((l) => `  ${l}`), seen = screenText(['  받은 값', ...rows, '  끝'].join('\n'), 60);
  assert.ok(rows.every((l) => !seen.includes(l.trim().slice(0, 20))), seen);
  assert.ok(seen.includes('받은') && seen.includes('끝'), seen);
  const at = performance.now();
  screenText(Array.from({ length: 1000 }, (_, k) => `  ${run(117, k)}`).join('\n'), 120);
  assert.ok(performance.now() - at < 5000, `${Math.round(performance.now() - at)}ms`);
});

// ── 푸시
const V = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
/** 받는 쪽: 브라우저가 하는 일을 따로 짜서 맞춰 본다 */
function browser() {
  const ec = createECDH('prime256v1'), secret = randomBytes(16);
  ec.generateKeys();
  const b = (x: Buffer) => x.toString('base64url');
  return {
    sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: b(ec.getPublicKey()), auth: b(secret) },
    open: (d: Buffer) => {
      const salt = d.subarray(0, 16), n = d[20], key = d.subarray(21, 21 + n), body = d.subarray(21 + n), h = (ikm: Buffer, s: Buffer, info: Buffer | string, len: number) => Buffer.from(hkdfSync('sha256', ikm, s, info, len));
      const ikm = h(ec.computeSecret(key), secret, Buffer.concat([Buffer.from('WebPush: info\0'), ec.getPublicKey(), key]), 32), c = createDecipheriv('aes-128-gcm', h(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), h(ikm, salt, 'Content-Encoding: nonce\0', 12));
      c.setAuthTag(body.subarray(-16));
      return JSON.parse(Buffer.concat([c.update(body.subarray(0, -16)), c.final()]).toString().replace(/\x02$/, ''));
    },
  };
}

test('푸시 암호는 RFC 8291 의 예시와 한 글자도 다르지 않다', () => {
  assert.equal(seal('When I grow up, I want to be a watermelon', V, { key: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', salt: 'DGv6ra1nlYgDCS1FRnbzlw' }).toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  assert.notDeepEqual(seal('a', V), seal('a', V), '보낼 때마다 열쇠가 다르다');
});

test('푸시 서명(VAPID)은 그 서비스 앞으로만 하루 안에 통하고, 은석님 것을 싣지 않는다', () => {
  const v = vapid(), [, head, body, sig, k] = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(sign('https://fcm.googleapis.com/fcm/send/abc', v))!, claims = JSON.parse(Buffer.from(body, 'base64url').toString());
  const { x, y, kty, crv } = v.key;
  assert.ok(verify('sha256', Buffer.from(`${head}.${body}`), { key: createPublicKey({ key: { x, y, kty, crv }, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  assert.deepEqual([JSON.parse(Buffer.from(head, 'base64url').toString()), claims.aud, k], [{ typ: 'JWT', alg: 'ES256' }, 'https://fcm.googleapis.com', v.pub]);
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 86400);
  assert.ok(!JSON.stringify(claims).includes(HOST) && !JSON.stringify(claims).includes(LOGIN));
});

test('푸시 받을 주소는 알려진 서비스만 받는다', async () => {
  const { sub } = browser(), key = auth(await pair()), at = 'fcm.googleapis.com';
  for (const endpoint of [`http://${at}/x`, 'https://127.0.0.1/x', 'https://169.254.169.254/latest', `https://${at}.evil.example/x`, `https://evil.example/${at}`, `https://${at}:8443/x`, `https://user@${at}/x`, `https://${at}@evil.example/x`, 'file:///etc/passwd', '', 'x', null, 3]) {
    assert.throws(() => checked({ ...sub, endpoint }), /쓸 수 없습니다/, String(endpoint));
    assert.equal((await say('/api/push', { sub: { ...sub, endpoint } }, key)).status, 500);
  }
  for (const bad of [{ auth: 'aa' }, { p256dh: 'aa' }, { p256dh: Buffer.concat([Buffer.of(4), Buffer.alloc(64, 1)]).toString('base64url') }]) assert.throws(() => checked({ ...sub, ...bad }), /쓸 수 없습니다/);
  for (const host of [at, 'updates.push.services.mozilla.com', 'web.push.apple.com']) assert.ok(checked({ ...sub, endpoint: `https://${host}/x` }));
  assert.ok(!saved().devices.some((d: any) => d.push));
});

test('푸시 서비스의 답에 따라: 사라진 자리는 지우고, 잠깐의 탈은 한 번 더, 넘겨주는 주소는 따라가지 않는다', async () => {
  const { sub } = browser(), v = vapid(), was = { ...wire };
  wire.again = 5;
  for (const [codes, want, tries] of [[[201], 'ok', 1], [[404], 'gone', 1], [[410], 'gone', 1], [[500, 201], 'ok', 2], [[429, 429], 'failed', 2], [[403], 'failed', 1], [[302], 'failed', 1], [[0, 201], 'ok', 2]] as const) {
    let n = 0, mode = '';
    wire.fetch = async (_, o) => { mode = String(o.redirect); const c = codes[n++]; if (!c) throw new Error('끊김'); return new Response(null, { status: c }); };
    assert.deepEqual([await push(sub, v, { a: 1 }, 't'), n, mode], [want, tries, 'manual'], codes.join());
  }
  Object.assign(wire, was);
});

test('맥이 알릴 때 폰에도 간다. 이미 보셨거나 답하셨으면 가지 않고, 물음의 글은 싣지 않는다', async () => {
  const key = await pair(), b = browser(), out: any[] = [], act = (what: string, x: object) => say(`/api/${what}`, x, auth(key));
  let code = 201;
  wire.fetch = async (url, o) => { out.push({ url, headers: o.headers, ...b.open(Buffer.from(o.body as Uint8Array)) }); return new Response(null, { status: code }); };
  Object.assign(pace, { push: 60, idle: async () => Infinity });
  assert.deepEqual((await act('push', { sub: b.sub })).body, { push: true });
  const here = () => phone.view.devices.find((d) => d.id === key.slice(0, 16));
  assert.equal(here()!.push, true);
  const t = await r.claude();
  await act('name', { term: t, name: '크롤러' });
  await hub.answer({ term: t, sid: row(t)!.sid, ids: [], text: '물어봐' });
  // 앞 시험이 멈춘 채로 남긴 세션의 알림이 먼저 올 수 있다
  const first = () => out.find((x) => x.tag === t);
  await wait(first, '폰에 알림');
  assert.equal(first().url, b.sub.endpoint);
  assert.deepEqual([first().body, first().path, first().headers.urgency], ['물음 2개가 답을 기다립니다', `/s/${t}`, 'high']);
  assert.ok(!JSON.stringify(out).includes('배포할까요'), '물음의 글은 싣지 않는다');

  // 틈 안에 답하시면 가지 않는다
  pace.push = 1500;
  const reply = (n: string, text: string) => { const c = card(t)!; return act('send', { n, term: t, sid: c.sid, ids: c.items.map((i) => i.id), text }); };
  assert.equal((await reply('phone-answer-1', '둘 다 승인')).body.how, 'sent');
  await wait(() => card(t)?.lane === '끝남', '답을 읽음');
  await sleep(1700);
  out.length = 0;
  await hub.answer({ term: t, sid: row(t)!.sid, ids: [], text: '물어봐 또' });
  await wait(() => card(t)?.items.length === 2, '다시 물음');
  assert.equal((await reply('phone-answer-2', '진행해 주세요')).body.how, 'sent');
  await sleep(1800);
  // 앞 시험이 남긴 다른 세션의 알림은 세지 않는다
  assert.deepEqual(out.filter((x) => x.tag === t && /물음|봐 주셔야/.test(x.body)), []);

  // 맥에서 앱을 앞에 두고 쓰고 계시면 가지 않고, 앞에 둔 채 자리를 뜨셨으면 간다
  const mac = {}, notify = { ev: 'notify' as const, id: `done:${t}`, title: '크롤러: 끝났습니다', body: '보고 내용', path: `/s/${t}` };
  Object.assign(pace, { push: 30, idle: async () => 1000 });
  hub.looking.set(mac, { terms: [], front: true });
  await wait(() => row(t)?.fresh, '새 보고');
  out.length = 0;
  phone.hear(notify);
  await sleep(400);
  assert.equal(out.length, 0, '맥을 쓰고 계심');
  pace.idle = async () => 10 * 60_000;
  phone.hear(notify);
  await wait(() => out.length, '자리를 뜨심');
  assert.ok(!JSON.stringify(out).includes('보고 내용'));
  hub.looking.delete(mac);

  // 더는 받지 않는 자리는 지운다
  code = 410;
  phone.hear(notify);
  await wait(() => !here()!.push, '등록을 지움');
  code = 201;
  await act('push', { sub: b.sub });
  out.length = 0;
  phone.drop(key.slice(0, 16));
  phone.hear(notify);
  await sleep(400);
  assert.equal(out.length, 0, '끊은 폰에는 가지 않는다');
});

// ── 가장자리
const KEY = `AKIA${'W'.repeat(16)}`;

test('폰에서 온 ! 는 보이지 않는 글자를 앞세워도 막는다. 그림 글자로 시작하는 말은 간다', async () => {
  const key = auth(await pair()), t = await r.claude();
  const send = async (text: string) => (await say('/api/send', { n: randomBytes(8).toString('hex'), term: t, sid: row(t)!.sid, ids: [], text }, key)).body;
  for (const c of ['\ufe0f', '\u3164', '\u034f', '\u115f', '\u1160', '\uffa0', '\u2800', '\u0301', '\u{e0100}', '\u180e', ' \ufe0f\u200b\u3164 ']) for (const bang of ['!', '\uff01']) {
    const a = await send(`${c}${bang}ls`);
    assert.deepEqual([a.how, /셸/.test(a.why)], ['refused', true], JSON.stringify(c + bang));
  }
  const ok = await send('🙂 !좋아요');
  assert.equal(ok.how, 'sent', ok.why);
  await hub.close(t, true);
});

test('폰 문에서 나가는 이름·소개·상태 글과 알림 제목도 가린다. 기계가 되돌려 쓰는 값은 그대로다', async () => {
  const k = await pair(), key = auth(k), folder = join(r.home, 'projects', '01012345678');
  mkdirSync(folder, { recursive: true });
  const t = await hub.open({ folder, claude: false });
  await wait(() => row(t)?.state === 'shell', '셸');
  const got: string[] = [], ws = await dial(k) as WebSocket;
  ws.on('message', (m) => got.push(String(m)));
  await wait(() => got.some((m) => m.startsWith('{"ev":"board"')), '첫 소식');
  hub.name(t, `키 ${KEY}`);
  hub.autos.make({ name: `자동 ${KEY}`, rule: '0 9 * * *', prompt: 'x', check: '', args: '', folder } as any);
  const { createBot } = await import('../src/bots.ts');
  createBot('소개봇', `소개 ${KEY}`);
  await hub.refresh();
  const latest = () => JSON.parse(got.findLast((m) => m.startsWith('{"ev":"view"'))!).view, named = () => latest().rows.find((x: any) => x.term === t);
  // 이름을 바꾸기 전에 시작된 갱신이 새 봇을 싣고 먼저 올 수 있다
  await wait(() => got.some((m) => m.includes('소개봇')) && named()?.name.startsWith('키 '), '새 목록');
  assert.ok(JSON.stringify(hub.view).includes(KEY), '맥 화면이 받는 것에는 원문이 있다');
  assert.ok(!got.join().includes(KEY), '폰에는 가지 않는다');
  const view = latest(), mine = named();
  assert.deepEqual([mine.folder, mine.term, mine.state, view.tabs], [row(t)!.folder, t, 'shell', JSON.parse(JSON.stringify(hub.view.tabs))]);
  assert.ok(mine.name.includes('가림') && row(t)!.folder.includes('01012345678'));
  assert.ok(Object.keys(view.branches).every((f) => view.rows.some((x: any) => x.folder === f)));
  assert.ok((await call('/api/folders', { headers: key })).body.folders.includes(row(t)!.folder), '새 세션을 열 때 그대로 되돌려 주는 값');
  assert.match((await call('/api/me', { headers: key })).body.vapid, /^B[\w-]{86}$/);
  const closing = await say('/api/close', { term: t }, key);
  assert.ok(!closing.text.includes(KEY), closing.text);

  // 접힌 화면: Claude 는 긴 값을 들여쓴 다음 줄로 넘긴다
  const s = await hub.open({ folder: join(r.home, 'projects/가나'), claude: false, size: { cols: 80, rows: 24 } });
  await wait(() => row(s)?.state === 'shell', '셸');
  writeFileSync(join(r.home, 'fold.sh'), `clear; printf '%s\\n  %s\\n' '${'x '.repeat(35)}${KEY.slice(0, 9)}' '${KEY.slice(9)}'; printf '%s\\n  %s\\n' '${'y '.repeat(35)}마지막 낱말' '다음 줄은 그대로'; printf '  %s\\n      %s\\n' '짧은 줄 ${KEY.slice(0, 7)}' '${KEY.slice(7)}'\n`);
  await r.terms.type(s, `sh ${join(r.home, 'fold.sh')}\r`);
  await wait(async () => (await r.terms.text(s, 60)).includes('다음 줄은 그대로'), '셸이 찍음');
  const shown = (await call(`/api/screen?term=${s}`, { headers: key })).body.text as string;
  assert.ok(!shown.includes(KEY.slice(0, 9)) && !shown.includes(KEY.slice(9)), shown);
  assert.match(shown, /마지막 낱말\n  다음 줄은 그대로/);
  assert.ok(!shown.includes(KEY.slice(0, 7)) && !shown.includes(KEY.slice(7)), '오른쪽 끝에 닿지 않고 넘긴 것도');
  await hub.close(s, true);

  // 잠긴 화면에 뜨는 알림 제목
  const b = browser(), out: any[] = [];
  wire.fetch = async (_, o) => { out.push(b.open(Buffer.from(o.body as Uint8Array))); return new Response(null, { status: 201 }); };
  Object.assign(pace, { push: 30, idle: async () => Infinity });
  await say('/api/push', { sub: b.sub }, key);
  phone.hear({ ev: 'notify', id: 'lost:1', title: `끊김 ${KEY}`, body: '', path: '/' });
  await wait(() => out.length, '알림');
  assert.ok(!JSON.stringify(out).includes(KEY), JSON.stringify(out));
  ws.close();
  phone.drop(k.slice(0, 16));
});

test('새 폰이 연결되면 맥에 한 번 알린다', async (t) => {
  const told: any[] = [], was = hub.on;
  hub.on = (p) => { if (p.ev === 'notify') told.push(p); was(p); };
  t.after(() => { hub.on = was; });
  const a = await say('/pair', { k: ticket() });
  phone.answer(phone.view.asking!.id, true);
  assert.equal(told.length, 0, '열쇠가 나가기 전');
  await say('/pair/wait', { wait: a.body.wait });
  await say('/pair/wait', { wait: a.body.wait });
  const mine = told.filter((p) => p.id.startsWith('phone:'));
  assert.equal(mine.length, 1);
  assert.match(mine[0].title + mine[0].body, /galaxy.*모르시는 기기면 맥의 「폰」 창에서 끊으십시오/);
});

// 세션이 뜻밖에 꺼지고, 겹쳐 눌리고, 도중에 끊길 때. 하던 일이 말없이 사라지거나 두 번 뜨지 않아야 한다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { WebSocket } from 'ws';
import type { Push } from '../src/hub.ts';
import { rig } from './rig.ts';

const r = await rig(), { hub, terms, wait, row, card } = r;
const { sys } = await import('../src/live.ts'), { Hub } = await import('../src/hub.ts'), { Terms } = await import('../src/terms.ts'), { app } = await import('../src/server.ts'), { shell } = await import('../src/launch.ts');
sys.leftFor = 1500;
const told: Extract<Push, { ev: 'notify' }>[] = [];
hub.on = (p) => { if (p.ev === 'notify') told.push(p); };
hub.start();
after(() => r.close());
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const say = (term: string, text: string, ids: string[] = []) => hub.answer({ term, sid: row(term)!.sid, ids, text });
const file = (sid: string) => join(r.home, '.claude/projects/x', `${sid}.jsonl`);
/** 등록부에 살아 있는 Claude */
const regs = () => readdirSync(join(r.home, '.claude/sessions')).map((f) => { try { return JSON.parse(readFileSync(join(r.home, '.claude/sessions', f), 'utf8')); } catch { return null; } }).filter((e) => e && sys.alive(e.pid));
const count = (sid: string) => regs().filter((e) => e.sessionId === sid).length;
const pidOf = (sid: string) => regs().find((e) => e.sessionId === sid)!.pid as number;
/** 말을 한 번 주고받고 쉬는 세션 */
const talked = async (text: string) => { const t = await r.claude(); await say(t, text); await wait(() => row(t)?.state === 'idle', '쉼'); return { t, sid: row(t)!.sid }; };
/** Claude 를 직접 끄신다 */
const quit = async (t: string, sid: string) => { hub.keyed.set(t, Date.now()); await terms.type(t, '/quit'); await sleep(80); await terms.type(t, '\r'); await wait(() => !count(sid), '나감'); };
const host = async () => (await sys.run('/usr/sbin/lsof', ['-t', join(r.home, 'state', readdirSync(join(r.home, 'state')).find((f) => /^host-.*sock$/.test(f))!)])).split('\n').map(Number).find((p) => p && p !== process.pid)!;

test('Claude 가 뜨기 전에 막아선 창은 결재함에 올라오고, 그 글이 화면에 남아도 끝나면 내려간다', async () => {
  // 앞의 글은 진짜 2.1.357 이 띄우는 창의 제목이다
  for (const [title, line] of [['Trust this folder?', /믿을지/], ['This conversation belongs to another account', /다른 계정/], ['Resume full session as-is', /요약해서/]] as const) {
    const t = await hub.open({ folder: r.home, claude: false });
    await wait(() => row(t)?.state === 'shell', '셸');
    await terms.type(t, `echo '${title}'; cat\r`);
    await wait(() => row(t)?.state === 'window' && card(t), title);
    assert.deepEqual([card(t)!.lane, row(t)!.name], ['손이 필요한 것', '새 세션']);
    assert.match(row(t)!.line, line);
    await terms.type(t, '\x04');
    await wait(() => row(t)?.state === 'shell' && !card(t), `${title} 끝남`);
    await hub.close(t, true);
  }
});

test('목록을 읽는 사이에 연 터미널은 끊긴 것으로 보이지 않는다', async () => {
  const { list, open } = terms, on = hub.on, seen: string[] = [], from = told.length;
  hub.on = (p) => { if (p.ev === 'view') seen.push(...p.view.rows.map((x) => x.state)); else on(p); };
  // 목록을 받아 온 뒤에 열린다
  terms.list = async () => { const all = await list.call(terms); await sleep(400); return all; };
  const going = hub.latest();
  await sleep(100);
  const a = await hub.open({ folder: r.home, claude: false });
  await going;
  terms.list = list;
  // 열기 전의 목록으로 화면을 만드는 도중에 열린다
  const run = sys.run, gate = Promise.withResolvers<void>();
  terms.open = async (o) => {
    const was = await list.call(terms), i = await open.call(terms, o), reached = Promise.withResolvers<void>();
    await hub.latest();
    terms.list = async () => { sys.run = async (...x) => { reached.resolve(); await gate.promise; return run(...x); }; return was; };
    void hub.latest();
    await reached.promise;
    return i;
  };
  const b = await hub.open({ folder: r.home, claude: false });
  Object.assign(terms, { open, list });
  sys.run = run;
  gate.resolve();
  await hub.latest();
  hub.on = on;
  assert.deepEqual([seen.includes('lost'), told.length - from, row(a)?.state, row(b)?.state], [false, 0, 'shell', 'shell']);
  for (const t of [a, b]) await hub.close(t, true);
});

test('닫은 세션을 두 번 눌러 되열어도 하나만 뜬다', async () => {
  const { t, sid } = await talked('첫 일');
  await hub.close(t, true);
  await Promise.allSettled([hub.reopen(t), hub.reopen(t), sleep(3).then(() => hub.reopen(t))]);
  await wait(() => count(sid), '되살아남');
  await sleep(1000);
  assert.equal(count(sid), 1);
});

test('끊긴 칸을 두 번 눌러 되살려도 명령 글이 Claude 에게 가지 않는다', async () => {
  const { t, sid } = await talked('둘째 일');
  await quit(t, sid);
  await terms.type(t, 'kill -9 $$\r');
  await wait(() => row(t)?.state === 'ended', '끝남');
  assert.match(row(t)!.line, /신호 9/);
  await Promise.allSettled([hub.revive(t), sleep(5).then(() => hub.revive(t)), sleep(80).then(() => hub.revive(t))]);
  await wait(() => row(t)?.state === 'idle', '되살아남').catch(async (e) => { console.log(JSON.stringify(row(t)), await terms.text(t, 10)); throw e; });
  await sleep(300);
  assert.deepEqual([count(sid), readFileSync(file(sid), 'utf8').includes('--resume'), (await terms.text(t, 6)).includes('❯ CCR')], [1, false, false]);
});

test('이어 띄워도 하던 추론 강도 그대로다', async () => {
  const { t, sid } = await talked('첫 일'), last = () => JSON.parse(readFileSync(file(sid), 'utf8').trim().split('\n').at(-1)!).effort;
  assert.equal(last(), 'medium');
  await say(t, '/effort max');
  await say(t, '강도를 올리고 하는 일');
  await wait(() => last() === 'max', '올린 강도로 답함');
  // 셸은 그대로 두고 이을 때와, 닫았다가 새 셸로 열 때
  await quit(t, sid);
  await wait(() => row(t)?.state === 'shell', '빈 셸');
  await hub.revive(t);
  await wait(() => row(t)?.state === 'idle', '이어짐');
  await say(t, '이어서 하는 일');
  await wait(() => row(t)?.state === 'idle' && readFileSync(file(sid), 'utf8').includes('다 했습니다: 이어서'), '답함');
  assert.equal(last(), 'max');
  await hub.close(t, true);
  const u = (await hub.reopen(t))!.term;
  await wait(() => row(u)?.state === 'idle', '되열림');
  await say(u, '되열고 하는 일');
  await wait(() => readFileSync(file(sid), 'utf8').includes('다 했습니다: 되열고'), '답함');
  assert.equal(last(), 'max');
});

test('Claude 를 끄신 뒤 ccr 이 잠깐 앞에 남아 있어도, 되살리기가 말없이 무시되지 않는다', async () => {
  const bare = shell.claude, ccr = join(r.home, 'ccr'), go = join(r.home, 'go');
  writeFileSync(ccr, `#!/bin/sh\n${bare} "$@"\nwhile [ ! -e ${go} ]; do sleep 0.05; done\n`, { mode: 0o755 });
  shell.claude = ccr;
  const { t, sid } = await talked('ccr 로 띄운 일');
  await quit(t, sid);
  await wait(() => row(t)?.state === 'starting', '뒷정리하는 동안');
  writeFileSync(go, '');
  await wait(() => row(t)?.state === 'shell', '빈 셸');
  await hub.revive(t);
  await wait(() => row(t)?.state === 'idle', '이어짐');
  // 앞에 남아 있는 채로 셸까지 꺼진다
  rmSync(go);
  await quit(t, sid);
  await wait(() => row(t)?.state === 'starting', '뒷정리하는 동안');
  process.kill((await terms.list()).find((i) => i.id === t)!.pid, 'SIGKILL');
  await wait(() => row(t)?.state === 'ended', '셸이 꺼짐');
  await hub.revive(t);
  await wait(() => row(t)?.state === 'idle', '되살아남');
  writeFileSync(go, '');
  shell.claude = bare;
  assert.deepEqual([row(t)!.sid, count(sid)], [sid, 1]);
});

test('일하던 Claude 가 죽으면 알리고, 그 셸에 이어 띄운다', async () => {
  const t = await r.claude(join(r.home, "projects/가나"));
  await say(t, '오래 걸리는 일');
  await wait(() => row(t)?.state === 'working', '일함');
  const sid = row(t)!.sid;
  process.kill(pidOf(sid), 'SIGKILL');
  await wait(() => row(t)?.state === 'cut', '꺼진 것으로 보임', 12_000);
  assert.equal(card(t)?.lane, '손이 필요한 것');
  assert.ok(told.some((p) => p.path === `/s/${t}` && p.body.includes('Claude 가 꺼졌습니다')));
  // 서버를 다시 켜도 그대로 알린다
  const h2 = new Hub(new Terms());
  await h2.latest();
  assert.equal(h2.view.rows.find((x) => x.term === t)?.state, 'cut');
  h2.stop(); h2.terms.close();
  await terms.type(t, 'echo 치다 만');
  await Promise.all([hub.revive(t), hub.revive(t)]);
  await wait(() => row(t)?.state === 'idle', '이어짐');
  assert.deepEqual([row(t)!.sid, count(sid), card(t)?.lane === '손이 필요한 것' && !card(t)!.pid], [sid, 1, false]);
});

test('직접 끄신 Claude 는 알리지 않고, 원하시면 이어 띄운다', async () => {
  const { t, sid } = await talked('물어봐');
  await quit(t, sid);
  await wait(() => row(t)?.state === 'shell', '빈 셸');
  await sleep(3500);
  await hub.latest();
  assert.equal(row(t)!.state, 'shell');
  await hub.revive(t);
  await wait(() => row(t)?.state === 'idle' && row(t)!.sid === sid, '이어짐');
});

test('일하던 셸이 신호로 죽으면 칸이 남아 그렇다고 알린다', async () => {
  const t = await r.claude();
  await say(t, '오래 걸리는 일 둘');
  await wait(() => row(t)?.state === 'working', '일함');
  process.kill((await terms.list()).find((i) => i.id === t)!.pid, 'SIGKILL');
  await wait(() => row(t)?.state === 'ended' && card(t)?.lane === '손이 필요한 것', '끝난 칸과 카드');
  assert.match(row(t)!.line, /일하던 중에/);
});

test('셸에서 도는 프로그램이 보이고, 닫기 전에 묻는다', async () => {
  const t = await hub.open({ folder: r.home, claude: false });
  await wait(() => row(t)?.state === 'shell', '빈 셸');
  await terms.type(t, 'sleep 300\r');
  // 셸은 갈라져 나온 뒤에 그 프로그램으로 바뀐다. 그 틈에는 셸로 보인다
  await wait(() => row(t)?.state === 'program' && row(t)!.line === 'sleep 300', '도는 프로그램');
  for (const calm of [false, true]) assert.deepEqual((await hub.close(t, false, calm))?.running, ['sleep 300']);
  assert.ok(row(t));
  assert.equal(await hub.close(t, true), null);
  // 다 하고 나가면 마지막 명령이 실패했어도 칸이 닫힌다
  const u = await hub.open({ folder: r.home, claude: false });
  await sleep(5200);
  await terms.type(u, 'ls /없는것; exit\r');
  await wait(() => !hub.view.rows.some((x) => x.term === u), '닫힌 칸');
});

test('한꺼번에 정리할 때는 정말 끝난 세션만 닫힌다', async () => {
  const done = await talked('끝난 일'), asks = await talked('물어봐'), busy = await talked('곧 바빠질 일');
  await wait(() => card(done.t)?.lane === '끝남' && card(asks.t)?.lane === '답할 것', '판정');
  await say(busy.t, '오래 걸리는 일');
  assert.deepEqual([await hub.close(done.t, false, true), (await hub.close(asks.t, false, true))?.asks.length, (await hub.close(busy.t, false, true))?.working], [null, 2, true]);
});

test('방금 닫은 것을 바로 되열면 꺼지기를 기다렸다가 잇는다', async () => {
  const { t, sid } = await talked('늦게 꺼지는 일');
  await hub.close(t, true);
  await hub.latest();
  assert.ok(!hub.board.cards.some((c) => c.sid === sid), '꺼지는 중인 것이 다른 앱의 세션처럼 보이지 않는다');
  const back = (await hub.reopen())!.term;
  await wait(() => row(back)?.state === 'idle', '이어짐');
  assert.deepEqual([row(back)!.sid, count(sid)], [sid, 1]);
});

test('닫는 사이에 목록을 읽어도 닫은 칸이 되살아나지 않는다', async () => {
  const all = await Promise.all(Array.from({ length: 8 }, () => hub.open({ folder: r.home, claude: false })));
  await hub.latest();
  await Promise.all(all.map(async (t, i) => { await sleep(i * 7); void hub.refresh(); await hub.close(t, true); void hub.refresh(); }));
  for (let i = 0; i < 4; i++) await hub.latest();
  assert.deepEqual(hub.view.rows.filter((x) => all.includes(x.term)), []);
});

test('작업 폴더를 치운 대화도 잇고, 폴더를 새로 만들었다고 알린다', async () => {
  const dir = join(r.home, 'projects/다라'), t = await r.claude(dir);
  await say(t, '작업하고 정리해');
  await wait(() => row(t)?.state === 'idle', '쉼');
  await hub.close(t, true);
  renameSync(dir, `${dir}-치움`);
  const back = await hub.reopen(t);
  assert.match(back!.note, /빈 폴더를 만들어 이었습니다: ~\/projects\/다라/);
  await wait(() => row(back!.term)?.state === 'idle', '이어짐');
  await assert.rejects(hub.open({ folder: join(r.home, '없는 곳'), claude: true }), /없는 폴더/);
});

test('묵은 등록 파일의 번호를 다른 프로그램이 받아도 되살릴 수 있다', async () => {
  const { t, sid } = await talked('재부팅 전 일');
  await quit(t, sid);
  const p = spawn('/bin/sleep', ['50'], { stdio: 'ignore' });
  after(() => p.kill());
  r.write(`.claude/sessions/${p.pid}.json`, { pid: p.pid, sessionId: sid, cwd: r.home, name: 'x', status: 'busy', statusUpdatedAt: 1, entrypoint: 'cli', procStart: 'Mon Dec 21 01:00:00 2026' });
  const { utimesSync } = await import('node:fs');
  utimesSync(join(r.home, `.claude/sessions/${p.pid}.json`), new Date('2026-12-21'), new Date('2026-12-21'));
  await hub.revive(t);
  await wait(() => row(t)?.state === 'idle', '이어짐');
  assert.ok(!hub.board.cards.some((c) => c.pid === p.pid));
});

test('줄만 선 답은 읽기 전에 Claude 가 꺼지면 모른다고 바뀐다', async () => {
  const { t, sid } = await talked('물어봐');
  await wait(() => card(t)?.items.length === 2, '물음');
  const [a] = card(t)!.items;
  process.kill(pidOf(sid), 'SIGUSR2');
  await wait(() => row(t)?.state === 'working' && card(t)?.items.length === 2, '물음을 둔 채 다시 일함');
  assert.equal((await say(t, '1번 진행', [a.id])).how, 'sent');
  const from = told.length;
  process.kill(pidOf(sid), 'SIGKILL');
  await wait(() => told.slice(from).find((p) => p.body.includes('전해지지 않았을 수 있습니다')), '알림');
  await wait(() => row(t)?.state === 'cut', '꺼짐', 12_000);
  await hub.revive(t);
  await wait(() => card(t)?.sent?.how === 'unknown', '카드에도 모름');
});

test('오래 걸린 일이 끝나면 이름과 함께 소리 없이 한 번 알린다', async () => {
  const { t, sid } = await talked('첫 말');
  hub.name(t, '정산 점검');
  await wait(() => card(t)?.lane === '끝남', '판정');
  const line = (o: object, ago: number) => appendFileSync(file(sid), `${JSON.stringify({ timestamp: new Date(Date.now() - ago).toISOString(), ...o })}\n`);
  line({ type: 'user', promptSource: 'typed', origin: { kind: 'human' }, message: { content: '정산을 점검해' } }, 120_000);
  line({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: '점검을 마쳤습니다.' }] } }, 0);
  const n = await wait(() => told.find((p) => p.title === '끝남: 정산 점검'), '알림');
  assert.deepEqual([n.silent, n.path], [true, `/s/${t}`]);
  await hub.latest(); await hub.latest();
  assert.equal(told.filter((p) => p.title === '끝남: 정산 점검').length, 1);
});

test('화면이 처음 붙을 때 빈 목록을 받지 않는다', async () => {
  const h2 = new Hub(new Terms()), port = await new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
  const web = app(port, h2, r.token);
  await new Promise<void>((ok) => web.server.listen(port, '127.0.0.1', ok));
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie: `gyeoljae=${r.token}`, origin: `http://127.0.0.1:${port}` } });
  const v = await new Promise<{ view: { rows: unknown[] } }>((ok) => ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.ev === 'view') ok(m); }));
  assert.ok(v.view.rows.length > 0);
  ws.close(); web.close(); h2.stop(); h2.terms.close();
});

test('상주 프로세스가 답을 멈춰도 화면은 멈추지 않고 그렇다고 알린다', async () => {
  const p = await host(), before = hub.view.rows.length;
  process.kill(p, 'SIGSTOP');
  try {
    const t0 = Date.now();
    await hub.latest();
    assert.ok(Date.now() - t0 < 12_000, `${Date.now() - t0}ms`);
    assert.match(hub.view.error, /답하지 않습니다/);
    assert.equal(hub.view.rows.length, before, '못 읽었다고 세션이 사라진 것으로 보이지 않는다');
  } finally { process.kill(p, 'SIGCONT'); }
  await wait(async () => { await hub.latest(); return !hub.view.error; }, '되돌아옴');
});

test('상주 프로세스가 죽으면 몇 개가 끊겼는지 알리고, 같은 대화가 두 군데에 보이지 않는다', async () => {
  const t = await r.claude();
  await say(t, '오래 하는 일');
  await wait(() => row(t)?.state === 'working', '일함');
  const sid = row(t)!.sid;
  process.kill(await host(), 'SIGKILL');
  await wait(() => row(t)?.state === 'lost', '끊김');
  assert.ok(told.some((p) => /세션 \d+개가 끊겼습니다/.test(p.title)));
  await hub.revive(t);
  await wait(() => row(t)?.state === 'idle', '되살아남');
  await sleep(2500);
  await hub.latest();
  assert.deepEqual([row(t)!.sid, hub.view.closed.filter((c) => c.term === `other_${sid}`)], [sid, []]);
});

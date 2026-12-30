// 오르카에서 옮겨 올 때: 하던 말과 일이 사라지거나, 한 대화가 두 곳에서 돌지 않아야 한다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fakeOrca, leaf, split } from './fake-orca.ts';
import { rig } from './rig.ts';

const r = await rig(), { hub, terms, wait, row } = r, o = await fakeOrca(r);
const { sys } = await import('../src/live.ts'), { shell } = await import('../src/launch.ts'), { openInOrca, theirs } = await import('../src/orca.ts'), { stays } = await import('../src/desk.ts');
const folder = join(r.home, 'projects/가나'), other = join(r.home, 'projects/다라'), file = (sid: string) => join(r.home, '.claude/projects/x', `${sid}.jsonl`);
const T = (n: number) => `term_0000000${n}-0000-0000-0000-000000000000`;
/** 그 대화를 열고 있는 산 프로세스의 수 */
const count = (sid: string) => readdirSync(join(r.home, '.claude/sessions')).map((f) => JSON.parse(readFileSync(join(r.home, '.claude/sessions', f), 'utf8'))).filter((e) => e.sessionId === sid && sys.alive(e.pid)).length;
const closed = () => o.calls.filter((c) => c[1] === 'close').map((c) => c[3]);
const refused = async (key: string, sid: string, why: RegExp) => { await assert.rejects(hub.bring(key, sid), why); assert.deepEqual([count(sid), closed().length], [1, 0]); };
hub.start();
after(async () => { await r.close(); o.end(); });

o.write('tabsByWorktree', 'repo::/x', [{ id: 'a1', customTitle: '크롤러 작업', generatedTitle: 'Fix crawler' }, { id: 'b2', customTitle: null, generatedTitle: 'Fix login' }]);
o.write('tabsByWorktree', 'repo::/y', [{ id: 'c3', customTitle: ' 옛 대화 ' }]);
o.write('terminalLayoutsByTabId', 'a1', { root: split('vertical', leaf('11'), split('horizontal', leaf('12'), leaf('13')), 0.3) });
o.write('terminalLayoutsByTabId', 'c3', { root: leaf('31') });
// 오른쪽 칸을 먼저 띄우셨어도 목록에는 왼쪽부터 나온다
const two = await o.claude('a1:12', T(2), folder), one = await o.claude('a1:11', T(1), folder), off = await o.claude('9:9', '', other);
process.kill(off.pid, 'SIGKILL');
o.asleep('c3:31', off.sid, other);

test('떠 있는 것과 꺼져 있는 것을 오르카의 차례와 이름으로 보인다', async () => {
  const busy = await o.claude('b2:21', T(3), other, '로그인 화면의 오류를 고쳐 주세요');
  await busy.say('오래 걸리는 일');
  await wait(() => busy.status() === 'busy', '일함');
  // 그 칸에 다른 대화가 떠 있거나, 닫은 탭이거나, 다른 데 떠 있거나, Claude 가 아니다
  for (const [key, sid, agent] of [['a1:11', '옛것'], ['zz:1', '닫은 탭'], ['c3:32', two.sid], ['c3:33', '남', 'codex'], ['a1:14', '기록이-지워진-대화']] as const) o.asleep(key, sid, other, agent);
  assert.deepEqual((await hub.theirs()).map((t) => [t.key, t.status, t.name, t.own, t.folder, t.term]), [
    ['a1:11', 'idle', '크롤러 작업', '크롤러 작업', '~/projects/가나', T(1)], ['a1:12', 'idle', '크롤러 작업', '크롤러 작업', '~/projects/가나', T(2)],
    ['b2:21', 'busy', '로그인 화면의 오류를 고쳐 주세요', '', '~/projects/다라', T(3)], ['c3:31', 'off', '옛 대화', '옛 대화', '~/projects/다라', ''],
    // 고르시면 띄우지도 못하고 멈춘다. 왜 못 옮기는지 보이고 막는다
    ['a1:14', 'gone', '크롤러 작업', '크롤러 작업', '~/projects/다라', ''],
  ]);
  await assert.rejects(hub.bring('a1:14', '기록이-지워진-대화'), /대화 기록이 지워져/);
  assert.ok(!JSON.stringify(await hub.theirs()).includes('새면-안-됨'));
  await refused('b2:21', busy.sid, /일하는 중/);
  process.kill(busy.pid, 'SIGKILL');
});

test('쓰다 만 글이 있거나 화면을 못 읽거나 그사이 움직였으면 끄지 않는다', async () => {
  o.draft(T(1), '아직 안 보낸 말');
  await refused('a1:11', one.sid, /입력 칸에 글이 있습니다: 「아직 안 보낸 말」/);
  o.screens.set(T(1), { source: 'stream', tail: [] });
  await refused('a1:11', one.sid, /읽지 못해/);
  o.screens.set(T(1), { source: 'screen', tail: ['Showing detailed transcript'] });
  await refused('a1:11', one.sid, /입력 칸이 보이지 않습니다/);
  o.screens.clear();
  o.onRead = async () => { await one.say('천천히 하는 일'); await wait(() => one.status() === 'busy', '일을 시작함'); };
  await refused('a1:11', one.sid, /그사이 움직인/);
  o.onRead = async () => {};
  await wait(() => one.status() === 'idle', '쉼');
  await assert.rejects(hub.bring('a1:11', '다른-대화'), /그사이 바뀐/);
});

test('옮기면 저쪽은 꺼지고, 대화·이름·번호·추론 강도·나눈 칸이 그대로다', async () => {
  await one.say('/effort high');
  await one.say('강도를 올린 일');
  await wait(() => readFileSync(file(one.sid), 'utf8').includes('다 했습니다: 강도를'), '답함');
  await hub.latest();
  // 두 번 누르셔도 하나만 온다
  const [a, b] = await Promise.allSettled([hub.bring('a1:11', one.sid), hub.bring('a1:11', one.sid)]);
  assert.deepEqual([a.status === 'fulfilled' && a.value, b.status], [{ term: T(1), note: '', up: true, tick: 0 }, 'rejected']);
  assert.deepEqual([sys.alive(one.pid), count(one.sid), closed()], [false, 1, [T(1)]]);
  assert.deepEqual([row(T(1))?.name, row(T(1))?.named, row(T(1))?.folder, row(T(1))?.sid], ['크롤러 작업', true, '~/projects/가나', one.sid]);
  await hub.bring('a1:12', two.sid);
  assert.deepEqual(hub.tabs.tabs.map((t) => t.layout), [{ dir: 'row', at: 0.3, kids: [{ term: T(1) }, { term: T(2) }] }]);
  await hub.answer({ term: T(1), sid: one.sid, ids: [], text: '옮긴 뒤의 일' });
  await wait(() => readFileSync(file(one.sid), 'utf8').includes('다 했습니다: 옮긴'), '답함');
  assert.equal(JSON.parse(readFileSync(file(one.sid), 'utf8').trim().split('\n').at(-1)!).effort, 'high');
  // 「닫은 세션」에 또 올라가지 않는다
  assert.deepEqual([hub.view.closed, (await hub.theirs()).map((t) => t.key)], [[], ['c3:31', 'a1:14']]);
});

test('때를 정해 걸어 둔 예약은 옮겨도 이어지고 스스로 깨우기만 사라진다. 곧 울릴 것이 있으면 옮기지 않는다', async () => {
  const w = await o.claude('d4:47', T(7), folder), say = async (t: string) => { await w.say(t); await wait(() => readFileSync(file(w.sid), 'utf8').includes(`다 했습니다: ${t}`) && w.status() === 'idle', t); };
  await say('예약 0.5');
  await assert.rejects(hub.bring('d4:47', w.sid), /곧 울릴 때라 옮기지 않았습니다/);
  assert.ok(sys.alive(w.pid));
  for (const t of ['예약 거둬', '예약 90', '깨우기 30']) await say(t);
  const t = (await hub.theirs()).find((x) => x.sid === w.sid)!, [wakeup, set] = t.wakes;
  assert.deepEqual([t.status, t.wakes.length, ...[wakeup, set].map((x) => [x.tick, Math.round((x.at - Date.now()) / 60_000)])], ['idle', 2, [true, 30], [false, 90]]);
  const { term, up, tick } = await hub.bring(t.key, w.sid);
  assert.deepEqual([up, tick], [true, wakeup.at], '무엇이 끊겼는지 말한다');
  await wait(() => row(term)?.state === 'idle' && row(term)!.wakes.length > 0 && hub.board.cards.find((c) => c.terminal === term)?.lane === '끝남', '이어 띄움');
  assert.deepEqual(row(term)!.wakes, [set]);
  // 물음도 도는 일도 없지만, 한꺼번에 정리하실 때도 묻지 않고 닫지는 않는다. 다른 세션도 닫지 못한다
  const a = await hub.close(term, false, true);
  assert.deepEqual([a?.wakes, a?.working, a?.asks], [[set], false, []]);
  assert.match(stays(hub.desk.row(term)), /^그 세션이 걸어 둔 예약이 1개 남아 있고 닫으면 울리지 않습니다\(다음 \d/);
  await hub.close(term, true);
  hub.tabs.take(term);
});

test('살피는 사이에 끝난 세션이 있어도 목록은 열리고, 읽지 못한 것은 오류로 알린다', async () => {
  const l = { pid: spawnSync('true').pid, sid: '막 끝난 대화', cwd: folder, name: '', status: 'idle' as const, waitingFor: '', odd: '', since: 0, born: 0, term: '' }, { run } = sys;
  assert.ok((await theirs([l])).every((t) => t.sid !== l.sid));
  sys.run = async () => { throw new Error('시간이 지남'); };
  try { await assert.rejects(theirs([{ ...l, pid: process.pid }]), /시간이 지남/); } finally { sys.run = run; }
});

test('꺼져 있던 대화도 옮기면 오르카의 칸을 닫는다. 거기서 다시 여시면 두 곳에서 돈다', async () => {
  const { term, up, note } = await hub.bring('c3:31', off.sid);
  assert.deepEqual([up, note, row(term)?.name, count(off.sid), closed().at(-1)], [true, '', '옛 대화', 1, 'term_asleep-c3-31']);
  assert.deepEqual((await hub.theirs()).map((t) => t.key), ['a1:14']);
  // 그 칸의 셸에서 다른 일을 하고 계실 수 있다. 닫지 않고 알린다
  const shut = await o.claude('9:8', '', other), was = closed().length;
  process.kill(shut.pid, 'SIGKILL');
  await wait(() => !sys.alive(shut.pid), '꺼짐');
  o.write('tabsByWorktree', 'repo::/z', [{ id: 'f6', customTitle: '셸이 산 칸' }]);
  o.asleep('f6:61', shut.sid, other, 'claude', true);
  assert.match((await hub.bring('f6:61', shut.sid)).note, /닫지 못했습니다.*그 칸을 닫아 주세요/);
  assert.equal(closed().length, was);
});

test('여기서 뜨지 않으면 오르카의 칸을 닫지 않고, 못 띄웠으면 「닫은 세션」에 남긴다', async () => {
  const x = await o.claude('d4:41', T(4), folder), y = await o.claude('d4:42', T(5), folder), bare = shell.claude, { open } = terms, up = sys.upFor, was = closed().length;
  [shell.claude, sys.upFor] = ['true', 800];
  const { note, ...rest } = await hub.bring('d4:41', x.sid);
  assert.deepEqual(rest, { term: T(4), up: false, tick: 0 });
  assert.match(note, /^여기서 뜨지 않았습니다\. 오르카의 칸은 그대로 두었습니다\. .*직접 닫아 주세요/);
  [shell.claude, sys.upFor] = [bare, up];
  terms.open = async () => { throw new Error('자리가 없음'); };
  await assert.rejects(hub.bring('d4:42', y.sid), /오르카에서는 껐는데 여기서 띄우지 못했습니다\(자리가 없음\)/);
  terms.open = open;
  await hub.latest();
  assert.deepEqual([closed().length - was, hub.tabs.closed.map((c) => [c.term, c.sid])], [0, [[`other_${y.sid}`, y.sid]]]);
  const again = await hub.reopen(`other_${y.sid}`);
  await wait(() => row(again!.term)?.state === 'idle' && count(y.sid) === 1, '되살아남');
});

test('오르카의 칸을 닫지 못하면 닫아 달라고 알린다', async () => {
  const z = await o.claude('e5:51', T(6), folder);
  o.closes = false;
  assert.match((await hub.bring('e5:51', z.sid)).note, /닫지 못했습니다/);
  o.closes = true;
});

test('오르카 칸을 못 찾거나 열렸는지 모르면 열었다고 하지 않는다', async () => {
  const key = '0000-aa:1111-bb', calls: string[][] = [], run = sys.run;
  const orca = (env: string, address: string | undefined, sw: object) => { sys.run = async (cmd, args) => { calls.push([cmd, ...args]); return cmd === 'ps' ? `1 claude ${env} SECRET=zebra` : args[0] === 'worktree' ? JSON.stringify({ result: { worktrees: [{ agents: [{ paneKey: key, address }] }] } }) : JSON.stringify(sw); }; };
  orca('', 't1', { ok: true });
  assert.equal(await openInOrca(1), false);
  orca(`ORCA_PANE_KEY=${key}`, undefined, { ok: true });
  assert.equal(await openInOrca(1), false);
  orca(`ORCA_PANE_KEY=${key}`, 't1', { ok: true, result: { focus: { navigated: false } } });
  assert.equal(await openInOrca(1), false);
  assert.ok(!calls.some((c) => c[0] === 'open'), '실패했으면 창을 앞으로 가져오지 않는다');
  orca(`ORCA_PANE_KEY=${key}`, 't1', { ok: true });
  assert.equal(await openInOrca(1), true);
  sys.run = run;
});

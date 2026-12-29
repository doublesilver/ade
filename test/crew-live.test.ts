// 정품이 없는 맥에서 /team 이 하는 일을 끝까지 돌려 본다: 진짜 상주 터미널에 가짜 Claude 워커 둘을 띄우고, 워커가 스스로 orca 를 불러 보고한다.
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { rig } from './rig.ts';
import { caller, repo } from './room.ts';

const r = await rig(), { hub, wait, row } = r, { serveCli } = await import('../src/cli.ts');
const sock = join(r.home, 'state', 'cli.sock');
hub.start();
let server = await serveCli(sock, hub.desk, { watchMs: 500 });
const folder = repo(join(r.home, 'projects', 'shop')), boss = await r.claude(folder);
const { start, orca, json, kill } = caller({ cwd: folder, from: boss, env: { ADE_SOCK: sock, ADE_REAL_ORCA: '/nonexistent' } });
after(async () => { kill(); server.close(); await r.close(); });
const O = 'orchestration', ok = async (args: string[]) => { const v = await json(args); assert.ok(v.ok, JSON.stringify(v.error)); return v.result; };

test('워커 둘 → 일 → 보고 → 할 일이 끝남 → 닫기. 사이에 서버를 껐다 켠다', { timeout: 90_000 }, async () => {
  assert.ok((await ok(['agent', 'installed', '--environment', 'local'])).agents.some((a: { id: string }) => a.id === 'claude'));
  const spec = join(r.home, 'spec.md');
  writeFileSync(spec, '여러 줄로 된 일\n천천히 하고 보고까지 하십시오. "따옴표"와 $HOME');
  const { runId } = await ok([O, 'run-create', '--objective', '둘이 나눠 하기']);
  const [a, b] = await Promise.all([ok([O, 'worker-start', '--environment', 'local', '--worktree', 'current', '--spec-file', spec, '--agent', 'claude', '--task-title', '하나']), ok([O, 'worker-start', '--environment', 'local', '--worktree', 'new-child', '--name', 'two', '--spec-file', spec, '--agent', 'claude', '--task-title', '둘'])]);
  assert.deepEqual([a.state, b.state, a.runId, b.runId], ['ready', 'ready', runId, runId]);
  assert.ok(hub.view.rows.some((x) => x.term === a.terminal && x.name === '하나'), '은석님 목록에 할 일 이름으로 보인다');
  server.close();
  server = await serveCli(sock, hub.desk, { watchMs: 500 });
  const list = async () => (await ok([O, 'task-list', '--environment', 'local', '--run', runId])).tasks as { title: string; status: string }[];
  await wait(async () => (await list()).every((x) => x.status === 'completed'), '두 할 일이 끝남', 30_000).catch(async (e) => { throw new Error(`${e.message}\n${await r.terms.text(a.terminal, 40)}`); });
  const got = server.mail.history(boss, 9).filter((m) => m.type === 'worker_done').map((m) => m.body).sort();
  assert.deepEqual(got, [`여기서 했습니다: ${folder}`, `여기서 했습니다: ${join(r.home, 'orca/workspaces/shop/two')}`].sort(), '저마다 제 폴더에서 돌았다');
  await wait(() => server.mail.unread(boss).length === 0 || r.terms.text(boss, 30).then((s) => s.includes('orchestration message')), '지휘한 세션에 알림이 닿음', 15_000);
  const read = await orca([O, 'worker-read', '--dispatch', a.dispatchId]);
  assert.match(read.out, /했습니다/);
  for (const d of [a, b]) {
    await wait(() => row(d.terminal)?.state === 'idle', '워커가 쉼');
    assert.equal((await ok([O, 'worker-release', '--dispatch', d.dispatchId])).state, 'released');
    assert.equal(row(d.terminal), undefined);
  }
  const workers = (await ok([O, 'worker-list', '--environment', 'local', '--run', runId])).workers;
  assert.deepEqual(workers.map((w: { state: string; terminalState: string }) => [w.state, w.terminalState]), [['succeeded', 'released'], ['succeeded', 'released']]);
  assert.equal((await json(['worktree', 'rm', '--worktree', `path:${b.workspace}`])).ok, true);
});

test('앱을 꺼 두셨어도 물음으로 끝난 워커의 칸은 남기고, 물음이 없으면 닫는다', { timeout: 90_000 }, async () => {
  const { deps } = await import('../src/cards.ts'), start = () => ok([O, 'worker-start', '--worktree', 'current', '--spec', '한 줄 고치고 보고까지']);
  deps.seen = () => false;
  try {
    const [a, b] = await Promise.all([start(), start()]);
    await wait(async () => (await Promise.all([a, b].map((d) => ok([O, 'worker-show', '--dispatch', d.dispatchId])))).every((d) => d.state === 'succeeded') && [a, b].every((d) => row(d.terminal)?.state === 'idle'), '둘 다 보고함', 30_000);
    for (const [d, text] of [[a, '하나 더 하고 물어봐'], [b, '하나 더 하고 알려줘']] as const) await ok(['terminal', 'send', '--terminal', d.terminal, '--text', text, '--enter']);
    await wait(() => row(a.terminal)?.maybe && [a, b].every((d) => row(d.terminal)?.state === 'idle' && row(d.terminal)!.unsure), '읽지 못한 보고 둘');
    assert.equal(row(a.terminal)!.asks, 0);
    const [x, y] = await Promise.all([a, b].map((d) => ok([O, 'worker-release', '--dispatch', d.dispatchId])));
    assert.deepEqual([x.state, x.reason, y.state], ['retained', '은석님의 답을 기다리는 것이 있습니다', 'released']);
    assert.deepEqual([row(a.terminal)?.asks, row(b.terminal)], [2, undefined]);
    await hub.close(a.terminal, true);
  } finally { deps.seen = () => true; }
});

test('보고가 읽히기를 기다리는 사이에 부른 명령이 끊기면 워커의 칸을 닫지 않는다', { timeout: 60_000 }, async () => {
  const { deps } = await import('../src/cards.ts'), { ask } = deps, d = await ok([O, 'worker-start', '--worktree', 'current', '--spec', '한 줄 고치고 보고까지']), frees: (() => void)[] = [];
  await wait(async () => (await ok([O, 'worker-show', '--dispatch', d.dispatchId])).state === 'succeeded' && row(d.terminal)?.state === 'idle', '보고함', 30_000);
  Object.assign(deps, { seen: () => false, ask: (text: string) => new Promise((go) => { frees.push(() => go(ask(text))); }) });
  // 앞 시험의 워커와 글이 같으면 이미 읽은 것이 된다
  r.write('reply.txt', '이것까지 했습니다.');
  try {
    await ok(['terminal', 'send', '--terminal', d.terminal, '--text', '하나 더 하고 알려줘', '--enter']);
    await wait(() => row(d.terminal)?.state === 'idle' && row(d.terminal)!.unsure, '읽지 못한 보고');
    const release = start([O, 'worker-release', '--dispatch', d.dispatchId]);
    await wait(() => frees.length, '읽기 시작함', 20_000);
    release.child.kill('SIGKILL');
    await release.done;
    for (const f of frees) f();
    await wait(() => row(d.terminal)?.unsure === false, '읽음');
    await new Promise((go) => setTimeout(go, 1000));
    assert.ok(row(d.terminal), '물음이 없어도, 부른 쪽이 없으면 닫지 않는다');
  } finally { Object.assign(deps, { seen: () => true, ask }); rmSync(join(r.home, 'reply.txt')); }
  assert.equal((await ok([O, 'worker-release', '--dispatch', d.dispatchId])).state, 'released');
});

test('은석님이 워커의 칸을 닫으시면 지휘한 세션이 안다', { timeout: 60_000 }, async () => {
  const w = await ok([O, 'worker-start', '--worktree', 'current', '--spec', '오래 하는 일']);
  assert.equal((await json(['terminal', 'close', '--terminal', w.terminal])).error.code, 'terminal_busy');
  await wait(() => row(w.terminal)?.state === 'working', '일하는 중');
  await hub.close(w.terminal, true);
  await wait(() => server.mail.history(boss, 20).some((m) => m.type === 'escalation' && m.payload?.includes(w.dispatchId)), '알림 편지', 20_000);
  assert.equal((await ok([O, 'worker-show', '--dispatch', w.dispatchId])).state, 'failed');
});

test('터미널: 열고 치고 나누고 기다리고 닫는다(orca-cockpit 이 하는 일)', { timeout: 60_000 }, async () => {
  const id = (await ok(['terminal', 'create', '--worktree', 'active', '--title', '🤖 Agent'])).terminal.handle;
  await ok(['terminal', 'send', '--terminal', id, '--text', 'echo "결과 $((6*7))"', '--enter']);
  await wait(async () => (await ok(['terminal', 'read', '--terminal', id])).terminal.tail.join('\n').includes('결과 42'), '셸이 실행함');
  const right = (await ok(['terminal', 'split', '--terminal', id, '--direction', 'vertical'])).split;
  await ok(['terminal', 'split', '--terminal', id, '--direction', 'horizontal']);
  assert.equal(hub.tabs.tabOf(id)?.id, right.tabId);
  assert.equal((await orca(['terminal', 'wait', '--terminal', id, '--for', 'tui-idle', '--timeout-ms', '9000'])).code, 0);
  await ok(['terminal', 'close', '--terminal', id, '--tab']);
  assert.equal(row(right.handle), undefined);
});

test('봇: 목록에 보이고, 꺼져 있는 봇에게 말을 걸면 띄워서 전한다', { timeout: 60_000 }, async () => {
  const { createBot } = await import('../src/bots.ts');
  createBot('응석', '보내 주신 링크를 읽는 봇');
  assert.deepEqual((await ok(['bot', 'list'])).bots.map((b: { name: string; specialty: string; chats: object }) => [b.name, b.specialty, b.chats]), [['응석', '보내 주신 링크를 읽는 봇', { count: 0, home: false }]]);
  assert.equal(hub.view.rows.some((x) => x.bot), false);
  await ok([O, 'send', '--to', 'bot:응석', '--subject', '안부', '--body', '잘 지내십니까']);
  const at = hub.view.rows.find((x) => x.bot === '응석')!.term;
  await wait(() => row(at)?.state === 'idle' && r.terms.text(at, 40).then((t) => t.includes('orchestration message')), '봇이 떠서 알림을 받음', 25_000);
  assert.deepEqual(server.mail.history(at, 5).map((m) => [m.subject, m.body]), [['안부', '잘 지내십니까']]);
  // 이미 떠 있으면 같은 칸으로 간다
  await ok([O, 'send', '--to', 'bot:응석', '--subject', '하나 더', '--body', '글']);
  assert.equal(hub.view.rows.filter((x) => x.bot).length, 1);
  assert.equal(server.mail.history(at, 5).length, 2);
  assert.equal((await json([O, 'send', '--to', 'bot:없음', '--subject', '글', '--body', '글'])).error.code, 'bot_not_found');
  assert.equal((await json(['bot', 'chats', '--bot', '없음'])).error.code, 'bot_not_found');
  assert.match((await orca(['bot', 'create'])).err, /봇 자리에서/);
});

const done = (w: { dispatchId: string; terminal: string }) => wait(async () => (await ok([O, 'worker-show', '--dispatch', w.dispatchId])).state === 'succeeded' && row(w.terminal)?.state === 'idle', '보고하고 쉼', 20_000);

test('닫으신 워커를 되살리시면 같은 번호로 돌아와, 하던 일을 잇고 보고한다', { timeout: 60_000 }, async () => {
  const w = await ok([O, 'worker-start', '--worktree', 'current', '--spec', '오래 하는 일']), state = async () => (await ok([O, 'worker-show', '--dispatch', w.dispatchId])).state;
  await wait(() => row(w.terminal)?.state === 'working', '일하는 중');
  await hub.close(w.terminal, true);
  await wait(async () => await state() === 'failed', '꺼진 것으로 적힘', 20_000);
  assert.equal((await hub.reopen(w.terminal))?.term, w.terminal);
  await wait(() => row(w.terminal)?.state === 'idle', '되살아남', 20_000);
  await wait(async () => await state() === 'ready', '하던 일을 이음', 10_000);
  // 되살리신 칸을 지휘한 세션이 도로 닫지 않는다
  assert.equal((await json([O, 'worker-stop', '--dispatch', w.dispatchId])).error.code, 'worker_in_use');
  const said = await json([O, 'send', '--type', 'worker_done', '--subject', '끝', '--body', '이어서 했습니다', '--task-id', w.taskId, '--dispatch-id', w.dispatchId], { from: w.terminal });
  assert.equal(said.result?.lifecycle, 'completed', JSON.stringify(said));
  assert.equal((await ok([O, 'worker-release', '--dispatch', w.dispatchId])).state, 'retained');
  await hub.close(w.terminal, true);
});

test('은석님이 쓰시던 칸은 앱을 껐다 켜도 닫지 않는다', { timeout: 90_000 }, async () => {
  const { Hub } = await import('../src/hub.ts'), { Terms } = await import('../src/terms.ts'), type = async (t: string, d: string) => { hub.touch(t, d); await r.terms.type(t, d); };
  const [w, v] = await Promise.all([1, 2].map(() => ok([O, 'worker-start', '--worktree', 'current', '--spec', '보고까지 하십시오']))), shell = (await ok(['terminal', 'create', '--title', '셸'])).terminal.handle;
  await done(w);
  await done(v);
  // 하나는 쓰다 마셨고, 하나는 카드로 답하셨다
  await type(w.terminal, '여기');
  await type(w.terminal, ' 이어서');
  assert.equal((await hub.answer({ term: v.terminal, sid: row(v.terminal)!.sid, ids: [], text: '하나 더 해 주세요' })).how, 'sent');
  await wait(() => row(v.terminal)?.state === 'idle', '답을 받고 쉼');
  await type(shell, 'psql -c "긴 질의');
  server.close();
  hub.stop();
  const terms = new Terms(), next = new Hub(terms);
  next.start();
  await next.first();
  server = await serveCli(sock, next.desk, { watchMs: 500 });
  try {
    for (const d of [w, v]) assert.equal((await ok([O, 'worker-release', '--dispatch', d.dispatchId])).state, 'retained');
    assert.equal((await json(['terminal', 'close', '--terminal', shell])).error.code, 'terminal_busy');
    assert.deepEqual((await next.desk.list()).filter((t) => [w.terminal, shell].includes(t.id)).map((t) => t.half), [true, true]);
  } finally { next.stop(); terms.close(); }
});

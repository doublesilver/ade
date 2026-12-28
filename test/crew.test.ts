// 워커 지휘의 상태와 거절. 책상은 가짜다. 진짜 터미널과 (가짜) Claude 로 도는 것은 crew-live.test.ts 에 있다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { paths } from '../src/agents.ts';
import { RELAYED } from '../src/words.ts';
import { A, B, git, repo, stage } from './room.ts';

type Stage = Awaited<ReturnType<typeof stage>>;
const O = 'orchestration', start = (s: Stage, more: string[], o = {}) => s.ok([O, 'worker-start', '--worktree', 'current', ...more], o);
const done = (d: { dispatchId: string; taskId: string }, more: string[] = []) => [O, 'send', '--type', 'worker_done', '--subject', '끝', '--body', '했습니다', '--task-id', d.taskId, '--dispatch-id', d.dispatchId, ...more];
const status = async (s: Stage, run: string) => Object.fromEntries((await s.ok([O, 'task-list', '--run', run])).tasks.map((t: { title: string; status: string }) => [t.title, t.status]));

test('맡기고, 보고를 받고, 닫는다. 앱을 껐다 켜도 그대로다', async (t) => {
  const s = await stage(t);
  const w = await start(s, ['--spec', '로그인 화면을 고치십시오\n$(touch x)', '--model', 'opus', '--effort', 'high']);
  assert.deepEqual([w.state, w.agent, w.model, w.runCreated, w.workspace], ['ready', 'claude', 'opus', true, s.dir]);
  const { line, title } = s.seen.opened[0], file = /cat '([^']+)'/.exec(line!)![1], brief = readFileSync(file, 'utf8');
  assert.match(line!, /^CCR_CHROME=0 \S+ --model 'opus' --effort high "\$\(cat '/);
  assert.equal(title, '로그인 화면을 고치십시오');
  assert.match(brief, RELAYED, '지시서가 은석님 말씀으로 읽히지 않는다');
  assert.ok(brief.includes(w.taskId) && brief.includes(w.dispatchId) && brief.endsWith('$(touch x)'));
  assert.equal((await s.ok([O, 'brief'], { from: w.terminal })).preamble, brief);
  await s.ok([O, 'task-update', '--note', '반쯤 했습니다'], { from: w.terminal });
  assert.equal((await s.ok([O, 'task-list'])).tasks[0].note, '반쯤 했습니다');
  assert.equal(await s.code([O, 'worker-release', '--dispatch', w.dispatchId]), 'dispatch_not_settled');
  await s.restart();

  const r = await s.ok(done(w, ['--outcome', 'succeeded', '--files-modified', 'a.ts,b.ts']), { from: w.terminal });
  assert.equal(r.lifecycle, 'completed');
  const [m] = (await s.ok([O, 'check'])).messages;
  assert.deepEqual([m.type, m.from, m.payload.dispatchId, m.payload.filesModified], ['worker_done', w.terminal, w.dispatchId, ['a.ts', 'b.ts']]);
  await s.restart();
  assert.deepEqual(await status(s, w.runId), { '로그인 화면을 고치십시오': 'completed' });
  assert.equal(existsSync(file), false, '끝난 지시서는 치운다');
  const show = await s.ok([O, 'worker-show', '--dispatch', w.dispatchId]);
  assert.deepEqual([show.state, show.terminalState, show.lastReport.body], ['succeeded', 'reusable', '했습니다']);
  assert.deepEqual(s.seen.closed, [], '앱이 스스로 닫지 않는다');
  assert.equal((await s.ok([O, 'worker-release', '--dispatch', w.dispatchId])).state, 'released');
  assert.equal((await s.ok([O, 'worker-release', '--dispatch', w.dispatchId])).state, 'already_released');
  assert.deepEqual(s.seen.closed, [w.terminal]);
});

test('보고는 한 번만, 맡은 터미널에서만 받는다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), code = (args: string[], from: string) => s.code(args, { from });
  assert.equal(await code(done(w), B), 'dispatch_sender_mismatch');
  assert.equal(await code(done({ ...w, taskId: 'task_other' }), w.terminal), 'invalid_argument');
  assert.equal(await code([O, 'send', '--type', 'worker_done', '--subject', '끝'], w.terminal), 'invalid_argument', '본문이 없다');
  assert.equal(await code(done(w, ['--outcome', 'maybe']), w.terminal), 'invalid_argument');
  assert.equal(s.mail().history(A, 9).length, 0, '거절한 보고는 편지로도 남지 않는다');
  assert.equal(await code(done(w, ['--outcome', 'failed']), w.terminal), '');
  assert.deepEqual(await status(s, w.runId), { x: 'failed' });
  assert.equal(await code(done(w), w.terminal), 'dispatch_already_settled');
  assert.deepEqual([await status(s, w.runId), s.mail().history(A, 9).length], [{ x: 'failed' }, 1]);
  // 정품에서 시작한 일의 번호면 우리가 적을 것이 없다. 편지로는 전한다
  assert.equal(await code([...done({ dispatchId: 'ctx_orca', taskId: 'task_orca' }), '--to', A], B), '');
});

test('끝난 워커에게 더 시키면 같은 칸의 새 할 일이 되고, 닫은 뒤에는 거절한다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), more = [O, 'send', '--to', `dispatch:${w.dispatchId}`, '--subject', '보완', '--body', '시험도 더하십시오'], as = { from: w.terminal };
  await s.ok(done(w), as);
  assert.equal((await s.ok(more, { from: B })).lifecycle, undefined, '남이 보낸 것은 그냥 편지다');
  const n = await s.ok(more);
  assert.equal(n.lifecycle, 'follow_up');
  assert.deepEqual(await status(s, w.runId), { x: 'completed', 보완: 'dispatched' });
  assert.match((await s.ok([O, 'check'], as)).messages[1].body, new RegExp(`--dispatch-id ${n.dispatchId}`));
  await s.ok(done(n), as);
  assert.deepEqual([await status(s, w.runId), s.seen.opened.length], [{ x: 'completed', 보완: 'completed' }, 1]);
  await s.ok([O, 'worker-release', '--dispatch', n.dispatchId]);
  assert.equal(await s.code(more), 'dispatch_inactive');
});

test('남의 묶음은 읽을 수만 있다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), as = { from: B };
  const refused = [['task-update', '--id', w.taskId, '--status', 'completed'], ['task-update', '--id', w.taskId, '--note', 'x'], ['task-create', '--spec', 'y', '--run', w.runId], ['worker-stop', '--dispatch', w.dispatchId], ['worker-release', '--dispatch', w.dispatchId], ['worker-abandon', '--dispatch', w.dispatchId], ['gate-create', '--task', w.taskId, '--question', 'q'], ['reset', '--all', '--run', w.runId], ['worker-start', '--spec', 'y', '--worktree', 'current', '--run', w.runId]];
  for (const args of refused) assert.equal(await s.code([O, ...args], as), 'run_not_owned', args.join(' '));
  assert.equal(await s.code([O, 'task-update', '--id', w.taskId, '--status', 'completed'], { from: w.terminal }), 'run_not_owned', '워커는 제 할 일의 상태를 직접 바꾸지 못한다');
  assert.equal((await s.ok([O, 'task-list', '--run', w.runId], as)).tasks.length, 1);
  assert.equal(await s.code([O, 'run-use', w.runId], as), 'run_in_use');
  assert.equal(await s.code([O, 'run-use', w.runId], { from: w.terminal }), 'run_not_allowed', '워커가 자기에게 일을 맡긴 묶음을 쥘 수 없다');
  assert.equal(await s.code([O, 'reset', '--all'], as), 'run_required');
  // 지휘하던 세션이 끝나면 이어받는다. 보고도 새 지휘자에게 간다
  await s.ok(['terminal', 'list']);
  s.terms.splice(0, 1);
  await s.ok([O, 'run-use', w.runId], as);
  await s.ok(done(w), { from: w.terminal });
  assert.equal((await s.ok([O, 'check'], as)).messages[0].type, 'worker_done');
});

test('앞의 일이 끝나야 다음 일을 시작할 수 있고, 결정문이 걸리면 멈춘다', async (t) => {
  const s = await stage(t);
  await s.ok([O, 'run-create', '--objective', '두 단계']);
  const one = (await s.ok([O, 'task-create', '--spec', '조사', '--task-title', '조사'])).taskId, two = await s.ok([O, 'task-create', '--spec', '구현', '--deps', one]);
  assert.equal(two.status, 'pending');
  assert.equal(await s.code([O, 'worker-start', '--task', two.taskId, '--worktree', 'current']), 'task_not_startable');
  const w = await start(s, ['--task', one]);
  assert.equal(await s.code([O, 'worker-start', '--task', one, '--worktree', 'current']), 'task_not_startable', '같은 일을 둘이 하지 않는다');
  assert.equal(await s.code([O, 'task-update', '--id', one, '--status', 'completed']), 'task_not_startable', '일하는 중인 것을 끝났다고 적지 않는다');
  await s.ok(done(w), { from: w.terminal });
  assert.deepEqual((await s.ok([O, 'task-list', '--ready'])).tasks.map((x: { id: string }) => x.id), [two.taskId]);
  const g = await s.ok([O, 'gate-create', '--task', two.taskId, '--question', '어느 쪽으로 할까요?', '--options', 'A,B']);
  assert.equal(await s.code([O, 'worker-start', '--task', two.taskId, '--worktree', 'current']), 'task_not_startable');
  assert.deepEqual((await s.ok([O, 'gate-list'])).gates[0].options, ['A', 'B']);
  await s.ok([O, 'gate-resolve', '--id', g.gateId, '--resolution', 'A']);
  assert.equal(await s.code([O, 'gate-resolve', '--id', g.gateId, '--resolution', 'B']), 'gate_already_resolved');
  assert.equal((await start(s, ['--task', two.taskId])).state, 'ready');
  assert.equal(await s.code([O, 'reset', '--all']), 'run_active');
});

test('워커가 묻고, 맡긴 세션이 답한다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), as = { from: w.terminal };
  const q = await s.ok([O, 'ask', '--question', 'A 로 할까요?', '--options', 'A,B'], as);
  assert.equal(q.pending, true);
  const [m] = (await s.ok([O, 'check', '--run', w.runId])).messages;
  assert.deepEqual([m.type, m.from, m.payload.options, m.payload.dispatchId], ['question', w.terminal, ['A', 'B'], w.dispatchId]);
  const waits = s.orca([O, 'ask', '--resume', q.messageId, '--timeout-ms', '9000', '--json'], as);
  setTimeout(() => void s.orca([O, 'reply', '--id', m.id, '--body', 'A']), 500);
  assert.deepEqual(JSON.parse((await waits).out).result, { answer: 'A', messageId: q.messageId });
  const late = await s.orca([O, 'ask', '--question', '또?', '--wait', '--timeout-ms', '300', '--json'], as), err = JSON.parse(late.out);
  assert.deepEqual([late.code, err.ok, err.error.code], [1, false, 'ask_timeout']);
  assert.match(late.err, new RegExp(`--resume ${err.result.messageId}`));
  assert.equal(await s.code([O, 'ask', '--resume', q.messageId], { from: B }), 'message_not_found', '남이 물은 것의 답은 못 본다');
  // 지휘한 쪽은 맡김 번호로 말을 건다
  await s.ok([O, 'send', '--to', `dispatch:${w.dispatchId}`, '--subject', '하나 더']);
  assert.equal((await s.ok([O, 'check'], as)).messages[0].subject, '하나 더');
});

test('한 묶음에서 여덟, 이어 띄우기는 네 단계까지다', async (t) => {
  const s = await stage(t);
  let from = A;
  for (let i = 0; i < 4; i++) from = (await start(s, ['--spec', `${i}단계`], { from })).terminal;
  assert.equal(await s.code([O, 'worker-start', '--worktree', 'current', '--spec', 'x'], { from }), 'nested_worker_depth_exceeded');
  for (let i = 1; i < 8; i++) await start(s, ['--spec', `${i}`]);
  assert.equal(await s.code([O, 'worker-start', '--worktree', 'current', '--spec', 'x']), 'too_many_workers');
});

test('띄우지 못했거나 보고 없이 꺼지면 다시 맡길 수 있고, 세 번이면 멈춘다', async (t) => {
  const s = await stage(t);
  s.seen.fail = '폴더를 열 수 없습니다';
  const bad = await s.orca([O, 'worker-start', '--worktree', 'current', '--spec', 'x', '--json']), r = JSON.parse(bad.out);
  assert.deepEqual([bad.code, r.error.code, r.result.state], [1, 'start_failed', 'failed']);
  s.seen.fail = '';
  const { taskId } = r.result, retry = (of: string) => s.json([O, 'worker-start', '--worktree', 'current', '--task', taskId, '--retry-of', of]);
  const two = (await retry(r.result.dispatchId)).result;
  // 은석님이 앱에서 닫으셨거나 프로세스가 죽은 것
  s.terms.splice(s.terms.findIndex((x) => x.id === two.terminal), 1);
  s.seen.sure = false;
  s.crew().db.exec('update dispatches set created_at=created_at-60000');
  await s.crew().tick();
  assert.equal((await s.ok([O, 'worker-show', '--dispatch', two.dispatchId])).state, 'ready', '목록을 못 읽은 것을 꺼졌다고 하지 않는다');
  s.seen.sure = true;
  await s.crew().tick();
  await s.crew().tick();
  const mails = (await s.ok([O, 'check'])).messages;
  assert.deepEqual(mails.map((m: { type: string }) => m.type), ['escalation'], '한 번만 알린다');
  assert.match(mails[0].body, new RegExp(`--retry-of ${two.dispatchId}`));
  assert.equal(await s.code([O, 'worker-start', '--worktree', 'current', '--task', taskId, '--retry-of', r.result.dispatchId]), 'invalid_argument', '가장 최근 시도만 잇는다');
  const three = (await retry(two.dispatchId)).result;
  s.seen.rows.set(three.terminal, { state: 'cut', line: '맥이 꺼져 끊겼습니다' });
  s.crew().db.exec('update dispatches set created_at=created_at-60000');
  await s.crew().tick();
  await s.crew().tick();
  assert.deepEqual([(await s.ok([O, 'check'])).messages.length, (await s.ok([O, 'worker-show', '--dispatch', three.dispatchId])).state], [1, 'ready'], '되살릴 수 있는 것은 실패로 적지 않고 한 번 알린다');
  s.terms.splice(s.terms.findIndex((x) => x.id === three.terminal), 1);
  await s.crew().tick();
  assert.deepEqual(await status(s, r.result.runId), { x: 'failed' });
  assert.equal((await retry(three.dispatchId)).error.code, 'circuit_broken');
});

test('멈추기와 거두기: 은석님이 손대신 칸은 닫지 않는다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), v = await start(s, ['--spec', 'y']), term = (id: string) => s.terms.find((x) => x.id === id)!;
  assert.equal(await s.code(['terminal', 'close', '--terminal', w.terminal]), 'terminal_busy', '워커는 terminal close 로 닫지 않는다');
  term(w.terminal).keyed = Date.now() + 1000;
  assert.equal(await s.code([O, 'worker-stop', '--dispatch', w.dispatchId]), 'worker_in_use');
  assert.equal((await s.ok([O, 'worker-abandon', '--dispatch', w.dispatchId])).state, 'abandoned');
  assert.deepEqual(s.seen.closed, []);
  assert.equal((await s.ok([O, 'worker-release', '--dispatch', w.dispatchId])).state, 'retained');
  assert.equal((await s.ok([O, 'worker-stop', '--dispatch', v.dispatchId])).state, 'stopped');
  assert.deepEqual([s.seen.closed, await status(s, w.runId)], [[v.terminal], { x: 'blocked', y: 'blocked' }]);
  assert.equal(await s.code([O, 'worker-stop', '--dispatch', v.dispatchId]), 'dispatch_already_settled');
  assert.equal(await s.code(done(v), { from: A }), 'dispatch_sender_mismatch');
  assert.deepEqual((await s.ok([O, 'reset', '--all'])).removed.tasks, 2);
  assert.equal((await s.ok([O, 'task-list'])).tasks.length, 0);
});

test('새 작업 폴더에서 띄운다. 거절당한 일은 폴더를 남기지 않는다', async (t) => {
  const s = await stage(t), main = repo(join(s.dir, 'projects', 'shop')), o = { cwd: main }, child = [O, 'worker-start', '--worktree', 'new-child', '--name', 'fix'];
  const w = await s.ok([...child, '--spec', 'x'], o);
  assert.deepEqual([w.workspace, s.seen.opened[0].folder], [join(s.dir, 'orca/workspaces/shop/fix'), join(s.dir, 'orca/workspaces/shop/fix')]);
  assert.equal(await s.code([...child, '--task', w.taskId], o), 'task_not_startable');
  assert.equal(await s.code([...child, '--spec', 'x', '--model', "a'b"], o), 'invalid_argument');
  assert.equal(git(main, 'worktree', 'list').split('\n').length, 2);
  assert.equal(await s.code([...child, '--spec', 'x']), 'repo_not_found');
});

test('Codex 와 Antigravity 는 깔려 있을 때만 띄우고, 지시는 시작 인자로 건넨다', async (t) => {
  const s = await stage(t), { dirs } = paths;
  t.after(() => { paths.dirs = dirs; });
  paths.dirs = [join(s.dir, 'none')];
  assert.equal(await s.code([O, 'worker-start', '--worktree', 'current', '--spec', 'x', '--agent', 'codex']), 'agent_not_installed');
  assert.deepEqual((await s.ok(['agent', 'installed'])).agents.map((a: { id: string }) => a.id), ['claude']);
  const { chmodSync, mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(join(s.dir, 'bin'));
  for (const f of ['codex', 'agy']) { writeFileSync(join(s.dir, 'bin', f), '#!/bin/sh\n'); chmodSync(join(s.dir, 'bin', f), 0o755); }
  paths.dirs = [join(s.dir, 'bin')];
  await start(s, ['--spec', 'x', '--agent', 'codex', '--effort', 'high']);
  await start(s, ['--spec', 'x', '--agent', 'antigravity']);
  assert.match(s.seen.opened[0].line!, /^codex .*model_reasoning_effort=high -- "\$\(cat '/);
  assert.match(s.seen.opened[1].line!, /^agy .*--prompt-interactive "\$\(cat '/);
  assert.match(readFileSync(/cat '([^']+)'/.exec(s.seen.opened[1].line!)![1], 'utf8'), /BypassSandbox/);
});

test('이미 있던 편지함에 표를 더해도 편지는 그대로다', async (t) => {
  const s = await stage(t);
  await s.ok([O, 'send', '--to', B, '--subject', '전에 온 편지']);
  const db = new DatabaseSync(join(s.dir, 'state/mail.db'));
  for (const name of ['runs', 'helm', 'tasks', 'dispatches', 'gates', 'requests', 'opened']) db.exec(`alter table ${name} rename to old_${name}`);
  db.close();
  await s.restart();
  assert.equal((await s.ok([O, 'check'], { from: B })).messages[0].subject, '전에 온 편지');
  assert.equal((await start(s, ['--spec', 'x'])).state, 'ready');
});

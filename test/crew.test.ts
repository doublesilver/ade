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
  term(w.terminal).used = Date.now() + 1000;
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

/** Claude 의 입력 칸 */
const box = (draft = '') => `⏺ 다 했습니다\n${'─'.repeat(40)}\n❯ ${draft}\n${'─'.repeat(40)}`;
const ago = (s: Stage, d: { dispatchId: string }, ms: number) => s.crew().db.prepare('update dispatches set created_at=created_at-? where id=?').run(ms, d.dispatchId);
const drop = (s: Stage, id: string) => s.terms.splice(s.terms.findIndex((x) => x.id === id), 1);
const mails = async (s: Stage, from = A) => (await s.ok([O, 'check'], { from })).messages as { type: string; subject: string; body: string; from: string }[];

test('보낸 곳을 확인하지 못한 편지로는 「보고 없이 쉼」 알림을 막지 못한다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), tick = async () => { await s.crew().tick(); return (await mails(s)).filter((m) => /보고 없이 쉼/.test(m.subject)); };
  s.seen.sealed.add(w.terminal);
  ago(s, w, 600_000);
  s.seen.rows.set(w.terminal, { state: 'idle', since: Date.now() - 300_000 });
  await s.ok([O, 'send', '--to', A, '--type', 'escalation', '--subject', '막힘', '--from', w.terminal], { from: '', env: { ADE_SEAL: '' } });
  assert.equal((await tick()).length, 1);
});

test('쓰다 만 글이 있는 칸은 닫지 않는다. 보고가 오기 전에 쓰기 시작하셨어도 같다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), v = await start(s, ['--spec', 'y']), release = (d: { dispatchId: string }) => s.ok([O, 'worker-release', '--dispatch', d.dispatchId]), term = s.terms.find((x) => x.id === w.terminal)!;
  term.used = Date.now() - 5000;
  s.crew().db.prepare('update dispatches set created_at=created_at-10000').run();
  s.screens.set(w.terminal, box('아 그리고 하나 더'));
  await s.ok(done(w), { from: w.terminal });
  assert.deepEqual([(await release(w)).state, s.seen.closed], ['retained', []]);
  // ⌃S 로 치워 두신 글도 닫으면 사라진다
  s.screens.set(w.terminal, box().replace('⏺ 다 했습니다\n', '⏺ 다 했습니다\n◐ draft stashed\n'));
  assert.deepEqual([(await release(w)).state, s.seen.closed], ['retained', []]);
  // 우리가 넣어 둔 우편 알림은 쓰다 만 글이 아니다
  s.screens.set(w.terminal, box(`You have 1 orchestration message. Run \`orca orchestration check --terminal ${w.terminal}\`.`));
  assert.equal((await release(w)).state, 'released');
  // 입력 칸을 읽을 수 없는 프로그램은 마지막에 치신 것이 Enter 였는지로 안다
  const other = s.terms.find((x) => x.id === v.terminal)!;
  Object.assign(other, { sid: null, half: true });
  await s.ok(done(v), { from: v.terminal });
  assert.equal((await release(v)).state, 'retained');
  other.half = false;
  assert.equal((await release(v)).state, 'released');
});

test('이어 맡긴 일이 도는 칸은 앞 번호로 닫히지 않는다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), as = { from: w.terminal };
  await s.ok(done(w), as);
  const n = await s.ok([O, 'send', '--to', `dispatch:${w.dispatchId}`, '--subject', '하나 더', '--body', '이것도']), r = await s.ok([O, 'worker-release', '--dispatch', w.dispatchId]);
  assert.equal(r.state, 'retained');
  assert.match(r.reason, new RegExp(n.dispatchId));
  assert.deepEqual(s.seen.closed, []);
});

test('은석님의 답을 기다리는 워커는 멈추지 않는다. 읽지 못한 보고는 읽고 나서 가린다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), term = s.terms.find((x) => x.id === w.terminal)!, stop = () => s.code([O, 'worker-stop', '--dispatch', w.dispatchId]), face = (r: object) => { s.seen.rows.set(w.terminal, r); };
  for (const r of [{ state: 'window' }, { asks: 1 }, { held: true }, { maybe: '지울까요?' }, { unsure: true }, { wakes: [{ at: Date.now() + 60_000, tick: true }] }, { state: 'cut', sid: 's' }]) { face(r); assert.equal(await stop(), 'worker_in_use', JSON.stringify(r)); }
  // 알려 주기만 하는 명령은 확실한 것만 말한다. 짐작으로 「은석님을 기다린다」고 하면 지휘하는 세션이 헛되이 멈춘다
  const show = async () => { const x = await s.ok([O, 'worker-show', '--dispatch', w.dispatchId]); return [x.waitingOnHuman, /은석님께 알리십시오/.test(x.next)]; };
  face({ unsure: true, maybe: '지울까요?' });
  assert.deepEqual(await show(), [undefined, false]);
  face({ asks: 1, line: '지울까요?' });
  assert.deepEqual(await show(), ['지울까요?', true]);
  const after = async (then: () => unknown) => { face({ unsure: true }); s.seen.onRead = then; try { return await stop(); } finally { s.seen.onRead = () => {}; } };
  assert.equal(await after(() => face({ asks: 1 })), 'worker_in_use', '읽어 보니 물음이 있다');
  assert.equal(await after(() => { face({}); term.used = Date.now() + 1000; }), 'worker_in_use', '읽는 사이에 은석님이 치셨다');
  term.used = 0;
  assert.equal(await after(() => { face({}); s.seen.sure = false; }), 'worker_in_use', '목록을 못 읽으면 모른다');
  s.seen.sure = true;
  assert.deepEqual(s.seen.closed, []);
  assert.equal(await after(() => face({ state: 'working' })), '');
  assert.deepEqual(s.seen.closed, [w.terminal]);
  // 읽는 사이에 보고가 오면 끝난 일이다. 칸을 닫지 않는다
  const v = await start(s, ['--spec', 'y']);
  s.seen.onRead = () => { s.crew().report(v.terminal, { outcome: 'succeeded', text: '끝' }, () => 'msg_x'); };
  assert.equal(await s.code([O, 'worker-stop', '--dispatch', v.dispatchId]), 'dispatch_already_settled');
  assert.deepEqual(s.seen.closed, [w.terminal]);
});

test('보고를 읽는 사이에 부른 쪽이 끊기면 워커의 칸을 닫지 않는다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), end = (how: string) => [O, `worker-${how}`, '--dispatch', w.dispatchId], state = async () => (await s.ok([O, 'worker-show', '--dispatch', w.dispatchId])).state, was = await state();
  await s.cut(end('stop'));
  assert.deepEqual([s.seen.closed, await state()], [[], was]);
  await s.ok(done(w), { from: w.terminal });
  await s.cut(end('release'));
  assert.deepEqual([s.seen.closed, s.seen.read.length], [[], 2]);
  assert.equal((await s.ok(end('release'))).state, 'released', '다시 부르면 된다');
});

test('끝난 워커의 칸은 마지막 보고를 읽고 나서 닫는다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), face = (r: object) => { s.seen.rows.set(w.terminal, r); };
  await s.ok(done(w), { from: w.terminal });
  const after = async (then: () => unknown) => { face({ unsure: true }); s.seen.onRead = then; const r = await s.ok([O, 'worker-release', '--dispatch', w.dispatchId]); return r.reason ?? r.state; };
  assert.match(await after(() => face({ asks: 1 })), /답을 기다리는 것이 있습니다/);
  assert.match(await after(() => {}), /아직 읽지 못해/);
  assert.match(await after(() => face({ maybe: '지울까요?' })), /있을 수 있습니다\(지울까요\?\)/);
  assert.match(await after(() => face({ state: 'working' })), /아직 도는 것/);
  assert.match(await after(() => face({ state: 'cut', sid: 's' })), /되살리실 수 있는 칸/);
  const n = s.crew().follow(A, s.crew().dispatch(w.dispatchId), '하나 더', '이것도');
  s.crew().abandon(n.id);
  assert.match(await after(() => { face({}); s.crew().db.prepare("update dispatches set state='ready' where id=?").run(n.id); }), new RegExp(n.id), '읽는 사이에 이어 맡겼다');
  s.crew().abandon(n.id);
  assert.deepEqual([s.seen.closed, new Set(s.seen.read)], [[], new Set([w.terminal])]);
  // 같은 대화가 다른 칸에 열려 있으면 되살릴 것이 없다
  assert.equal(await after(() => face({ state: 'cut', sid: 's', twin: true })), 'released');
  assert.deepEqual(s.seen.closed, [w.terminal]);
  const v = await start(s, ['--spec', 'y']);
  await s.ok(done(v), { from: v.terminal });
  s.seen.onRead = (id) => { s.terms.splice(s.terms.findIndex((x) => x.id === id), 1); };
  assert.equal((await s.ok([O, 'worker-release', '--dispatch', v.dispatchId])).state, 'already_released', '읽는 사이에 은석님이 닫으셨다');
});

test('보고 없이 차례를 끝낸 워커는 한 번 알린다. 기다리는 것이 있어 쉬는 것은 알리지 않는다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), as = { from: w.terminal }, long = Date.now() - 60_000, tick = async () => { await s.crew().tick(); return mails(s); };
  const rest = (o = {}) => s.seen.rows.set(w.terminal, { state: 'idle', since: long, ...o });
  rest({ since: Date.now() });
  ago(s, w, 60_000);
  assert.deepEqual(await tick(), [], '방금 쉬기 시작한 것은 다음 말로 넘어가는 틈일 수 있다');
  rest();
  // 묻고 답을 기다리는 중
  const { messageId } = await s.ok([O, 'ask', '--question', '어느 쪽입니까?'], as);
  assert.deepEqual((await tick()).map((m) => m.type), ['question']);
  await s.ok([O, 'reply', '--id', messageId, '--body', '왼쪽']);
  assert.deepEqual(await tick(), [], '답을 아직 읽지 않았다');
  await mails(s, w.terminal);
  const [m, ...more] = await tick();
  assert.deepEqual([m.type, m.from, more], ['escalation', w.terminal, []]);
  assert.match(m.body, new RegExp(`worker-read --dispatch ${w.dispatchId}`));
  assert.deepEqual(await tick(), [], '같은 멈춤은 다시 알리지 않는다');
  // 다시 일하다 또 멈추면 다시 알린다
  s.seen.rows.set(w.terminal, { state: 'working' });
  assert.deepEqual(await tick(), []);
  rest({ asks: 1, line: '지울까요?' });
  assert.match((await tick())[0].body, /지울까요\?/);
  // 도울 워커를 기다리는 중
  s.seen.rows.set(w.terminal, { state: 'working' });
  await tick();
  const h = await start(s, ['--spec', 'z'], as);
  rest();
  assert.deepEqual(await tick(), []);
  await s.ok(done(h), { from: h.terminal });
  await mails(s, w.terminal);
  assert.equal((await tick()).length, 1);
  // 답을 보내시는 중이면 아직 쉬는 것이 아니다. 보내지 못했으면 이야기하신 것도 아니다
  const cell = s.terms.find((x) => x.id === w.terminal)!, again = async () => { s.seen.rows.set(w.terminal, { state: 'working' }); await tick(); rest(); };
  await again();
  cell.used = Date.now();
  assert.deepEqual(await tick(), []);
  cell.used = 0;
  for (const n of [1, 1]) { assert.equal((await tick()).length, n); await again(); }
  await tick();
  // 은석님이 직접 이야기하시는 칸은 차례마다 알리지 않는다
  cell.used = Date.now() - 30_000;
  for (const n of [1, 0]) { s.seen.rows.set(w.terminal, { state: 'working' }); await tick(); rest(); assert.equal((await tick()).length, n); }
  assert.equal((await s.ok([O, 'worker-show', '--dispatch', w.dispatchId])).state, 'ready', '맡김은 열어 둔다');
});

test('답을 기다리는 창이 뜬 워커와 화면이 멎은 Codex 도 알린다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), v = await start(s, ['--spec', 'y']), tick = async () => { await s.crew().tick(); return mails(s); };
  ago(s, w, 600_000); ago(s, v, 600_000);
  s.seen.rows.set(w.terminal, { state: 'window', since: Date.now() - 90_000, line: '이 명령을 실행할까요?' });
  s.seen.rows.set(v.terminal, { state: 'program' });
  s.terms.find((x) => x.id === v.terminal)!.out = Date.now();
  assert.deepEqual((await tick()).map((m) => [m.from, /실행할까요/.test(m.body)]), [[w.terminal, true]]);
  s.terms.find((x) => x.id === v.terminal)!.out = Date.now() - 180_000;
  assert.deepEqual((await tick()).map((m) => m.from), [v.terminal]);
  assert.deepEqual(await tick(), []);
});

test('띄우는 중에 앱이 꺼져도 같은 일을 두 번 띄우지 않는다', async (t) => {
  const s = await stage(t), open = s.room.open;
  let id = '';
  s.room.open = async (o) => { id = await open(o); return new Promise<string>(() => {}); };
  const going = s.start([O, 'worker-start', '--worktree', 'current', '--spec', '돈 계산']);
  while (!id) await new Promise((ok) => setTimeout(ok, 20));
  await s.restart();
  s.room.open = open;
  assert.equal((await going.done).code, 1);
  await s.crew().tick();
  const [d] = (await s.ok([O, 'worker-list'])).workers, run = s.crew().dispatch(d.dispatchId).run_id;
  assert.deepEqual([d.state, d.terminal, await status(s, run)], ['ready', id, { '돈 계산': 'dispatched' }]);
  assert.equal(await s.code([O, 'worker-start', '--worktree', 'current', '--task', d.taskId, '--retry-of', d.dispatchId]), 'task_not_startable');
  assert.equal(await s.code(done(d), { from: id }), '');
  // 터미널이 열리기 전에 꺼졌으면 다시 맡길 수 있다
  s.room.open = () => new Promise<string>(() => {});
  const lost = s.start([O, 'worker-start', '--worktree', 'current', '--spec', '둘째']);
  while (!(await s.ok([O, 'worker-list'])).workers.some((x: { state: string }) => x.state === 'starting')) await new Promise((ok) => setTimeout(ok, 20));
  await s.restart();
  s.room.open = open;
  await lost.done;
  await s.crew().tick();
  assert.deepEqual(await status(s, run), { '돈 계산': 'completed', 둘째: 'ready' });
});

test('정하지 않은 결정문이 있으면 워커가 꺼져도 다시 시작하지 않는다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', '배포']), again = () => s.code([O, 'worker-start', '--worktree', 'current', '--task', w.taskId, '--retry-of', w.dispatchId]);
  const g = await s.ok([O, 'gate-create', '--task', w.taskId, '--question', '운영에 배포할까요?', '--options', '예,아니오']);
  ago(s, w, 60_000);
  drop(s, w.terminal);
  await s.crew().tick();
  assert.deepEqual([await status(s, w.runId), await again()], [{ 배포: 'blocked' }, 'task_not_startable']);
  await s.ok([O, 'task-update', '--id', w.taskId, '--status', 'ready']);
  assert.equal(await again(), 'task_not_startable', '상태를 손으로 고쳐도 정하기 전에는 시작하지 않는다');
  await s.ok([O, 'gate-resolve', '--id', g.gateId, '--resolution', '예']);
  assert.equal(await again(), '');
});

test('닫혔던 워커가 같은 칸으로 돌아오면 하던 일을 잇고 보고할 수 있다', async (t) => {
  const s = await stage(t), w = await start(s, ['--spec', 'x']), v = await start(s, ['--spec', 'y']), gone = [w, v].map((d) => s.terms.find((x) => x.id === d.terminal)!);
  for (const d of [w, v]) { ago(s, d, 60_000); drop(s, d.terminal); }
  await s.crew().tick();
  assert.deepEqual(await status(s, w.runId), { x: 'ready', y: 'ready' });
  // y 는 그사이 다른 워커에게 맡겼다
  const next = await start(s, ['--task', v.taskId, '--retry-of', v.dispatchId]);
  s.terms.push(...gone);
  await s.crew().tick();
  assert.deepEqual([await status(s, w.runId), s.crew().dispatch(w.dispatchId).fails], [{ x: 'dispatched', y: 'dispatched' }, 0]);
  assert.equal(await s.code(done(w), { from: w.terminal }), '');
  assert.equal(await s.code(done(v), { from: v.terminal }), 'dispatch_already_settled');
  assert.equal(await s.code(done(next), { from: next.terminal }), '');
});

test('묶음을 이어받으면 앞 세션이 못 읽은 보고도 넘어온다', async (t) => {
  const s = await stage(t), r = await s.ok([O, 'run-create', '--objective', '밤새 할 일'], { from: B }), w = await start(s, ['--spec', 'x'], { from: B });
  await s.ok([O, 'send', '--to', B, '--subject', '다른 이야기']);
  drop(s, B);
  await s.ok(done(w), { from: w.terminal });
  await s.ok([O, 'run-use', r.runId]);
  assert.deepEqual((await mails(s)).map((m) => [m.type, m.from]), [['worker_done', w.terminal]], '그 묶음의 것만 넘어온다');
});

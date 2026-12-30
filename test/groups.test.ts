// 터미널·작업 폴더·자동화·그 밖의 명령. 책상은 가짜이고 git 은 진짜다. 정품은 없는 맥이다.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { sys } from '../src/live.ts';
import { RELAYED } from '../src/words.ts';
import { A, B, git, repo, stage } from './room.ts';

test('terminal: 열고 나누고 이름을 붙이고 닫는다', async (t) => {
  const s = await stage(t);
  const id = (await s.ok(['terminal', 'create', '--title', '🤖 Agent', '--command', 'npm test'])).terminal.handle;
  assert.deepEqual([s.seen.opened[0].line, s.seen.opened[0].folder, !!s.seen.opened[0].agent], ['npm test', s.dir, false]);
  await s.ok(['terminal', 'send', '--terminal', id, '--text', 'codex', '--enter']);
  assert.deepEqual(s.typed.map((x) => x.d), ['codex', '\r'], '자기가 연 셸에는 표식 없이 친다');
  const kid = (await s.ok(['terminal', 'split', '--terminal', id, '--direction', 'vertical'])).split;
  assert.deepEqual([s.seen.opened[1].near, s.seen.opened[1].dir, kid.tabId], [id, 'row', id]);
  await s.ok(['terminal', 'rename', '--terminal', id, '--title', '러너']);
  assert.match((await s.orca(['terminal', 'show', '--terminal', id])).out, new RegExp(`^handle: ${id}\ntitle: 러너\nworktree: ${s.dir}\n`));
  await s.ok(['terminal', 'clear', '--terminal', id]);
  assert.equal(s.typed.at(-1)!.d, '\x0c');
  await s.ok(['terminal', 'focus', '--terminal', B]);
  assert.equal(s.seen.told.at(-1)![2], `/s/${B}`, '화면을 바꾸지 않고 알림만 띄운다');
  await s.ok(['terminal', 'close', '--terminal', id, '--tab']);
  assert.deepEqual(new Set(s.seen.closed), new Set([id, kid.handle]));
});

test('terminal: 세션 목록을 못 읽는 동안 연 터미널은 닫혔다고 하지 않는다', async (t) => {
  // 닫힌 줄 알면 부른 세션은 같은 것을 또 연다
  const s = await stage(t), open = s.room.open; const hid: (typeof s.terms)[number][] = [];
  s.room.open = async (o) => { const id = await open(o); hid.push(s.terms.pop()!); return id; };
  s.seen.sure = false;
  const made = await s.json(['terminal', 'create', '--worktree', `path:${s.dir}`]);
  assert.deepEqual([made.error.code, made.error.message.startsWith(`${hid[0].id}: `)], ['terminal_unknown', true], '번호를 알려 줘야 다시 볼 수 있다');
  assert.equal(await s.code(['terminal', 'read', '--terminal', hid[0].id]), 'terminal_unknown');
  // 다시 읽어 보니 있다
  s.room.sure = async () => { s.terms.push(...hid.splice(0)); return true; };
  assert.equal((await s.ok(['terminal', 'read', '--terminal', hid[0].id])).terminal.handle, s.terms.at(-1)!.id);
  s.room.sure = async () => true;
  assert.equal(await s.code(['terminal', 'create', '--worktree', `path:${s.dir}`]), 'terminal_not_found', '읽었는데 없으면 닫힌 것이다');
});

test('terminal: 남의 것이나 일하는 것, 은석님이 손대신 것은 닫지 않는다', async (t) => {
  const s = await stage(t), close = (id: string, o = {}) => s.code(['terminal', 'close', '--terminal', id], o);
  assert.equal(await close(B), 'not_your_terminal');
  for (const args of [['rename', '--terminal', B, '--title', 'x'], ['clear', '--terminal', B], ['split', '--terminal', B]]) assert.equal(await s.code(['terminal', ...args]), 'not_your_terminal');
  const id = (await s.ok(['terminal', 'create'])).terminal.handle, mine = s.terms.at(-1)!;
  assert.equal(await close(id, { from: B }), 'not_your_terminal', '다른 세션이 연 것도 남의 것이다');
  const wakes = [{ at: Date.now() + 60_000, tick: false }];
  for (const row of [{ state: 'working' }, { state: 'background' }, { state: 'window' }, { state: 'idle', asks: 1 }, { state: 'idle', maybe: '지울까요?' }, { state: 'idle', held: true }, { state: 'idle', unsure: true }, { state: 'idle', wakes }, { state: 'cut', sid: 's' }] as const) {
    s.seen.rows.set(id, row);
    assert.equal(await close(id), 'terminal_busy', JSON.stringify(row));
  }
  s.seen.rows.set(id, { state: 'idle' });
  mine.used = 5;
  assert.equal(await close(id), 'terminal_busy', '은석님이 글을 치신 칸');
  mine.used = 0;
  // 보고를 읽느라 기다린 사이에 달라졌다
  for (const then of [() => { s.seen.rows.set(id, { state: 'idle', asks: 1 }); }, () => { s.seen.rows.set(id, { state: 'working' }); }, () => { s.seen.rows.set(id, { state: 'idle' }); mine.used = 5; }]) {
    s.seen.rows.set(id, { state: 'idle', unsure: true });
    s.seen.onRead = then;
    assert.equal(await close(id), 'terminal_busy', String(then));
  }
  s.seen.onRead = () => {};
  mine.used = 0;
  s.seen.sure = false;
  assert.equal(await close(id), 'terminal_busy', '목록을 못 읽으면 모른다');
  s.seen.sure = true;
  assert.equal(await s.code(['terminal', 'close', '--worktree', 'active', '--all']), 'invalid_argument');
  assert.deepEqual(s.seen.closed, []);
  assert.equal(await close(id), '');
  s.terms[0].used = 1;
  assert.equal(await close(A), 'terminal_busy', '자기 자신이라도 은석님이 말씀하시던 칸이면 닫지 않는다');
  assert.equal(await close(id), 'terminal_not_found');
});

test('terminal: 탭을 닫을 때는 한 칸이라도 걸리면 모두 두고, 닫는 사이에 달라진 칸은 남긴다', async (t) => {
  const s = await stage(t), id = (await s.ok(['terminal', 'create'])).terminal.handle, kid = (await s.ok(['terminal', 'split', '--terminal', id])).split.handle, close = () => s.json(['terminal', 'close', '--terminal', id, '--tab']);
  const calm = () => { for (const x of s.terms) { x.used = 0; s.seen.rows.set(x.id, { state: 'idle' }); } };
  // 한 칸의 보고를 읽는 사이에 다른 칸이 달라졌다. 어느 쪽을 먼저 보았든 같다
  for (const [read, other] of [[id, kid], [kid, id]]) for (const late of [{ state: 'window' }, { state: 'working' }, { state: 'idle', asks: 1 }, null] as const) {
    calm();
    s.seen.onRead = (x) => { if (x !== read) return; if (late) s.seen.rows.set(other, late); else s.terms.find((y) => y.id === other)!.used = 5; };
    assert.equal((await close()).error?.code, 'terminal_busy', JSON.stringify([read === id, late]));
  }
  s.seen.onRead = () => {};
  assert.deepEqual(s.seen.closed, []);
  // 앞 칸을 닫는 사이에 다음 칸에 창이 떴다
  calm();
  const shut = s.room.close;
  s.room.close = async (x) => { await shut(x); s.seen.rows.set(kid, { state: 'window' }); };
  const { error } = await close();
  assert.deepEqual([s.seen.closed, error.code], [[id], 'terminal_busy']);
  assert.match(error.message, /다른 칸 1개는 이미 닫았습니다/);
  // 앞 칸을 닫는 사이에 은석님이 다음 칸을 직접 닫으셨다. 나머지는 마저 닫는다
  calm();
  const more = (await s.ok(['terminal', 'split', '--terminal', kid])).split.handle, last = (await s.ok(['terminal', 'split', '--terminal', kid])).split.handle;
  s.room.close = async (x) => { await shut(x); if (x === kid) s.terms.splice(s.terms.findIndex((y) => y.id === more), 1); };
  assert.equal((await s.json(['terminal', 'close', '--terminal', kid, '--tab'])).ok, true);
  assert.deepEqual(s.seen.closed, [id, kid, last]);
  // 다음 칸을 살피는 사이에 직접 닫으셨거나, 그 칸의 셸이 꺼져 목록에만 남았다
  s.room.close = shut;
  for (const how of ['닫으심', '꺼짐']) {
    const a = (await s.ok(['terminal', 'create'])).terminal.handle, b = (await s.ok(['terminal', 'split', '--terminal', a])).split.handle, c = (await s.ok(['terminal', 'split', '--terminal', a])).split.handle, had: number = s.seen.closed.length;
    s.seen.onRead = (x) => { if (x !== b || s.seen.closed.length === had) return; if (how === '꺼짐') s.seen.rows.set(b, { state: 'ended' }); else s.terms.splice(s.terms.findIndex((y) => y.id === b), 1); };
    const r = await s.json(['terminal', 'close', '--terminal', a, '--tab']);
    assert.deepEqual([r.error?.message, s.seen.closed.slice(had)], [undefined, how === '꺼짐' ? [a, b, c] : [a, c]], how);
  }
  s.seen.onRead = () => {};
  // 앞 칸을 닫는 사이에 셸이 꺼졌어도 목록에 남은 칸은 닫는다
  const a = (await s.ok(['terminal', 'create'])).terminal.handle, b = (await s.ok(['terminal', 'split', '--terminal', a])).split.handle;
  s.room.close = async (x) => { await shut(x); if (x === a) s.seen.rows.set(b, { state: 'ended' }); };
  assert.equal((await s.json(['terminal', 'close', '--terminal', a, '--tab'])).ok, true);
  assert.deepEqual(s.seen.closed.slice(-2), [a, b]);
  // 그 칸에 은석님이 치신 글이 있으면 꺼졌어도 둔다
  const d = (await s.ok(['terminal', 'create'])).terminal.handle, e = (await s.ok(['terminal', 'split', '--terminal', d])).split.handle;
  s.room.close = async (x) => { await shut(x); if (x !== d) return; s.terms.find((y) => y.id === e)!.used = 1; s.seen.rows.set(e, { state: 'ended' }); };
  assert.match((await s.json(['terminal', 'close', '--terminal', d, '--tab'])).error.message, /직접 글을 치신 칸.*다른 칸 1개는 이미 닫았/);
  assert.equal(s.seen.closed.at(-1), d);
});

test('terminal: 보고를 읽는 사이에 부른 쪽이 끊기면 닫지 않는다', async (t) => {
  const s = await stage(t), id = (await s.ok(['terminal', 'create'])).terminal.handle;
  await s.cut(['terminal', 'close', '--terminal', id]);
  assert.deepEqual([s.seen.read, s.seen.closed], [[id], []]);
  assert.equal(await s.code(['terminal', 'close', '--terminal', id]), '', '다시 부르면 된다');
});

test('terminal wait: 쉬면 0, 창이 뜨거나 시간이 지나면 1', async (t) => {
  const s = await stage(t), wait = async (...more: string[]) => { const r = await s.orca(['terminal', 'wait', '--terminal', B, '--json', ...more]); return [r.code, JSON.parse(r.out).result.wait.satisfied]; };
  assert.deepEqual(await wait('--for', 'tui-idle'), [0, true]);
  s.seen.rows.set(B, { state: 'window' });
  assert.deepEqual(await wait('--for', 'tui-idle'), [1, false]);
  s.seen.rows.set(B, { state: 'working' });
  assert.deepEqual(await wait('--for', 'tui-idle', '--timeout-ms', '700'), [1, false]);
  const gone = wait('--for', 'exit');
  setTimeout(() => s.terms.splice(1, 1), 600);
  assert.deepEqual(await gone, [0, true]);
  assert.equal(await s.code(['terminal', 'wait', '--for', 'nope']), 'invalid_argument');
});

test('worktree: 만들고 보고 메모를 붙이고, 잃을 것이 없을 때만 지운다', async (t) => {
  const s = await stage(t), main = repo(join(s.dir, 'projects', '가게')), o = { cwd: main };
  const w = (await s.ok(['worktree', 'create', '--name', 'fix-login', '--comment', '로그인'], o)).worktree;
  assert.deepEqual([w.path, w.branch, w.comment, w.isMainWorktree, w.displayName], [join(s.dir, 'orca/workspaces/가게/fix-login'), 'refs/heads/fix-login', '로그인', false, 'fix-login']);
  assert.match((await s.ok(['worktree', 'create', '--name', 'fix-login'], o)).worktree.path, /fix-login-2$/, '같은 이름이면 번호를 붙인다');
  const list = (await s.ok(['worktree', 'list'])).worktrees;
  assert.deepEqual(list.map((x: { displayName: string }) => x.displayName), ['main', 'fix-login', 'fix-login-2']);
  // ~/.zshrc 의 ow 가 뽑는 것
  for (const x of list) assert.ok(x.displayName && x.branch.startsWith('refs/heads/') && x.path);
  const at = `path:${w.path}`;
  assert.equal((await s.ok(['worktree', 'show', '--worktree', at])).worktree.id, w.id);
  assert.equal((await s.ok(['worktree', 'current'], { cwd: w.path })).worktree.id, w.id);
  const set = (await s.ok(['worktree', 'set', '--worktree', 'active', '--display-name', '로그인 손질', '--workspace-status', 'in-review', '--comment', ''], { cwd: w.path })).worktree;
  assert.deepEqual([set.displayName, set.workspaceStatus, set.comment], ['로그인 손질', 'in-review', '']);
  await s.restart();
  assert.equal((await s.ok(['worktree', 'show', '--worktree', 'name:로그인 손질'])).worktree.path, w.path, '이름은 앱을 껐다 켜도 남는다');

  const rm = (...more: string[]) => s.json(['worktree', 'rm', '--worktree', at, ...more]);
  writeFileSync(join(w.path, 'new.txt'), '아직');
  const dirty = await rm();
  assert.equal(dirty.error.code, 'worktree_dirty');
  assert.match(dirty.error.message, /new\.txt/);
  assert.equal((await rm('--force')).error.code, 'force_not_allowed');
  git(w.path, 'add', '.');
  git(w.path, 'commit', '-qm', 'work');
  s.terms[1].folder = w.path;
  assert.equal((await rm()).error.code, 'worktree_busy');
  s.terms[1].folder = s.dir;
  assert.equal(await s.code(['worktree', 'rm', '--worktree', 'active'], { cwd: w.path }), 'invalid_argument');
  assert.equal(await s.code(['worktree', 'rm', '--worktree', `path:${main}`]), 'worktree_is_main');
  assert.ok(existsSync(join(w.path, 'new.txt')));
  assert.equal((await rm('--delete-branch')).result.branchState, 'kept', '합쳐지지 않은 브랜치는 시켜도 남긴다');
  assert.equal(existsSync(w.path), false);
  assert.ok(git(main, 'rev-parse', 'fix-login'));

  const two = `${w.path}-2`;
  git(two, 'checkout', '-q', '--detach');
  git(two, 'commit', '-qm', '떨어진 것', '--allow-empty');
  assert.match((await s.json(['worktree', 'rm', '--worktree', `path:${two}`])).error.message, /여기에만/, '브랜치 없는 커밋');
  for (const name of ['../밖', '-x', 'a/b', '']) assert.equal(await s.code(['worktree', 'create', '--name', name], o), 'invalid_argument', name);
  assert.equal(await s.code(['worktree', 'create', '--name', 'x']), 'repo_not_found', '저장소가 아닌 폴더');
  assert.equal(await s.code(['worktree', 'create', '--name', 'x', '--base-branch', '--upload-pack=x'], o), 'invalid_argument');
});

test('worktree ps·agent·repo: 어디에 무엇이 열려 있는지 보인다', async (t) => {
  const s = await stage(t), main = repo(join(s.dir, 'projects', 'shop'));
  s.terms[1].folder = main;
  s.seen.rows.set(B, { state: 'window', line: '배포할까요?' });
  const ps = (await s.ok(['worktree', 'ps'])).worktrees[0];
  assert.deepEqual([ps.path, ps.liveTerminalCount, ps.status, ps.agents[0].paneKey], [main, 1, 'blocked', B]);
  const list = (await s.ok(['agent', 'list', '--state', 'blocked'])).agents;
  assert.deepEqual([list.length, list[0].orcaSessionId, list[0].repo], [1, 'orca_session_id:s1', 'shop']);
  assert.deepEqual((await s.ok(['repo', 'list'])).repos.map((r: { path: string }) => r.path), [main]);
  assert.equal((await s.ok(['agent', 'show', 's1'])).agent.terminals[0], B);
  assert.equal((await s.orca(['agent', 'wait', 's1'])).code, 1, '창이 떠 있다');
  s.seen.rows.set(B, { state: 'idle' });
  const sent = await s.ok(['agent', 'send', 's1', '이어서 해 주세요']);
  assert.equal((await s.ok(['orchestration', 'check', '--terminal', B])).messages[0].body, '이어서 해 주세요');
  assert.equal((await s.orca(['agent', 'wait', sent.requestId])).code, 0);
  s.seen.rows.set(B, { state: 'working' });
  assert.equal((await s.orca(['agent', 'wait', 's1', '--timeout', '1'])).code, 2);
});

test('agent launch: 지시는 파일로 건네고 다른 세션이 보냈다는 표식을 단다. 셸에 섞일 글자는 받지 않는다', async (t) => {
  const s = await stage(t), file = (i: number) => /"\$\(cat '([^']+)'\)"$/.exec(s.seen.opened[i].line!)![1];
  await s.ok(['agent', 'launch', '--agent', 'claude', '--model', 'opus', '--effort', 'high', '--prompt', "$(touch x) '따옴표'\n둘째 줄"]);
  assert.ok(s.seen.opened[0].line!.includes("--model 'opus' --effort high") && !s.seen.opened[0].line!.includes('touch'));
  assert.match(readFileSync(file(0), 'utf8'), RELAYED);
  assert.equal(statSync(file(0)).mode & 0o777, 0o600);
  await s.ok(['agent', 'launch', '--agent', 'claude', '--prompt', 'x'], { from: '' });
  assert.match(readFileSync(file(1), 'utf8'), RELAYED, '터미널 밖에서 불러도 은석님 말로 읽히지 않는다');
  for (const v of ["x'; touch y; '", '$(id)', 'a b', '--x']) assert.equal(await s.code(['agent', 'launch', '--model', v]), 'invalid_argument', v);
  assert.equal(s.seen.opened.length, 2);

  // 셸이 읽었는지 확실히 알 때가 없어, 하루 지난 것만 다음에 띄울 때 치운다
  const old = join(file(0), '..', 'launch-old.txt'), other = join(file(0), '..', 'keep.txt'), ago = new Date(Date.now() - 25 * 3600_000);
  for (const f of [old, other]) { writeFileSync(f, 'x'); utimesSync(f, ago, ago); }
  await s.ok(['agent', 'launch', '--agent', 'claude', '--prompt', 'y']);
  assert.deepEqual([old, other, file(0), file(2)].map(existsSync), [false, true, true, true]);
});

test('automations: 만들면 켜지고 은석님께 알린다. 기록이 남고, 지우면 사라진다', async (t) => {
  const s = await stage(t);
  const made = (await s.ok(['automations', 'create', '--name', '아침 보고', '--trigger', 'daily', '--time', '08:30', '--prompt', '어제 일을 정리해 주세요', '--provider', 'claude', '--effort', 'high'])).automation;
  assert.deepEqual([made.enabled, made.rrule, made.timezone, made.extraAgentArgs, made.runContext.path], [true, '30 8 * * *', 'Asia/Seoul', '--effort high', s.dir]);
  assert.ok(made.nextRunAt > Date.now() && new Date(made.nextRunAt + 9 * 3600_000).toISOString().includes('T08:30'));
  assert.match(s.seen.told[0][0], /자동화를 만들었습니다: 아침 보고/);
  assert.deepEqual([(await s.ok(['automations', 'show', made.id])).automation.prompt, s.seen.opened.length], ['어제 일을 정리해 주세요', 0], '켰다고 바로 돌지는 않는다');

  const run = (await s.ok(['automations', 'run', made.id])).run;
  assert.deepEqual([run.status, run.trigger, run.runNumber, run.terminalSessionId], ['dispatched', 'manual', 1, s.seen.opened[0].id]);
  s.seen.busy = true;
  assert.equal(await s.code(['automations', 'run', made.id]), 'automation_not_started', '앞서 띄운 것이 아직 일한다');
  assert.equal((await s.ok(['automations', 'cancel-run', made.id, '--run', run.id])).run.status, 'dispatch_failed');
  s.seen.busy = false;
  assert.equal((await s.ok(['automations', 'edit', made.id, '--disabled', '--trigger', '0 7 * * 1', '--precheck', 'exit 1'])).automation.enabled, false);
  assert.equal((await s.ok(['automations', 'edit', made.id, '--precheck', ''])).automation.precheck, null);
  assert.equal((await s.ok(['automations', 'runs', '--id', made.id])).runs.length, 1);
  await s.ok(['automations', 'remove', made.id]);
  assert.deepEqual([(await s.ok(['automations', 'list'])).automations, (await s.ok(['automations', 'runs'])).runs], [[], []]);
});

test('automations: 틀린 규칙과 셸에 섞일 인자는 거절하고, 잦은 것은 경고하며, 두 시간 여섯 번에서 멈춘다', async (t) => {
  const s = await stage(t), base = ['automations', 'create', '--name', 'x', '--prompt', 'y'];
  const wrong = [['--trigger', '61 * * * *'], ['--trigger', 'daily', '--timezone', 'Mars/Base'], ['--trigger', 'daily', '--extra-agent-args', '--x; touch y'], ['--trigger', 'daily', '--extra-agent-args', '$(id)'], ['--trigger', 'daily', '--reuse-session'], ['--trigger', '0 0 31 2 *'], ['--trigger', 'daily', '--enabled', '--disabled'], []];
  for (const more of wrong) assert.equal(await s.code([...base, ...more]), 'invalid_argument', more.join(' '));
  assert.equal(s.room.autos.all.length, 0);
  const made = await s.ok([...base, '--trigger', '*/10 * * * *', '--disabled']);
  assert.match(made.warnings[0], /여섯 번/);
  const id = made.automation.id, { autos } = s.room, a = autos.all[0];
  for (let i = 0; i < 6; i++) await s.ok(['automations', 'run', id]);
  assert.match((await s.json(['automations', 'run', id])).error.message, /두 시간에 6번/);
  a.on = true;
  await autos.tick();
  assert.deepEqual([a.on, s.seen.opened.length], [false, 6], '때가 되어 도는 것도 같은 한도로 스스로 멈춘다');
});

test('자동화: 정해진 시각에 한 번 돌고, 할 일이 없으면 넘어가고, 12시간 넘게 지나면 건너뛴다', async (t) => {
  const s = await stage(t), { autos } = s.room, HOUR = 3600_000, first = Date.parse('2027-01-04T09:00+09:00');
  const id = (await s.ok(['automations', 'create', '--name', '아홉 시', '--trigger', '0 9 * * *', '--prompt', 'y', '--precheck', `exit $(cat ${s.dir}/code)`, '--disabled'])).automation.id;
  Object.assign(autos.all[0], { on: true, since: first - HOUR });
  writeFileSync(join(s.dir, 'code'), '1');
  await autos.tick(first - 1000);
  assert.equal(autos.runs(id).length, 0);
  await autos.tick(first + 1000);
  await autos.tick(first + 2000);
  assert.deepEqual(autos.runs(id).map((r) => [r.status, r.times]), [['skipped_precheck', 1]]);
  writeFileSync(join(s.dir, 'code'), '0');
  await autos.tick(first + 27 * HOUR);
  assert.deepEqual([autos.runs(id)[0].status, s.seen.opened.length], ['dispatched', 1], '세 시간 늦게 깨도 한 번 한다');
  await autos.tick(first + 61 * HOUR);
  assert.deepEqual([autos.runs(id)[0].status, s.seen.opened.length], ['skipped_missed', 1]);
});

test('file open: 맥에 여는 일을 맡기되, 열면 도는 것은 열지 않는다', async (t) => {
  const s = await stage(t), run = sys.run, asked: string[][] = [];
  sys.run = async (cmd, args) => { asked.push([cmd, ...args]); return ''; };
  t.after(() => { sys.run = run; });
  for (const f of ['글.md', 'x.command', 'run']) writeFileSync(join(s.dir, f), 'x');
  chmodSync(join(s.dir, 'run'), 0o755);
  mkdirSync(join(s.dir, 'Bad.app'));
  assert.equal(await s.code(['file', 'open', '글.md']), '');
  for (const f of ['x.pl', 'x.csh', '창.iterm2arrangement']) writeFileSync(join(s.dir, f), 'x');
  for (const f of ['x.command', 'run', 'Bad.app', 'x.pl', 'x.csh', '창.iterm2arrangement']) assert.equal(await s.code(['file', 'open', f]), 'not_openable', f);
  assert.equal(await s.code(['file', 'open', '없음.md']), 'file_not_found');
  assert.deepEqual(asked, [['/usr/bin/open', join(s.dir, '글.md')]]);

  // 링크 이름이 아니라 가리키는 것을 본다
  for (const f of ['x.terminal', 'y.command.', 'BIG.APP']) if (f === 'BIG.APP') mkdirSync(join(s.dir, f)); else writeFileSync(join(s.dir, f), 'x');
  for (const [l, to] of [['note', 'Bad.app'], ['l1.txt', 'x.terminal'], ['l2.txt', 'x.command'], ['l3.txt', 'run'], ['읽기.txt', '글.md']]) symlinkSync(join(s.dir, to), join(s.dir, l));
  asked.length = 0;
  for (const f of ['note', 'note/', 'l1.txt', 'l2.txt', 'l3.txt', 'x.terminal', 'y.command.', 'Bad.app/', 'Bad.app/.', 'BIG.APP']) assert.equal(await s.code(['file', 'open', f]), 'not_openable', f);
  assert.deepEqual(asked, []);
  assert.equal(await s.code(['file', 'open', '읽기.txt']), '');
  assert.deepEqual(asked, [['/usr/bin/open', realpathSync(join(s.dir, '글.md'))]], '검사한 것을 그대로 연다');
});

test('search: 대화에 나온 말만 찾고, 도구 결과와 비밀값은 내놓지 않는다', async (t) => {
  const s = await stage(t), dir = join(s.dir, '.claude/projects/-x');
  mkdirSync(dir, { recursive: true });
  const key = `sk-ant-api03-${'a1B2'.repeat(20)}`, l = (type: string, content: unknown) => JSON.stringify({ type, cwd: '/x', timestamp: '2026-12-28T00:00:00Z', message: { content } });
  writeFileSync(join(dir, 'one.jsonl'), `${l('user', `"정산" 배치를 봐 주세요 ${key}`)}\n${l('assistant', [{ type: 'text', text: '정산 배치가 멈춰 있습니다' }])}\n`);
  writeFileSync(join(dir, 'two.jsonl'), `${l('user', [{ type: 'tool_result', content: '정산 로그' }])}\n`);
  const r = await s.ok(['search', '정산']);
  assert.deepEqual(r.hits.map((h: { orcaSessionId: string; role: string }) => [h.orcaSessionId, h.role]), [['orca_session_id:one', 'assistant']]);
  const quoted = await s.orca(['search', '"정산"', '--json']), said = await s.orca(['agent', 'read', 'one']);
  assert.equal(JSON.parse(quoted.out).result.hits.length, 1, '따옴표가 든 말도 찾는다');
  assert.ok(!quoted.out.includes(key) && !said.out.includes(key));
  assert.match(said.out, /\[assistant\] 정산 배치가 멈춰/);
  assert.equal(await s.code(['agent', 'read', 'none']), 'agent_not_found');
});

test('skills: 있는 안내만 내놓고, 없는 것은 없다고 한다', async (t) => {
  const s = await stage(t), names = (await s.json(['skills', 'list'])).topics.map((x: { name: string }) => x.name);
  assert.ok(names.includes('orchestration') && names.includes('orca-cli'));
  assert.match((await s.json(['skills', 'get', 'orchestration', '--full'])).markdown, /worker-start[\s\S]*함께 띄우기/);
  assert.match((await s.orca(['skills', 'get', 'orchestration', '--reference', 'references/parallel-start.md'])).out, /^# 워커 여럿/);
  for (const [name, dir] of [['computer-use', 'computer'], ['browser', 'browser']]) assert.equal((await s.orca(['skills', 'get', name])).code, existsSync(new URL(`../src/${dir}/guide.ts`, import.meta.url)) ? 0 : 1);
  assert.equal((await s.orca(['skills', 'get', 'nope'])).code, 1);
});

test('요청 번호: 같은 번호로 다시 부르면 두 번 하지 않는다', async (t) => {
  const s = await stage(t), send = ['orchestration', 'send', '--to', B, '--subject', '한 번만'];
  // 답을 못 받은 때를 흉내 낸다. 번호는 서버가 먼저 알려 준다
  const call = (id: string) => new Promise<string>((ok) => {
    const q = request({ socketPath: join(s.dir, 'state/cli.sock'), method: 'POST', path: '/cli' }, (r) => { let d = ''; r.on('data', (x) => { d += x; }).on('end', () => ok(d)); });
    q.end(JSON.stringify({ argv: send, from: A, cwd: s.dir, stdin: null, request: id }));
  });
  assert.match(await call('req-1'), /"request":"req-1"/);
  const first = s.mail().history(B, 9);
  assert.equal(first.length, 1);
  assert.match((await s.orca([...send, '--retry-request', 'req-1'])).out, new RegExp(first[0].id));
  assert.equal(s.mail().history(B, 9).length, 1);
  assert.equal(await s.code(['orchestration', 'send', '--to', B, '--subject', '다른 글', '--retry-request', 'req-1']), 'request_mismatch');
  assert.equal(await s.code([...send, '--retry-request', 'req-none']), 'request_not_found');
  s.crew().asked('req-2', 'k', 'orchestration send');
  for (const [id, state] of [['req-1', 'completed'], ['req-2', 'pending'], ['req-none', 'absent']]) assert.equal((await s.ok(['orchestration', 'request-show', '--request', id])).state, state);
});

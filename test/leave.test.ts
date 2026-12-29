// 오르카를 걷어내는 도구. 은석님의 훅은 하나도 잃지 않고, 되돌리면 처음과 한 글자도 다르지 않아야 한다.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fakeOrca } from './fake-orca.ts';
import { scratch } from './scratch.ts';

const TOOL = new URL('../scripts/leave-orca.mjs', import.meta.url).pathname;
const theirs = (ev: string) => ({ hooks: [{ type: 'command', command: `/bin/sh "$HOME/.orca/agent-hooks/claude-hook.sh" # ${ev}` }] });
const mine = { matcher: 'Bash', hooks: [{ type: 'command', command: '/Users/me/danger-guard.sh' }] };

function home() {
  const h = scratch('leave-');
  for (const d of ['.claude', '.codex', '.cursor', 'state']) mkdirSync(join(h, d), { recursive: true });
  const put = (f: string, v: unknown, mode = 0o600) => { writeFileSync(join(h, f), JSON.stringify(v, null, 4)); chmodSync(join(h, f), mode); };
  put('.claude/settings.json', { model: 'opus', hooks: { PreToolUse: [mine, theirs('PreToolUse'), { hooks: [mine.hooks[0], theirs('x').hooks[0]] }], StopFailure: [theirs('StopFailure')] }, theme: 'custom:orca' });
  put('.codex/hooks.json', { hooks: { Stop: [{ hooks: [{ type: 'command', command: ': orca-agent-hook-form=2; true' }] }] } }, 0o644);
  put('.cursor/hooks.json', { version: 1, hooks: { stop: [{ command: '~/.orca/agent-hooks/cursor-hook.sh' }, { command: 'mine.sh' }] } });
  put('.claude/keybindings.json', { bindings: [{ context: 'Chat', bindings: { 'ctrl+alt+g': 'command:orca-agent-view' } }] });
  return h;
}
const run = (h: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ORCA_CLI_COMMAND: 'ade', ADE_HOME: h, GYEOLJAE_STATE: join(h, 'state'), ADE_REAL_ORCA: join(h, 'orca'), ADE_ORCA_APP: join(h, 'Orca.app') } });
  return { code: r.status, out: r.stdout + r.stderr };
};
const json = (h: string, f: string) => JSON.parse(readFileSync(join(h, f), 'utf8'));
const FILES = ['.claude/settings.json', '.codex/hooks.json', '.cursor/hooks.json', '.claude/keybindings.json'];

/** 앱 셋과 켜 둔 자동화가 있고 정품 오르카도 있는 집. 정품은 speak 로 정한 것만 답하고, 정하지 않으면 꺼져 있는 것이다 */
function set() {
  const h = home(), put = (f: string, v: unknown) => { mkdirSync(dirname(join(h, f)), { recursive: true }); writeFileSync(join(h, f), typeof v === 'string' ? v : JSON.stringify(v)); };
  for (const n of ['ADE', 'ADE Host', 'ADE Computer Use']) mkdirSync(join(h, 'Applications', `${n}.app`), { recursive: true });
  put('state/autos.json', [{ on: true }]);
  // ADE 의 값을 물려받으면 ADE 의 세션을 답한다
  put('orca', `#!/bin/sh\necho "$*" >> "${h}/calls"\n[ -z "$ORCA_CLI_COMMAND" ] || { echo '{"result":{"terminals":[{"connected":true}],"automations":[]}}'; exit; }\nexec cat "${h}/$1.json"\n`);
  chmodSync(join(h, 'orca'), 0o755);
  const speak = (open: number | null, on: boolean | null) => {
    for (const f of ['terminal.json', 'automations.json']) rmSync(join(h, f), { force: true });
    if (open !== null) put('terminal.json', { result: { terminals: Array(open).fill({ connected: true }) } });
    if (on !== null) put('automations.json', { result: { automations: [{ name: '아침 점검', enabled: on }] } });
  };
  const was = readFileSync(join(h, FILES[0]), 'utf8'), no = (...why: string[]) => { const { code, out } = run(h, 'apply'); assert.deepEqual([code, out.split('\n').slice(0, -1)], [1, ['아직 준비되지 않아 고치지 않았습니다.', ...why.map((w) => `  ${w}`)]]); assert.equal(readFileSync(join(h, FILES[0]), 'utf8'), was); };
  return { h, put, speak, no, looked: join(h, 'state/leave-orca/looked.json') };
}
const ON = '오르카가 켜져 있음. 지운 훅을 다시 써 넣으니 끈 뒤에 apply 하십시오', OFF = '오르카가 꺼져 있어 남은 세션과 자동화를 알 수 없음. 켜고 이 명령을 한 번 돌려 본 뒤, 끄고 한 시간 안에 다시 하십시오';

test('보기만 할 때는 아무것도 바꾸지 않는다', () => {
  const h = home(), was = FILES.map((f) => readFileSync(join(h, f), 'utf8'));
  const { code, out } = run(h);
  assert.equal(code, 0);
  assert.match(out, /Claude 에 심긴 오르카 훅 3개/);
  assert.deepEqual(FILES.map((f) => readFileSync(join(h, f), 'utf8')), was);
  assert.equal(existsSync(join(h, '.local/bin/orca')), false);
});

test('준비가 덜 됐으면 고치지 않는다', () => {
  const h = home(), was = readFileSync(join(h, FILES[0]), 'utf8'), { code, out } = run(h, 'apply');
  assert.equal(code, 1);
  assert.match(out, /아직 준비되지 않아/);
  assert.equal(readFileSync(join(h, FILES[0]), 'utf8'), was);
});

test('오르카를 끈 뒤에는 켜져 있을 때 본 것으로 가린다', async () => {
  const { h, put, speak, no, looked } = set(), was = readFileSync(join(h, FILES[0]), 'utf8');
  no(OFF);
  speak(1, true);
  no('오르카에 남은 세션 1개', '오르카에서 켜져 있는 자동화 1개: 아침 점검', ON);
  assert.match(readFileSync(join(h, 'calls'), 'utf8'), /^terminal list --limit 1000 --json$/m, '기본 개수에서 잘린 목록으로 가리지 않는다');
  // 켜 둔 채로 고치면 오르카가 훅을 다시 써 넣는다
  speak(0, false);
  no(ON);
  assert.match(run(h).out, /됨 {3}오르카에 남은 세션 0개\n {2}됨 {3}오르카에서 켜져 있는 자동화 0개\n {2}아직 오르카가 켜져 있음/);
  // 하나만 답하면 못 받은 쪽은 모르는 것이다. 앞서 본 것으로 메우지 않는다
  speak(0, null);
  no('오르카가 켜져 있는 자동화를 답하지 않음', ON);
  speak(null, false);
  no('오르카가 남은 세션을 답하지 않음', ON);
  // 이제 오르카를 끄신다
  speak(null, null);
  const { at, ...rest } = JSON.parse(readFileSync(looked, 'utf8')), saw = `(${new Date(at).toLocaleTimeString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 5)}에 본 것)`;
  put('state/leave-orca/looked.json', { at: at - 3700_000, ...rest });
  no(OFF);
  put('state/leave-orca/looked.json', '{ 쓰다 만 것');
  no(OFF);
  put('state/leave-orca/looked.json', { at, ...rest, open: 2 });
  no(`오르카에 남은 세션 2개 ${saw}`);
  put('state/leave-orca/looked.json', { at, ...rest });
  // 켜져 있는데 맥이 바빠 답하지 못한 것은 끈 것이 아니다
  const bin = join(h, 'Orca.app/Contents/MacOS');
  mkdirSync(bin, { recursive: true });
  for (const n of ['Orca', 'orca-provider-exec']) symlinkSync('/bin/sleep', join(bin, n));
  const [app, session] = ['Orca', 'orca-provider-exec'].map((n) => spawn(join(bin, n), ['60']));
  await Promise.all([once(app, 'spawn'), once(session, 'spawn')]);
  no('오르카가 남은 세션을 답하지 않음', '오르카가 켜져 있는 자동화를 답하지 않음', ON);
  app.kill();
  await once(app, 'exit');
  // 앱을 꺼도 세션을 붙든 것은 남는다. 그것은 훅을 다시 써 넣지 않는다
  assert.equal(run(h, 'apply').code, 0);
  session.kill();
  assert.doesNotMatch(readFileSync(join(h, FILES[0]), 'utf8'), /\.orca\//);
  assert.equal(run(h, 'undo').code, 0);
  assert.equal(readFileSync(join(h, FILES[0]), 'utf8'), was);
});

test('오르카에만 있는 꺼진 대화와 봇은 알려 드리기만 하고 막지 않는다', async () => {
  const { h, put, speak } = set(), o = await fakeOrca({ home: h, wait: async () => { throw new Error('띄우지 않는다'); } }), notes = (out: string) => out.split('\n').filter((l) => /오르카에만|옮기지 않은|옮길 수 없는/.test(l)).map((l) => l.trim());
  o.end();
  speak(0, false);
  run(h);
  speak(null, null);
  assert.match(run(h).out, /참고 오르카의 기록을 읽지 못해 옮기지 않은 꺼진 대화가 있는지 모름/, '기록이 없으면 「없음」이 아니라 「모름」이다');
  o.write('tabsByWorktree', 'repo::/x', [{ id: 'a1' }]);
  for (const sid of ['남은-대화', '옮긴-대화', '닫은-대화', '기록이-지워진-대화']) { o.asleep(`a1:${sid}`, sid, h); if (!sid.startsWith('기록')) put(`.claude/projects/x/${sid}.jsonl`, '{}\n'); }
  put('state/tabs.json', { tabs: [], terms: { term_a: { sid: '옮긴-대화' } }, closed: [{ term: 'other_b', sid: '닫은-대화' }] });
  put('.orca/bots/bot-1/bot.json', { name: '비서', agent: 'claude' });
  put('.orca/bots/bot-2/bot.json', { name: '옮긴 봇' });
  put('.local/share/ade/bots/옮긴 봇/bot.json', { name: '옮긴 봇' });
  put('.orca/bots/bot-3/bot.json', { name: '코덱스 봇', agent: 'codex' });
  const want = ['오르카에만 있는 꺼진 Claude 대화 1개. 쓰실 것은 오르카를 지우시기 전에 ADE 에서 ⌘K → 「오르카」로 옮기십시오', '옮기지 않은 봇 1개(비서). ADE 왼쪽 「봇」의 「+」에서 옮깁니다', 'ADE 로 옮길 수 없는 봇 1개. 오르카를 지우시면 함께 사라집니다: 코덱스 봇(Claude 봇이 아닙니다(codex))'], { code, out } = run(h, 'apply');
  assert.deepEqual([notes(run(h).out), code, notes(out)], [want.map((w) => `참고 ${w}`), 0, want]);
  assert.match(out, /오르카를 지우시기 전에 볼 것\n/);
  // 오르카가 기록의 모양을 바꿨다
  put('Library/Application Support/Orca/profiles/local-default/profile-state.db', '모르는 꼴');
  assert.match(run(h).out, /참고 오르카의 기록을 읽지 못해/);
});

test('오르카의 훅만 빠지고 은석님 것과 권한은 그대로다', () => {
  const h = home();
  assert.equal(run(h, 'apply', '--anyway').code, 0);
  const s = json(h, '.claude/settings.json');
  assert.deepEqual(s.hooks, { PreToolUse: [mine, { hooks: [mine.hooks[0]] }] });
  assert.equal(s.model, 'opus');
  assert.equal(s.theme, 'custom:orca');
  assert.deepEqual(json(h, '.cursor/hooks.json').hooks, { stop: [{ command: 'mine.sh' }] });
  assert.deepEqual(json(h, '.claude/keybindings.json').bindings, []);
  assert.equal(statSync(join(h, '.codex/hooks.json')).mode & 0o777, 0o644);
  assert.equal(readlinkSync(join(h, '.local/bin/orca')), join(TOOL, '../../bin/orca'));
  assert.match(run(h).out, /고칠 것\n {2}없습니다/);
});

test('되돌리면 글자 하나까지 처음과 같다. 있던 orca 연결도 돌아온다', () => {
  const h = home(), was = FILES.map((f) => readFileSync(join(h, f), 'utf8'));
  mkdirSync(join(h, '.local/bin'), { recursive: true });
  symlinkSync('/somewhere/orca', join(h, '.local/bin/orca')); // 끊긴 연결도 은석님 것이다
  run(h, 'apply', '--anyway');
  assert.notEqual(readlinkSync(join(h, '.local/bin/orca')), '/somewhere/orca');
  assert.equal(run(h, 'undo').code, 0);
  assert.deepEqual(FILES.map((f) => readFileSync(join(h, f), 'utf8')), was);
  assert.equal(lstatSync(join(h, '.local/bin/orca')).isSymbolicLink() && readlinkSync(join(h, '.local/bin/orca')), '/somewhere/orca');
  assert.match(run(h, 'undo').out, /되돌릴 사본이 없습니다/);
});

test('되돌리기는 그 뒤에 고치신 것을 덮지 않고, 옛 사본의 자리를 알린다', () => {
  const h = home(), f = join(h, FILES[0]), cursor = readFileSync(join(h, FILES[2]), 'utf8'), link = join(h, '.local/bin/orca');
  run(h, 'apply', '--anyway');
  const later = JSON.stringify({ ...json(h, FILES[0]), permissions: { deny: ['Bash(rm:*)'] } });
  writeFileSync(f, later);
  rmSync(link);
  symlinkSync('/elsewhere/orca', link);
  const { out } = run(h, 'undo'), kept = /그때의 사본: (.*)/.exec(out)?.[1];
  assert.deepEqual([readFileSync(f, 'utf8'), readlinkSync(link), readFileSync(join(h, FILES[2]), 'utf8')], [later, '/elsewhere/orca', cursor]);
  assert.match(readFileSync(kept!, 'utf8'), /\.orca\/agent-hooks/);
});

test('깨진 설정 파일은 고치지 않고 멈춘다', () => {
  const h = home();
  writeFileSync(join(h, '.claude/settings.json'), '{ "hooks": ');
  const { code, out } = run(h, 'apply', '--anyway');
  assert.notEqual(code, 0);
  assert.match(out, /읽지 못했습니다/);
  assert.equal(readFileSync(join(h, '.claude/settings.json'), 'utf8'), '{ "hooks": ');
});

// 오르카를 걷어내는 도구. 은석님의 훅은 하나도 잃지 않고, 되돌리면 처음과 한 글자도 다르지 않아야 한다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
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
  const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', env: { ...process.env, ADE_HOME: h, GYEOLJAE_STATE: join(h, 'state'), ADE_REAL_ORCA: join(h, 'no-orca') } });
  return { code: r.status, out: r.stdout + r.stderr };
};
const json = (h: string, f: string) => JSON.parse(readFileSync(join(h, f), 'utf8'));
const FILES = ['.claude/settings.json', '.codex/hooks.json', '.cursor/hooks.json', '.claude/keybindings.json'];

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

test('되돌리면 글자 하나까지 처음과 같다. 있던 orca 연결도 돌아온다', async () => {
  const h = home(), was = FILES.map((f) => readFileSync(join(h, f), 'utf8'));
  mkdirSync(join(h, '.local/bin'), { recursive: true });
  const { symlinkSync } = await import('node:fs');
  symlinkSync('/somewhere/orca', join(h, '.local/bin/orca')); // 끊긴 연결도 은석님 것이다
  run(h, 'apply', '--anyway');
  assert.notEqual(readlinkSync(join(h, '.local/bin/orca')), '/somewhere/orca');
  assert.equal(run(h, 'undo').code, 0);
  assert.deepEqual(FILES.map((f) => readFileSync(join(h, f), 'utf8')), was);
  assert.equal(lstatSync(join(h, '.local/bin/orca')).isSymbolicLink() && readlinkSync(join(h, '.local/bin/orca')), '/somewhere/orca');
  assert.match(run(h, 'undo').out, /되돌릴 사본이 없습니다/);
});

test('깨진 설정 파일은 고치지 않고 멈춘다', () => {
  const h = home();
  writeFileSync(join(h, '.claude/settings.json'), '{ "hooks": ');
  const { code, out } = run(h, 'apply', '--anyway');
  assert.notEqual(code, 0);
  assert.match(out, /읽지 못했습니다/);
  assert.equal(readFileSync(join(h, '.claude/settings.json'), 'utf8'), '{ "hooks": ');
});

// `orca computer` 를 진짜 프로세스(bin/orca)로 돌린다. 도우미는 규약만 흉내 낸 가짜이고, 화면은 건드리지 않는다.
// 만들어 둔(dist/, ~/.cache/ade/app) 도우미나 ~/Applications 에 넣은 도우미가 있으면 그것으로 토큰 검사와 스스로 꺼짐도 때려 본다.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { scratch } from './scratch.ts';

const BIN = new URL('../bin/orca', import.meta.url).pathname;
const REAL = [new URL('../dist', import.meta.url).pathname, join(homedir(), '.cache/ade/app'), join(homedir(), 'Applications')].map((d) => join(d, 'ADE Computer Use.app')).find((p) => existsSync(p)) ?? '';

// 가짜 도우미. 곁의 mode.json 대로 답하고, 받은 것은 log 에 한 줄씩 남긴다
const FAKE = `#!${process.execPath}
const fs = require('node:fs'), net = require('node:net'), path = require('node:path');
const here = __dirname, args = process.argv.slice(2);
const mode = () => { try { return JSON.parse(fs.readFileSync(path.join(here, 'mode.json'), 'utf8')); } catch { return {}; } };
const log = (o) => fs.appendFileSync(path.join(here, 'log'), JSON.stringify(o) + '\\n');
if (args[0] === '--permission-status') { console.log(JSON.stringify({ accessibility: 'granted', screenshots: 'granted', sessionLocked: false, ...mode().status })); process.exit(0); }
const [, socketPath, , tokenPath, , idle] = args;
const token = fs.readFileSync(tokenPath, 'utf8');
log({ start: process.pid, idle, env: Object.keys(process.env) });
const tree = () => 'App=fake\\n\\n0 standard window w\\n\\t1 checkbox Agree, Value: ' + (mode().value ?? 0) + '\\n' + Array.from({ length: 20 }, (_, i) => '\\t' + (i + 2) + ' text row ' + i).join('\\n');
const snapshot = () => ({ snapshot: { id: String(Math.random()), app: { name: 'Fake', bundleId: 'x.fake', pid: 7 }, window: { id: 3, index: 0, title: 'w', width: 10, height: 10 }, treeText: tree(), elementCount: 22, focusedElementId: null, coordinateSpace: 'window' },
  screenshot: mode().shot ? { data: Buffer.from('png').toString('base64'), format: 'png', width: 1, height: 1, scale: 1 } : null,
  screenshotStatus: mode().shot ? { state: 'captured' } : { state: 'skipped', reason: 'no_screenshot_flag' } });
const caps = { provider: 'fake', protocolVersion: 1, platform: 'darwin', providerVersion: '1', supports: { apps: { list: true, launch: true }, windows: { list: true }, observation: {}, actions: { click: true, performAction: true, scroll: true, drag: true, typeText: true, typeTextElement: true, pressKey: true, hotkey: true, pasteText: true, setValue: true } } };
net.createServer((socket) => {
  let rest = '';
  socket.on('data', (chunk) => {
    const lines = (rest + chunk).split('\\n'); rest = lines.pop();
    for (const line of lines) {
      const r = JSON.parse(line);
      const answer = (result) => socket.write(JSON.stringify({ id: r.id, ok: true, result }) + '\\n');
      if (r.token !== token) { socket.write(JSON.stringify({ id: r.id, ok: false, error: { code: 'permission_denied', message: 'invalid computer-use agent token' } }) + '\\n'); continue; }
      if (r.method !== 'handshake') log({ method: r.method, params: r.params });
      if (r.method === 'terminate') process.exit(0);
      if (r.method === 'handshake') answer(caps);
      else if (mode().error) socket.write(JSON.stringify({ id: r.id, ok: false, error: mode().error }) + '\\n');
      else if (r.method === 'listApps') answer({ apps: [{ name: 'Fake', bundleId: 'x.fake', pid: 7 }] });
      else if (r.method === 'getAppState') answer(snapshot());
      else answer({ ...snapshot(), action: { path: 'synthetic' } });
    }
  });
}).listen(socketPath);
setTimeout(() => process.exit(0), 60000);
`;

type Out = { code: number; out: string; err: string; json: any };

function setup(t: TestContext) {
  const root = scratch('cu-');
  const app = join(root, 'ADE Computer Use.app'), bin = join(app, 'Contents', 'MacOS');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'ade-computer-use'), FAKE);
  chmodSync(join(bin, 'ade-computer-use'), 0o755);
  const env: NodeJS.ProcessEnv = { ...process.env, ADE_NODE: process.execPath, ADE_COMPUTER_APP: app, ADE_COMPUTER_DIR: join(root, 'run'), ADE_COMPUTER_SCREENSHOT_TMPDIR: join(root, 'shots'), SECRET_TOKEN: 'do-not-pass', ADE_REAL_ORCA: join(root, 'real-orca') };
  const log = (): any[] => existsSync(join(bin, 'log')) ? readFileSync(join(bin, 'log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  const starts = () => log().filter((l) => l.start);
  const run = (args: string[], stdin?: string) => new Promise<Out>((done) => {
    const child = execFile(process.execPath, [BIN, 'computer', ...args], { env, cwd: root }, (error, out, err) => {
      let json: any = null;
      try { json = JSON.parse(out); } catch { /* 글로 찍은 것 */ }
      done({ code: error ? Number(error.code) : 0, out, err, json });
    });
    child.stdin!.end(stdin ?? '');
  });
  const mode = (o: object) => writeFileSync(join(bin, 'mode.json'), JSON.stringify(o));
  const kill = () => { for (const s of starts()) try { process.kill(s.start); } catch { /* 이미 꺼졌다 */ } };
  t.after(kill);
  return { root, env, app, run, log, starts, mode, kill };
}

test('정품 모양으로 답하고, 처음 띄운 도우미를 이어 쓴다', async (t) => {
  const c = setup(t);
  const caps = await c.run(['capabilities', '--json']);
  assert.equal(caps.code, 0, caps.err);
  assert.deepEqual(Object.keys(caps.json), ['id', 'ok', 'result', '_meta']);
  assert.equal(caps.json.result.supports.observation.treeDiff, true);
  assert.equal(typeof caps.json._meta.runtimeId, 'string');
  const apps = await c.run(['list-apps']);
  assert.match(apps.out, /^Fake {2}pid:7 {2}x\.fake\n$/);
  assert.equal(c.starts().length, 1);
  assert.equal(c.starts()[0].idle, '600');
  // 도우미는 부른 세션의 열쇠를 물려받지 않는다
  assert.ok(!c.starts()[0].env.includes('SECRET_TOKEN'));
});

test('정품이 깔려 있는 동안: 도우미가 없거나 허락받기 전이면 정품이, 허락받은 뒤에는 우리 것이 한다', async (t) => {
  const c = setup(t);
  writeFileSync(c.env.ADE_REAL_ORCA!, '#!/bin/sh\necho "real $*"\n/bin/cat\nexit 7\n');
  chmodSync(c.env.ADE_REAL_ORCA!, 0o755);
  const paste = ['paste-text', '--app', 'x.fake', '--text-stdin'];
  c.mode({ status: { accessibility: 'not-granted' } });
  const before = await c.run(paste, '붙일 글');
  assert.deepEqual([before.code, before.out, before.err], [7, 'real computer paste-text --app x.fake --text-stdin\n붙일 글', '']);
  assert.equal(c.log().length, 0, '우리 도우미는 뜨지 않는다');
  // 허락을 받을 자리는 정품이 아니라 우리 도우미다
  c.env.ADE_COMPUTER_OPEN = '/usr/bin/true';
  assert.equal((await c.run(['permissions', '--json'])).json.result.helperAppPath, c.app);
  c.mode({});
  assert.equal((await c.run([...paste, '--json'], '붙일 글')).json.ok, true);
  assert.deepEqual(c.log().filter((l) => l.method).map((l) => [l.method, l.params.text]), [['pasteText', '붙일 글']]);
  c.env.ADE_COMPUTER_APP = join(c.root, 'none.app');
  c.env.HOME = c.root;
  assert.match((await c.run(['list-apps'])).out, /^real computer list-apps/);
});

test('여러 세션이 한꺼번에 불러도 도우미는 하나다', async (t) => {
  const c = setup(t);
  const all = await Promise.all(Array.from({ length: 8 }, () => c.run(['list-apps', '--json'])));
  for (const r of all) assert.equal(r.code, 0, r.out + r.err);
  assert.equal(c.starts().length, 1);
  assert.equal(new Set(all.map((r) => r.json._meta.runtimeId)).size, 1);
});

test('도우미가 죽어 있거나 잠금이 남아 있어도 새로 띄운다', async (t) => {
  const c = setup(t);
  assert.equal((await c.run(['list-apps'])).code, 0);
  c.kill();
  await sleep(100);
  const current = readdirSync(c.env.ADE_COMPUTER_DIR!).find((n) => n.startsWith('current-'))!;
  writeFileSync(join(c.env.ADE_COMPUTER_DIR!, `start-${current.slice('current-'.length)}.lock`), '999999');
  const again = await c.run(['list-apps']);
  assert.equal(again.code, 0, again.err);
  assert.equal(c.starts().length, 2);
});

test('동작은 명령 사이에 트리 비교가 이어진다', async (t) => {
  const c = setup(t);
  await c.run(['get-app-state', '--app', 'x.fake', '--no-screenshot']);
  c.mode({ value: 1 });
  const click = await c.run(['click', '--app', 'x.fake', '--element-index', '1', '--no-screenshot', '--json']);
  assert.equal(click.code, 0, click.out);
  assert.match(click.json.result.snapshot.treeText, /Changes since the previous snapshot/);
  assert.match(click.json.result.snapshot.treeText, /~ \t1 checkbox Agree, Value: 1/);
  assert.deepEqual(click.json.result.action.verification, { state: 'unverified', reason: 'synthetic_input' });
  // 다른 이름 공간은 남의 기준을 쓰지 않는다
  const other = await c.run(['click', '--app', 'x.fake', '--element-index', '1', '--session', 'other', '--json']);
  assert.doesNotMatch(other.json.result.snapshot.treeText, /Changes since/);
  const sent = c.log().filter((l) => l.method === 'click');
  assert.equal(sent[0].params.elementIndex, 1);
  assert.match(sent[0].params.worktree, /^path:/);
  assert.equal(sent[1].params.session, 'other');
});

test('화면 그림은 파일로 내리고, stdin 글을 그대로 넘긴다', async (t) => {
  const c = setup(t);
  c.mode({ shot: true });
  const state = await c.run(['get-app-state', '--app', 'x.fake', '--json']);
  assert.equal(state.json.result.screenshot.data, undefined);
  assert.equal(readFileSync(state.json.result.screenshot.path, 'utf8'), 'png');
  const typed = await c.run(['type-text', '--app', 'x.fake', '--text-stdin', '--json'], '가 $(x)\n');
  assert.equal(typed.code, 0, typed.out);
  assert.equal(c.log().find((l) => l.method === 'typeText').params.text, '가 $(x)\n');
});

test('위험한 단축키는 도우미에 닿기 전에 거절한다', async (t) => {
  const c = setup(t);
  for (const key of ['cmd+q', 'Command+Shift+Q', 'CmdOrCtrl+Q', 'meta+option+esc', 'cmd+shift+delete', 'ctrl+cmd+q']) {
    const r = await c.run(['hotkey', '--app', 'x.fake', '--key', key, '--json']);
    assert.equal(r.code, 1, key);
    assert.equal(r.json.error.code, 'system_shortcut_blocked', key);
    assert.ok(r.json.error.data.nextSteps.length);
  }
  // 보이지 않는 글자를 섞어도 넘어가지 않는다
  assert.equal((await c.run(['hotkey', '--app', 'x.fake', '--key', 'cmd+q\u200b', '--json'])).json.ok, false);
  assert.equal(c.starts().length, 0);
  // 사용자가 시킨 것이라 밝히면 보낸다
  assert.equal((await c.run(['hotkey', '--app', 'x.fake', '--key', 'cmd+q', '--allow-system-shortcut'])).code, 0);
  assert.equal(c.log().filter((l) => l.method === 'hotkey').length, 1);
});

test('잘못된 인자는 도우미를 띄우지 않고 정품과 같은 모양으로 거절한다', async (t) => {
  const c = setup(t);
  const bad: [string[], RegExp][] = [
    [['click', '--app', 'x'], /requires --element-index or both --x and --y/],
    [['click', '--app', 'x', '--element-index', '1', '--x', '2', '--y', '2'], /either --element-index or coordinate flags/],
    [['click', '--element-index', '1'], /Missing required --app/],
    [['click', '--app', 'x', '--element-index', '-1'], /non-negative integer/],
    [['click', '--app', 'x', '--element-index', '1', '--mouse-button', 'back'], /expected left, right, or middle/],
    [['click', '--app', 'x', '--element-index', '1', '--window-id', '1', '--window-index', '0'], /not both/],
    [['get-app-state', '--app', 'x', '--element-index'], /requires a value/],
    [['press-key', '--app', 'x', '--key', 'cmd+a'], /one key only/],
    [['hotkey', '--app', 'x', '--key', 'a'], /modifier and one key/],
    [['scroll', '--app', 'x', '--element-index', '1', '--direction', 'sideways'], /Unsupported --direction/],
    [['drag', '--app', 'x', '--from-x', '1'], /require --from-x, --from-y/],
    [['type-text', '--app', 'x', '--text', 'a', '--text-stdin'], /not both/],
    [['wait', '--app', 'x'], /exactly one of/],
    [['hotkey', '--app', 'x', '--key', 'cmd+a', '--bogus', '1'], /Unknown flag --bogus for command: computer hotkey/],
    [['frobnicate'], /Unknown command: computer frobnicate/],
    [['list-apps', '--environment', 'prod'], /이 맥만/],
  ];
  for (const [args, message] of bad) {
    const r = await c.run([...args, '--json']);
    assert.equal(r.code, 1, args.join(' '));
    assert.deepEqual([r.json.id, r.json.error.code, r.json._meta.runtimeId], ['local', 'invalid_argument', null], args.join(' '));
    assert.match(r.json.error.message, message);
  }
  const text = await c.run(['click', '--app', 'x']);
  assert.equal(text.code, 1);
  assert.equal(text.out, '');
  assert.match(text.err, /both --x and --y\nNext step: /);
  assert.equal(c.starts().length, 0);
  assert.match((await c.run(['click', '--help'])).out, /Usage: orca computer click/);
  assert.match((await c.run([])).out, /get-app-state/);
});

test('권한이 없으면 어디서 허락할지 한국어로 알리고 실패한다', async (t) => {
  const c = setup(t);
  c.mode({ error: { code: 'permission_denied', message: 'Accessibility permission is required for ADE Computer Use. …' } });
  const r = await c.run(['get-app-state', '--app', 'x.fake', '--json']);
  assert.equal(r.code, 1);
  assert.equal(r.json.error.code, 'permission_denied');
  assert.match(r.json.error.message, /손쉬운 사용.*시스템 설정|시스템 설정.*손쉬운 사용/);
  assert.match(r.json.error.data.nextSteps[0], /허락/);
  assert.notEqual(r.json.id, 'local');
});

test('permissions 는 빠진 것이 있을 때만 안내 창을 연다', async (t) => {
  const c = setup(t);
  const opened = join(c.root, 'opened');
  const open = join(c.root, 'open');
  writeFileSync(open, `#!/bin/sh\nprintf '%s\\n' "$@" > '${opened}'\n`);
  chmodSync(open, 0o755);
  c.env.ADE_COMPUTER_OPEN = open;
  const all = await c.run(['permissions', '--json']);
  assert.equal(all.json.result.launchedHelper, false, all.out);
  assert.equal(all.json.result.nextStep, null);
  await sleep(200);
  assert.ok(!existsSync(opened));
  c.mode({ status: { screenshots: 'not-granted' } });
  const missing = await c.run(['permissions', '--json']);
  assert.equal(missing.json.result.launchedHelper, true);
  assert.match(missing.json.result.nextStep, /화면 및 시스템 오디오 녹음/);
  for (let i = 0; i < 100 && !existsSync(opened); i++) await sleep(20);
  assert.deepEqual(readFileSync(opened, 'utf8').trim().split('\n'), ['-n', c.app, '--args', '--permissions', '--locale', 'ko']);
  c.mode({ status: { sessionLocked: true } });
  assert.equal((await c.run(['permissions', '--json'])).json.error.code, 'screen_locked');
});

test('도우미 앱이 없으면 만드는 법을 알린다', async (t) => {
  const c = setup(t);
  c.env.ADE_COMPUTER_APP = join(c.root, '없음.app');
  c.env.HOME = c.root;
  const r = await c.run(['list-apps', '--json']);
  assert.equal(r.code, 1);
  assert.match(r.json.error.message, /README 「켜기」/);
});

test('진짜 도우미는 토큰이 틀리면 받지 않고, 조용하면 스스로 꺼지며 치운다', { skip: !REAL && '만들거나 넣은 도우미가 없습니다' }, async (t) => {
  const c = setup(t);
  c.env.ADE_COMPUTER_APP = REAL;
  c.env.ADE_COMPUTER_IDLE = '2';
  const caps = await c.run(['capabilities', '--json']);
  assert.equal(caps.code, 0, caps.out);
  const dir = join(c.env.ADE_COMPUTER_DIR!, caps.json._meta.runtimeId);
  for (const token of ['wrong', undefined]) {
    const reply = await new Promise<any>((done, fail) => {
      const socket = createConnection(join(dir, 's'), () => socket.write(`${JSON.stringify({ id: 1, method: 'listApps', params: {}, token })}\n`));
      socket.once('data', (d) => { socket.end(); done(JSON.parse(String(d).split('\n')[0]!)); });
      socket.once('error', fail);
    });
    assert.deepEqual([reply.ok, reply.error.code], [false, 'permission_denied']);
  }
  // 연결이 다 끊겨도 바로 꺼지지 않고 다음 명령이 이어 쓴다
  assert.equal((await c.run(['capabilities', '--json'])).json._meta.runtimeId, caps.json._meta.runtimeId);
  const apps = await c.run(['list-apps', '--json']);
  assert.ok(apps.json.ok && apps.json.result.apps.length, apps.out);
  for (let i = 0; i < 100 && existsSync(dir); i++) await sleep(100);
  assert.ok(!existsSync(dir), '2초 동안 조용하면 꺼지고 제 폴더를 치운다');
});

// 손쉬운 사용·화면 기록을 허락받을 앱이다. 아무 프로그램이나 제 코드를 끼워 띄우면 그 허락을 빌리게 된다
test('진짜 도우미에는 남의 라이브러리가 끼어들지 않는다', { skip: !REAL && '만들거나 넣은 도우미가 없습니다' }, () => {
  const dir = scratch('inj-'), lib = join(dir, 'in.dylib'), mark = join(dir, 'mark'), plain = join(dir, 'plain');
  writeFileSync(join(dir, 'in.c'), '#include <stdio.h>\n#include <stdlib.h>\n__attribute__((constructor)) static void in(void){FILE*f=fopen(getenv("INJ_MARK"),"a"); fprintf(f,"%s\\n",getprogname()); fclose(f);}\n');
  writeFileSync(join(dir, 'plain.c'), 'int main(void){return 0;}\n');
  execFileSync('/usr/bin/cc', ['-dynamiclib', '-o', lib, join(dir, 'in.c')]);
  execFileSync('/usr/bin/cc', ['-o', plain, join(dir, 'plain.c')]);
  const env = { ...process.env, DYLD_INSERT_LIBRARIES: lib, INJ_MARK: mark };
  spawnSync(plain, [], { env });
  // 인자 없이 띄우면 창도 권한 확인도 없이 13 으로 끝난다
  const r = spawnSync(join(REAL, 'Contents/MacOS/ade-computer-use'), [], { env });
  assert.equal(r.status, 13);
  assert.equal(readFileSync(mark, 'utf8'), 'plain\n', '막지 않는 프로그램에는 들어가고 도우미에는 들어가지 않는다');
});

// 하드닝이 빠진 채로 만들어지면 위 시험은 도우미를 다시 만든 사람만 보게 된다. 만들 때 막는다
test('만들기는 도우미에 하드닝이 빠졌으면 실패한다', () => {
  const dir = scratch('app-'), swift = join(dir, 'swift'), src = new URL('..', import.meta.url).pathname;
  execFileSync('/usr/bin/cc', ['-o', join(dir, 'orca-computer-use-macos'), '-x', 'c', '-'], { input: 'int main(void){return 0;}\n' });
  writeFileSync(swift, `#!/bin/sh\ncase "$*" in *--show-bin-path*) echo "${dir}";; esac\n`, { mode: 0o755 });
  const script = readFileSync(join(src, 'scripts/app.mjs'), 'utf8').replaceAll("'/usr/bin/swift'", JSON.stringify(swift));
  const build = (name: string, code: string) => {
    mkdirSync(join(dir, name, 'scripts'), { recursive: true });
    mkdirSync(join(dir, name, 'shell'));
    cpSync(join(src, 'shell/icon.icns'), join(dir, name, 'shell/icon.icns'));
    writeFileSync(join(dir, name, 'scripts/app.mjs'), code);
    return spawnSync(process.execPath, [join(dir, name, 'scripts/app.mjs'), 'computer'], { encoding: 'utf8' });
  };
  const ok = build('hard', script);
  assert.equal(ok.status, 0, ok.stderr);
  const soft = script.replace(", '--options', 'runtime')", ')');
  assert.notEqual(soft, script);
  const bad = build('soft', soft);
  assert.equal(bad.status, 1, bad.stdout);
  assert.match(bad.stderr, /하드닝/);
});

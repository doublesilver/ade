// 맥 앱을 실제로 만들어 창을 띄우지 않고(ADE_HIDDEN) 돌린다. 주 프로세스는 node 의 검사 통로로 들여다본다.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { scratch } from './scratch.ts';

const tmp = scratch('app-');
const state = join(tmp, 'state'), out = join(tmp, 'out'), home = join(tmp, 'home'), fake = join(tmp, 'repo');
const repo = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const TEST_ID = 'kr.ingstory.ade.test';
// 집을 바꿔 돌리는 시험도 받아 둔 node 를 쓰게 한다
const env = { ADE_NODE_DIST: join(homedir(), '.cache/ade/node'), ...process.env, GYEOLJAE_STATE: state, ADE_LSUI: '1' };
const run = promisify(execFile);
const script = (args: string[], more: Record<string, string> = {}) => run('/usr/bin/nice', [process.execPath, join(repo, 'scripts/app.mjs'), ...args], { env: { ...env, ...more } });
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wait = async (f: () => unknown, what: string, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await nap(50)) if (await f()) return; throw new Error(`기다리다 그만둠: ${what}`); };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sign = (bundle: string) => { const r = execFileSync('/bin/sh', ['-c', '/usr/bin/codesign -d -v "$1" 2>&1', 'sh', bundle], { encoding: 'utf8' }); return /^Identifier=(.*)$/m.exec(r)?.[1]; };

// ── 가짜 저장소: src/boot.ts 가 가짜 서버를 띄우거나 까닭을 말하고 실패한다 ──
const SERVER = `
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { writeFileSync, appendFileSync } from 'node:fs';
const state = process.env.GYEOLJAE_STATE, token = 'secret-' + process.pid;
const subs = new Set(), stat = { denied: 0, ws: [], pages: 0 };
let slow = 0, badge = 3;
const PAGE = '<!doctype html><meta charset="utf-8"><body>화면<script>window.gotos=[];ade.onGoto((p)=>gotos.push(p))</script>';
const s = createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/ctl/send') { const m = u.searchParams.get('m'); for (const c of subs) c.write('data: ' + m + '\\n\\n'); return r.end('ok'); }
  if (u.pathname === '/ctl/slow') { slow = Number(u.searchParams.get('ms')); return r.end('ok'); }
  if (u.pathname === '/ctl/stat') return r.end(JSON.stringify({ ...stat, subs: subs.size }));
  if (u.pathname === '/favicon.ico') { r.statusCode = 404; return r.end(); }
  if (u.pathname === '/hello') return r.end(createHmac('sha256', token).update('ade:' + s.address().port + ':' + u.searchParams.get('n')).digest('hex'));
  if (q.headers.authorization !== 'Bearer ' + token) { stat.denied++; r.statusCode = 401; return r.end('no'); }
  if (u.pathname === '/shell/events') {
    r.writeHead(200, { 'content-type': 'text/event-stream' });
    subs.add(r); q.on('close', () => subs.delete(r));
    return r.write('data: {"type":"badge","count":' + badge + '}\\n\\n');
  }
  stat.pages++;
  setTimeout(() => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(PAGE); }, slow);
});
s.on('upgrade', (q, sock) => { stat.ws.push(q.headers.authorization === 'Bearer ' + token); sock.destroy(); });
s.listen(0, '127.0.0.1', () => {
  writeFileSync(state + '/conn.json', JSON.stringify({ url: 'http://127.0.0.1:' + s.address().port, token }), { mode: 0o600 });
  appendFileSync(state + '/server-pids', process.pid + '\\n');
});
`;
const BOOT = `
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
const state = process.env.GYEOLJAE_STATE;
appendFileSync(state + '/boots', Date.now() + '\\n');
if (existsSync(state + '/refuse')) { console.error('설정 파일을 읽지 못했습니다'); console.error('    at english (stack.js:1)'); process.exit(1); }
spawn(process.execPath, [new URL('../server.mjs', import.meta.url).pathname], { detached: true, stdio: 'ignore' }).unref();
`;
const lines = (f: string) => (existsSync(join(state, f)) ? readFileSync(join(state, f), 'utf8').trim().split('\n').map(Number) : []);
const serverPid = () => lines('server-pids').at(-1)!;
const conn = () => JSON.parse(readFileSync(join(state, 'conn.json'), 'utf8')) as { url: string; token: string };
const ctl = async (path: string) => (await fetch(conn().url + path)).text();
const push = (m: object) => ctl(`/ctl/send?m=${encodeURIComponent(JSON.stringify(m))}`);
const stat = async () => JSON.parse(await ctl('/ctl/stat')) as { denied: number; ws: boolean[]; pages: number; subs: number };

// ── 앱 띄우기와 주 프로세스 들여다보기 ──
type App = { p: ChildProcess; main: <T = any>(expression: string) => Promise<T>; page: <T = any>(expression: string) => Promise<T>; quit: () => Promise<void> };
let launched: App | null = null;
async function launch(bundle: string): Promise<App> {
  const p = spawn(join(bundle, 'Contents/MacOS/ADE'), ['--inspect=0'], { env: { ...env, ADE_HIDDEN: '1' }, stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise<string>((ok, no) => {
    let s = '';
    p.stderr!.on('data', (d) => { s += d; const m = /Debugger listening on (ws:\/\/\S+)/.exec(s); if (m) ok(m[1]); });
    p.on('exit', () => no(new Error(`앱이 바로 꺼졌습니다\n${s}`)));
  });
  const sock = new WebSocket(url);
  await new Promise((r) => sock.addEventListener('open', r));
  let id = 0;
  const pending = new Map<number, (v: any) => void>();
  sock.addEventListener('message', (e) => { const m = JSON.parse(String(e.data)); pending.get(m.id)?.(m.result ?? m.error); pending.delete(m.id); });
  const main = async <T>(expression: string): Promise<T> => {
    const r = await new Promise<any>((ok) => { pending.set(++id, ok); sock.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
    if (r.exceptionDetails || !r.result) throw new Error(r.exceptionDetails?.exception?.description ?? r.message);
    return r.result.value as T;
  };
  await wait(() => main(`!!process.getBuiltinModule`), '검사 통로');
  await main(`globalThis.E = process.getBuiltinModule('module').createRequire(process.execPath)('electron'); E.app.whenReady().then(() => 1)`);
  // 실제 알림과 실제 브라우저는 띄우지 않고 받아 둔다
  await main(`globalThis.shown = []; E.Notification.prototype.show = function () { shown.push(this); }; globalThis.opened = []; E.shell.openExternal = async (u) => { opened.push(u); }; 1`);
  const page = <T>(expression: string) => main<T>(`E.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(${JSON.stringify(expression)})`);
  const quit = async () => {
    const gone = new Promise((r) => p.once('exit', r));
    await main(`setTimeout(() => E.app.quit(), 0); 1`);
    sock.close();
    await gone;
  };
  return (launched = { p, main, page, quit });
}
const url = (a: App) => a.main<string>(`E.BrowserWindow.getAllWindows()[0]?.webContents.getURL() ?? ''`);
const badge = (a: App) => a.main<string>(`E.app.dock.getBadge()`);

let bundle = '';
before(async () => {
  mkdirSync(state, { recursive: true, mode: 0o700 });
  mkdirSync(join(fake, 'src'), { recursive: true });
  writeFileSync(join(fake, 'server.mjs'), SERVER);
  writeFileSync(join(fake, 'src/boot.ts'), BOOT);
  await script(['build', '--out', out]);
  // 시험 앱은 따로 이름을 붙여 은석님 앱의 설정을 건드리지 않고, 가짜 저장소를 보게 한다
  bundle = join(tmp, 'ADE.app');
  execFileSync('/bin/cp', ['-Rc', join(out, 'ADE.app'), bundle]);
  execFileSync('/usr/bin/plutil', ['-replace', 'CFBundleIdentifier', '-string', TEST_ID, join(bundle, 'Contents/Info.plist')]);
  writeFileSync(join(bundle, 'Contents/Resources/app/where.json'), JSON.stringify({ repo: fake, node: process.execPath }));
});
after(async () => {
  if (launched && alive(launched.p.pid!)) launched.p.kill('SIGKILL');
  for (const p of lines('server-pids')) if (alive(p)) process.kill(p);
  await run('/usr/bin/defaults', ['delete', TEST_ID]).catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
});

test('만든 앱: 식별자, 서명, 저장소와 node 자리, 그림, Host 의 node', () => {
  const app = join(out, 'ADE.app'), host = join(out, 'ADE Host.app');
  for (const b of [app, host]) execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', b]);
  assert.equal(sign(app), 'kr.ingstory.ade');
  assert.equal(sign(host), 'kr.ingstory.ade.host');
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', join(out, 'ADE Computer Use.app')]);
  assert.equal(sign(join(out, 'ADE Computer Use.app')), 'kr.ingstory.ade.computer');
  const where = JSON.parse(readFileSync(join(app, 'Contents/Resources/app/where.json'), 'utf8'));
  assert.equal(where.repo, repo);
  assert.ok(existsSync(where.node));
  assert.ok(existsSync(join(app, 'Contents/Resources/icon.icns')));
  assert.equal(execFileSync(join(host, 'Contents/MacOS/ADE Host'), ['--version'], { encoding: 'utf8' }).trim(), process.version);
  const uuid = (f: string) => execFileSync('/usr/bin/dwarfdump', ['--uuid', f], { encoding: 'utf8' }).split(' ')[1];
  assert.notEqual(uuid(join(app, 'Contents/MacOS/ADE')), uuid(join(repo, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')));
});

test('받은 node 가 SHASUMS256 과 다르면 앱을 내놓지 않는다', async () => {
  const bad = join(tmp, 'bad-dist'), version = `node-v${process.versions.node}-darwin-arm64.tar.gz`;
  mkdirSync(bad);
  cpSync(join(env.ADE_NODE_DIST, version), join(bad, version));
  writeFileSync(join(bad, 'SHASUMS256.txt'), `${'0'.repeat(64)}  ${version}\n`);
  await assert.rejects(script(['build', '--out', join(tmp, 'bad-out')], { ADE_NODE_DIST: bad }), /SHASUMS256 과 다릅니다/);
  assert.ok(!existsSync(join(tmp, 'bad-out')));
});

test('넣기: 켜져 있으면 거절하고, 이전 것은 휴지통으로 보내고, 같은 Host 는 건드리지 않는다', async () => {
  const at = { HOME: home }, apps = join(home, 'Applications'), trash = () => (existsSync(join(home, '.Trash')) ? readdirSync(join(home, '.Trash')) : []);
  await script(['install', '--adhoc', '--out', out], at);
  assert.equal(sign(join(apps, 'ADE.app')), 'kr.ingstory.ade');
  assert.deepEqual(trash(), []);
  // 켜진 앱 흉내: 앱 실행 파일을 창 없이 node 처럼 돌린다
  const p = spawn(join(apps, 'ADE.app/Contents/MacOS/ADE'), ['-e', 'setTimeout(() => {}, 60000)'], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore' });
  try {
    await nap(300);
    await assert.rejects(script(['install', '--adhoc', '--out', out], at), /ADE 가 켜져 있습니다/);
    assert.deepEqual(trash(), []);
  } finally { const gone = new Promise((r) => p.once('exit', r)); p.kill(); await gone; }
  const h = spawn(join(apps, 'ADE Host.app/Contents/MacOS/ADE Host'), ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    await nap(300);
    await script(['install', '--adhoc', '--out', out], at);
    assert.equal(trash().length, 1, '창 앱만 바뀌고 같은 Host 는 그대로다');
    assert.match(trash()[0], /^ADE \d+\.app$/);
  } finally { const gone = new Promise((r) => h.once('exit', r)); h.kill(); await gone; }
});

const verified = (b: string) => execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', b], { stdio: 'ignore' });
const copy = (from: string, to: string) => execFileSync('/bin/cp', ['-Rc', from, to]);

test('넣기: 복사나 확인이나 이름 바꾸기가 실패하면 쓰던 앱이 그대로 남는다', async () => {
  const h = join(tmp, 'home2'), at = { HOME: h }, apps = join(h, 'Applications');
  const trash = () => (existsSync(join(h, '.Trash')) ? readdirSync(join(h, '.Trash')) : []);
  await script(['install', '--adhoc', '--out', out], at);
  const intact = () => {
    verified(join(apps, 'ADE.app'));
    assert.deepEqual(readdirSync(apps).sort(), ['ADE Computer Use.app', 'ADE Host.app', 'ADE.app']);
    assert.deepEqual(trash(), []);
  };
  const broken = (name: string, harm: (app: string) => void) => {
    const dir = join(tmp, name);
    mkdirSync(dir);
    for (const b of ['ADE.app', 'ADE Host.app', 'ADE Computer Use.app']) copy(join(out, b), join(dir, b));
    harm(join(dir, 'ADE.app'));
    return dir;
  };
  const unreadable = broken('unreadable', (app) => chmodSync(join(app, 'Contents/Resources/app/main.mjs'), 0));
  await assert.rejects(script(['install', '--adhoc', '--out', unreadable], at));
  intact();
  const half = broken('half', (app) => rmSync(join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework')));
  await assert.rejects(script(['install', '--adhoc', '--out', half], at));
  intact();
  // 새 앱을 제자리에 놓는 순간의 실패
  const hook = join(tmp, 'no-rename.mjs');
  writeFileSync(hook, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
const real = fs.renameSync;
fs.renameSync = (a, b) => { if (a.includes('.ade-new-')) throw new Error('이름 바꾸기 실패'); return real(a, b); };
syncBuiltinESMExports();`);
  await assert.rejects(script(['install', '--adhoc', '--out', out], { ...at, NODE_OPTIONS: `--import=${hook}` }), /이름 바꾸기 실패/);
  intact();
});

test('넣기: 서명이 달라지는 앱은 넣지 않는다', async () => {
  const h = join(tmp, 'home4'), at = { HOME: h }, apps = join(h, 'Applications');
  await script(['install', '--adhoc', '--out', out], at);
  // 시험에서는 회사 인증서를 쓰지 않는다. 그 자리의 앱만 팀이 서명한 것으로 보이게 한다
  const teamed = (where: string, leaf = 'OU') => {
    const hook = join(tmp, `team-${leaf}-${Date.now()}.mjs`);
    writeFileSync(hook, `import cp from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module';
const real = cp.spawnSync;
cp.spawnSync = (f, args, o) => { const r = real(f, args, o); return args.at(-1).startsWith(${JSON.stringify(where)}) ? { ...r, stdout: r.stdout.replace(/^# designated => .*/m, 'designated => identifier "x" and anchor apple generic and certificate leaf[subject.${leaf}] = TEAM123456') } : r; };
syncBuiltinESMExports();`);
    return { ...at, NODE_OPTIONS: `--import=${hook}` };
  };
  await assert.rejects(script(['install', '--adhoc', '--out', out], teamed(apps)), /깔려 있는 앱과 서명이 다릅니다/);
  await assert.rejects(script(['install', '--adhoc', '--out', out], teamed(join(out, 'ADE Host.app'))), /세 앱의 서명이 서로 다릅니다/);
  assert.ok(!existsSync(join(h, '.Trash')), '쓰던 앱은 그대로다');
  // 서명 없던 앱을 서명한 앱으로 바꾸는 것은 된다. 서명 없는 앱은 알고 넣으실 때만 들어간다
  await assert.rejects(script(['install', '--out', out], at), /인증서로 서명하지 않은 앱입니다/);
  await script(['install', '--out', out], teamed(out));
  assert.equal(readdirSync(join(h, '.Trash')).length, 1);
  // 팀이 같아도 인증서의 종류가 다르면 허락이 풀린다
  const both = teamed(apps), other = teamed(out, 'CN');
  await assert.rejects(script(['install', '--out', out], { ...at, NODE_OPTIONS: `${both.NODE_OPTIONS} ${other.NODE_OPTIONS}` }), /깔려 있는 앱과 서명이 다릅니다/);
});

test('넣기: 기본 자리에 만든 것은 넣은 뒤 치운다', async () => {
  const h = join(tmp, 'home5'), built = join(h, '.cache/ade/app'), names = ['ADE Computer Use.app', 'ADE Host.app', 'ADE.app'];
  mkdirSync(built, { recursive: true });
  for (const b of names) copy(join(out, b), join(built, b));
  const go = () => script(['install', '--adhoc'], { HOME: h }), start = (b: string) => spawn(join(built, `${b}.app/Contents/MacOS/${b}`), ['-e', 'setTimeout(() => {}, 60000)'], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore' });
  const during = async (b: string, f: () => Promise<void>) => { const p = start(b); try { await nap(300); await f(); } finally { const gone = new Promise((r) => p.once('exit', r)); p.kill(); await gone; } };
  // 만든 자리에서 바로 열어 쓰고 계시면 지우지 않는다
  await during('ADE', async () => { await assert.rejects(go(), /ADE 가 켜져 있습니다/); await assert.rejects(script(['build'], { HOME: h }), /켜져 있는 앱이라 새로 만들지 않았습니다\(.*ADE\.app\)/); });
  assert.deepEqual([existsSync(join(h, 'Applications')), readdirSync(built).sort()], [false, names]);
  await during('ADE Host', async () => { assert.match((await go()).stdout, /돌고 있어 남겨 두었습니다: .*ADE Host\.app\n {2}꺼진 뒤에 지워 주세요/); });
  assert.deepEqual([readdirSync(join(h, 'Applications')).sort(), readdirSync(built)], [names, ['ADE Host.app']]);
  for (const b of names) if (b !== 'ADE Host.app') copy(join(out, b), join(built, b));
  await go();
  assert.deepEqual([readdirSync(join(h, 'Applications')).sort(), readdirSync(built), readdirSync(out).sort()], [names, [], names]);
});

test('넣기: 켜진 Host 가 다르면 Host 만 두고 창 앱은 바꾼다', async () => {
  const h = join(tmp, 'home3'), at = { HOME: h }, apps = join(h, 'Applications'), newer = join(tmp, 'newer');
  await script(['install', '--adhoc', '--out', out], at);
  mkdirSync(newer);
  for (const b of ['ADE.app', 'ADE Host.app', 'ADE Computer Use.app']) copy(join(out, b), join(newer, b));
  execFileSync('/usr/bin/plutil', ['-replace', 'CFBundleVersion', '-string', '0.0.1', join(newer, 'ADE Host.app/Contents/Info.plist')]);
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', join(newer, 'ADE Host.app')], { stdio: 'ignore' });
  const host = spawn(join(apps, 'ADE Host.app/Contents/MacOS/ADE Host'), ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  try {
    await nap(300);
    const { stdout } = await script(['install', '--adhoc', '--out', newer], at);
    assert.ok(stdout.includes(`ADE Host 는 그대로 두었습니다. 지금 돌고 있어 바꾸지 않았습니다. 만든 앱 셋은 ${newer} 에 남겨 두었습니다.`), stdout);
    assert.match(stdout, /launchctl bootout gui\/\d+\/kr\.ingstory\.ade\.server/);
    assert.deepEqual(readdirSync(join(h, '.Trash')).map((n) => n.replace(/ \d+\.app$/, '')), ['ADE']);
    assert.match(readFileSync(join(apps, 'ADE Host.app/Contents/Info.plist'), 'utf8'), new RegExp(process.versions.node));
    assert.doesNotMatch(readFileSync(join(apps, 'ADE Host.app/Contents/Info.plist'), 'utf8'), /0\.0\.1/);
  } finally { const gone = new Promise((r) => host.once('exit', r)); host.kill(); await gone; }
});

test('서버가 없으면 띄우려 하고, 까닭을 한국어로 보이며, 점점 뜸하게 다시 한다', async () => {
  writeFileSync(join(state, 'refuse'), '');
  const a = await launch(bundle);
  await wait(async () => (await url(a)).startsWith('file:') && (await a.page<string>(`document.body.innerText`)).includes('설정 파일을 읽지 못했습니다'), '까닭');
  const text = await a.page<string>(`document.body.innerText`);
  assert.match(text, /서버를 띄우지 못했습니다/);
  assert.ok(text.includes(join(state, 'server.log')), '기록 자리');
  assert.doesNotMatch(text, /english|Error/);
  assert.equal(await badge(a), '?');
  await wait(() => Date.now() - lines('boots')[0] > 8500, '간격 재기');
  const at = lines('boots').filter((t) => t - lines('boots')[0] < 8500);
  assert.ok(at.length >= 3 && at.length <= 4, `8.5초에 ${at.length}번 띄움`);
  assert.ok(at[2] - at[1] > at[1] - at[0] + 500, '간격이 늘어난다');

  rmSync(join(state, 'refuse'));
  await wait(async () => (await url(a)).startsWith('http') && (await badge(a)) === '3', '서버 화면');
  assert.equal(await a.main(`E.BrowserWindow.getAllWindows()[0].isVisible() || E.BrowserWindow.getFocusedWindow() !== null`), false, '시험은 창을 보이지 않는다');
});

test('열쇠는 우리 서버에만 붙고, 바깥 주소는 정해진 것만 기본 브라우저로 보낸다', async () => {
  const a = launched!;
  const seen: (string | undefined)[] = [];
  const other = createServer((q, r) => { seen.push(q.headers.authorization); r.end(); });
  await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
  try {
    await a.page(`fetch('/x').then((r) => r.text())`);
    await a.page(`fetch('http://127.0.0.1:${(other.address() as AddressInfo).port}/', { mode: 'no-cors' }).then(() => 1)`);
    await a.page(`new Promise((r) => { const w = new WebSocket('ws://' + location.host + '/ws'); w.onclose = () => r(1); })`);
    const s = await stat();
    assert.equal(s.denied, 0, '앱이 보낸 요청에는 모두 열쇠가 있다');
    assert.deepEqual(s.ws, [true]);
    assert.deepEqual(seen, [undefined], '다른 서버에는 열쇠가 가지 않는다');
    assert.equal((await fetch(conn().url + '/')).status, 401);
  } finally { other.close(); }

  const before = await url(a);
  for (const u of ['https://a.test/', 'ingstory://b', 'mailto:c@d.test', 'file:///etc/hosts', 'javascript:alert(1)', 'vscode://e', '아무 말']) await a.page(`ade.openExternal(${JSON.stringify(u)})`);
  await a.page(`window.open('http://f.test/'); window.open('ssh://g'); location.href = 'https://h.test/'; 1`);
  await wait(async () => (await a.main<string[]>(`opened`)).length >= 5, '바깥으로');
  await nap(300);
  assert.deepEqual((await a.main<string[]>(`opened`)).sort(), ['http://f.test/', 'https://a.test/', 'https://h.test/', 'ingstory://b', 'mailto:c@d.test']);
  assert.equal(await url(a), before, '앱 창은 우리 화면에 남는다');
});

test('메뉴의 단축키는 정해진 것뿐이고, 길게 누르기 창은 이 앱에서만 끈다', async () => {
  const keys = await launched!.main<string[]>(`(() => { const all = []; const walk = (m) => m.items.forEach((i) => { const k = i.accelerator || i.getDefaultRoleAccelerator?.(); if (k && i.role !== undefined) all.push(k); if (i.submenu) walk(i.submenu); }); walk(E.Menu.getApplicationMenu()); return all; })()`);
  assert.deepEqual(keys.sort(), ['Cmd+A', 'Cmd+C', 'Cmd+H', 'Cmd+M', 'Cmd+Q', 'Cmd+V', 'Cmd+X', 'Cmd+Z', 'Ctrl+Cmd+F']);
  assert.equal((await run('/usr/bin/defaults', ['read', TEST_ID, 'ApplePressAndHoldEnabled'])).stdout.trim(), '0');
});

test('알림을 누르면 그 자리로 가고, 창을 새로 만든 직후여도 화면이 읽힌 뒤에 닿는다', async () => {
  const a = launched!;
  await push({ type: 'notify', id: 'n1', title: '물음', body: '본문', path: '/s/term_1' });
  await wait(() => a.main(`shown.length === 1`), '알림');
  assert.deepEqual(await a.main(`[shown[0].title, shown[0].body]`), ['물음', '본문']);
  await a.main(`shown[0].emit('click'); 1`);
  await wait(async () => (await a.page<string[]>(`gotos`)).length === 1, '자리');
  assert.deepEqual(await a.page(`gotos`), ['/s/term_1']);

  await push({ type: 'notify', id: 'n2', title: '물음', body: '', path: '/s/term_2' });
  await wait(() => a.main(`shown.length === 2`), '둘째 알림');
  await ctl('/ctl/slow?ms=600');
  await a.main(`E.BrowserWindow.getAllWindows()[0].destroy(); shown[1].emit('click'); 1`);
  await wait(async () => (await url(a)).startsWith('http') && (await a.page<string[] | null>(`window.gotos ?? null`))?.length === 1, '새 창의 자리');
  assert.deepEqual(await a.page(`gotos`), ['/s/term_2']);

  // 화면을 다시 읽는 중에 눌러도 곧 사라질 옛 화면이 아니라 새 화면에 닿는다
  await push({ type: 'notify', id: 'n3', title: '물음', body: '', path: '/s/term_3' });
  await wait(() => a.main(`shown.length === 3`), '셋째 알림');
  await a.page(`window.old = 1`);
  const pages = (await stat()).pages;
  await push({ type: 'reload' });
  await wait(async () => (await stat()).pages > pages, '다시 읽기 시작');
  await a.main(`shown[2].emit('click'); 1`);
  await wait(async () => (await a.page<boolean>(`!window.old && window.gotos?.length === 1`)), '다시 읽은 화면의 자리');
  assert.deepEqual(await a.page(`gotos`), ['/s/term_3']);
  await ctl('/ctl/slow?ms=0');
});

test('닫기는 숨기기이고, 다시 누르면 같은 창이다. 겹친 읽기에도 대기 화면으로 가지 않는다', async () => {
  const a = launched!;
  await a.page(`window.mark = 1`);
  const id = await a.main(`const w = E.BrowserWindow.getAllWindows()[0]; w.close(); w.id`);
  await nap(200);
  assert.equal(await a.main(`E.app.emit('activate'); E.BrowserWindow.getAllWindows().map((w) => w.id).join()`), String(id));
  assert.equal(await a.page(`window.mark`), 1, '닫아도 화면은 살아 있다');

  await ctl('/ctl/slow?ms=400');
  const pages = (await stat()).pages;
  for (let i = 0; i < 3; i++) { await push({ type: 'reload' }); await nap(80); }
  await wait(async () => (await stat()).pages >= pages + 3, '세 번 읽기');
  await nap(1200);
  assert.ok((await url(a)).startsWith('http'), await url(a));
  assert.equal(await a.page(`window.mark ?? null`), null, '다시 읽었다');
  await ctl('/ctl/slow?ms=0');
});

test('Dock 숫자는 서버를 따르고, 끊기면 물음표, 포트가 바뀌어 살아나면 따라간다', async () => {
  const a = launched!;
  for (const [count, want] of [[120, '99+'], [0, ''], [7, '7']] as const) { await push({ type: 'badge', count }); await wait(async () => (await badge(a)) === want, `숫자 ${want}`); }
  const old = conn().url, boots = lines('boots').length;
  writeFileSync(join(state, 'refuse'), '');
  process.kill(serverPid());
  await wait(async () => (await badge(a)) === '?', '물음표');
  rmSync(join(state, 'refuse'));
  await wait(async () => (await badge(a)) === '3' && (await url(a)).startsWith(conn().url), '새 서버', 90_000);
  assert.notEqual(conn().url, old);
  assert.ok(lines('boots').length > boots, '끊긴 서버를 앱이 다시 띄운다');
  assert.equal((await stat()).denied, 0, '새 열쇠로 붙는다');
});

const text = (a: App) => a.page<string>(`document.body.innerText`);
const offline = async (a: App) => (await url(a)).startsWith('file:');
const recovered = async (a: App) => {
  rmSync(join(state, 'refuse'), { force: true });
  await wait(async () => (await url(a)).startsWith(conn().url) && (await badge(a)) === '3', '서버 화면으로', 90_000);
};

test('Finder 에서 끌어온 파일의 자리를 화면에 알려 준다', async () => {
  const a = launched!;
  const file = join(tmp, '보고서.pdf');
  writeFileSync(file, 'x');
  await a.page(`document.body.insertAdjacentHTML('beforeend', '<input type="file" id="f">'); 1`);
  await a.main(`(async () => {
    const d = E.BrowserWindow.getAllWindows()[0].webContents.debugger;
    d.attach('1.3');
    const { root } = await d.sendCommand('DOM.getDocument');
    const { nodeId } = await d.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '#f' });
    await d.sendCommand('DOM.setFileInputFiles', { nodeId, files: [${JSON.stringify(file)}] });
    d.detach();
  })()`);
  assert.equal(await a.page(`ade.pathOf?.(document.getElementById('f').files[0]) ?? '없음'`), file);
});

test('붙은 뒤에 서버가 죽고 다시 뜨지 못하면 대기 화면에 까닭을 보인다', async () => {
  await recovered(launched!);
  const a = launched!;
  writeFileSync(join(state, 'refuse'), '');
  process.kill(serverPid());
  await wait(async () => (await offline(a)) && (await text(a)).includes('설정 파일을 읽지 못했습니다'), '대기 화면의 까닭', 90_000); // 앞 시험들에서 다시 띄우는 간격이 늘어 있다
  assert.equal(await badge(a), '?');
  await recovered(a);
});

test('우리 포트를 다른 프로그램이 쓰면, 우리 서버인 척해도 그 화면을 띄우지 않고 열쇠도 보내지 않는다', async () => {
  await recovered(launched!);
  const a = launched!;
  const port = Number(new URL(conn().url).port), seen: (string | undefined)[] = [];
  const { token } = conn(), hellos: string[] = [];
  // 다른 번호에 우리 서버가 하나 더 떠 있는 셈 친다. 차지한 프로그램은 물음을 거기에 되물어 넘긴다
  const relayed = (n: string) => createHmac('sha256', token).update(`ade:${port + 1}:${n}`).digest('hex');
  const other = createServer((q, r) => {
    seen.push(q.headers.authorization);
    const u = new URL(q.url!, 'http://x');
    if (u.pathname === '/hello') { hellos.push(u.searchParams.get('n')!); return r.end(relayed(hellos.at(-1)!)); }
    if (u.pathname === '/shell/events') {
      if (!q.headers.authorization) { r.statusCode = 401; return r.end(); }
      r.writeHead(200, { 'content-type': 'text/event-stream' });
      return r.write('data: {"type":"badge","count":5}\n\n');
    }
    r.setHeader('content-type', 'text/html; charset=utf-8');
    r.end('<!doctype html><meta charset="utf-8">남의 개발 서버 화면');
  });
  writeFileSync(join(state, 'refuse'), '');
  const pid = serverPid();
  process.kill(pid);
  await wait(() => !alive(pid), '서버 종료');
  await new Promise<void>((r) => other.listen(port, '127.0.0.1', r));
  try {
    // 남아 있는 옛 화면이 보내는 요청에도 열쇠가 붙지 않는다
    await wait(async () => (await badge(a)) === '?', '끊김 알아채기');
    await a.page(`fetch(${JSON.stringify(conn().url + '/x')}, { mode: 'no-cors' }).then(() => 1, () => 1)`);
    // 창을 새로 만들어도 남의 화면으로 가지 않는다
    await a.main(`E.BrowserWindow.getAllWindows()[0].destroy(); E.app.emit('activate'); 1`);
    await wait(() => seen.length >= 3, '남의 서버에 물어보기', 30_000);
    await wait(async () => (await url(a)) !== '', '화면');
    await nap(1000);
    assert.ok(await offline(a), await url(a));
    assert.doesNotMatch(await text(a), /남의 개발 서버/);
    assert.deepEqual(seen.filter(Boolean), [], '열쇠가 나가지 않는다');
    assert.ok(hellos.length >= 2 && new Set(hellos).size === hellos.length && hellos.every((n) => /^[0-9a-f]{32}$/.test(n)), '물을 때마다 새 값이다');
  } finally { other.closeAllConnections(); await new Promise((r) => other.close(r)); }
  await recovered(a);
});

test('서버가 멈추면 물음표와 대기 화면으로 가고, 풀리면 돌아온다', async () => {
  await recovered(launched!);
  const a = launched!;
  const pid = serverPid();
  writeFileSync(join(state, 'refuse'), '');
  process.kill(pid, 'SIGSTOP');
  try {
    await wait(async () => (await badge(a)) === '?' && (await offline(a)), '멈춘 서버 알아채기', 45_000);
  } finally { process.kill(pid, 'SIGCONT'); }
  await recovered(a);
  assert.equal(serverPid(), pid);
});

test('멈춘 서버를 두고 앱을 켜도 대기 화면이 먼저 뜬다', async () => {
  await recovered(launched!);
  await launched!.quit();
  const pid = serverPid();
  writeFileSync(join(state, 'refuse'), '');
  process.kill(pid, 'SIGSTOP');
  try {
    const a = await launch(bundle);
    await wait(async () => (await offline(a)) && (await text(a)).includes('설정 파일을 읽지 못했습니다'), '대기 화면', 20_000);
    assert.equal(await badge(a), '?');
  } finally { process.kill(pid, 'SIGCONT'); }
  await recovered(launched!);
});

test('창 크기를 기억한다', async () => {
  const a = launched!;
  await a.main(`E.BrowserWindow.getAllWindows()[0].setBounds({ x: 130, y: 140, width: 1100, height: 700 }); 1`);
  await wait(() => existsSync(join(state, 'window.json')) && readFileSync(join(state, 'window.json'), 'utf8').includes('1100'), '적기');
  await a.quit();
  const b = await launch(bundle);
  assert.deepEqual(await b.main(`E.BrowserWindow.getAllWindows()[0].getBounds()`), { x: 130, y: 140, width: 1100, height: 700 });
  await b.quit();
});

test('끄기가 붙들려도 몇 초 안에 끝나고, 끄기 직전에 쓰신 글은 남는다', async () => {
  const a = await launch(bundle);
  await recovered(a);
  await a.main(`E.app.on('quit', () => { for (const t = Date.now(); Date.now() - t < 30_000;); }); 1`);
  await a.page(`localStorage.setItem('쓰던 답', '끄기 직전 글'); 1`);
  const at = Date.now();
  await a.quit();
  assert.ok(Date.now() - at < 12_000, `${Date.now() - at}ms`);
  const b = await launch(bundle);
  await recovered(b);
  assert.equal(await b.page(`localStorage.getItem('쓰던 답')`), '끄기 직전 글');
  await b.quit();
});

// 진짜 크롬으로 `orca` 의 브라우저 명령을 전부 돌린다. 시험 화면은 여기서 띄운 127.0.0.1 서버가 준다.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { commandNames, parse, validate } from '../src/browser/args.ts';
import { address, missing, redact } from '../src/browser/commands.ts';
import { shortHash } from '../src/browser/state.ts';
import { scratch } from './scratch.ts';

const ORCA = join(import.meta.dirname, '..', 'bin', 'orca');
const state = scratch('browser-state'), work = scratch('browser-work'), home = scratch('browser-home');
process.env.GYEOLJAE_STATE = state;
// 크롬이 받는 기본 폴더($HOME/Downloads)를 임시 폴더로 돌린다. 은석님의 폴더에는 아무것도 받지 않는다
process.env.HOME = process.env.CFFIXED_USER_HOME = home;
process.env.ADE_BROWSER_NO_WINDOW = '1';
const browser = join(state, 'browser');

const PAGE = `<!doctype html><meta charset=utf-8><title>시험</title>
<style>#box{width:80px;height:40px;background:#c00}#tall{height:3000px}</style>
<h1 id=h>제목</h1>
<input id=name aria-label="이름"><input id=other aria-label="다른 칸">
<button id=go onclick="h.textContent='눌림'" ondblclick="h.textContent='두 번'" onmouseover="this.dataset.over=1">누르기</button>
<select id=pick aria-label="고르기"><option value=1>하나</option><option value=2>둘</option></select>
<label><input type=checkbox id=agree> 동의</label>
<input type=file id=file multiple aria-label="파일">
<a id=dl href=/file.txt download>받기</a>
<a id=pop href=/popup target=_blank>새 창</a>
<button id=ask onclick="h.textContent=prompt('이름?','기본')">묻기</button>
<button id=warn onclick="alert('경고')">알림</button>
<div id=box draggable=true></div><div id=drop ondragover="event.preventDefault()" ondrop="h.textContent='놓음'">여기</div>
<div id=tall></div><div id=end>끝</div>
<script>console.log('안녕'); document.addEventListener('mousedown', e => window.last = [e.clientX, e.clientY, e.button]);
document.addEventListener('wheel', e => window.wheel = e.deltaY);</script>`;

const server = createServer((req, res) => {
  if (req.url === '/file.txt') return void res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment' }).end('내려받음\n');
  if (req.url === '/drive-by.command') return void res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment' }).end('echo hi\n');
  if (req.url === '/drive') return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<title>d</title><a id=dl href=/file.txt download>받기</a><script>setTimeout(() => { location.href = "/drive-by.command" }, 200)</script>');
  if (req.url === '/login') return void res.writeHead(200, { 'set-cookie': ['keep=1; Max-Age=86400; Path=/; HttpOnly', 'sess=2; Path=/; HttpOnly'], 'content-type': 'text/html' }).end('<title>로그인</title>ok');
  if (req.url === '/me') return void res.writeHead(200, { 'content-type': 'text/plain' }).end(req.headers.cookie ?? '');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(req.url === '/popup' ? '<title>팝업</title>popup' : PAGE);
});
let base = '';
before(async () => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

type Run = { code: number; out: string; err: string };
function run(who: string, args: string[], env: Record<string, string> = {}, input?: string): Promise<Run> {
  return new Promise((ok) => {
    const child = execFile(ORCA, args, { env: { ...process.env, ORCA_TERMINAL_HANDLE: who, ADE_BROWSER_NO_WINDOW: '1', ...env }, timeout: 90_000 },
      (e, out, err) => ok({ code: e ? Number((e as { code?: number }).code ?? -1) : 0, out: out.trimEnd(), err: err.trimEnd() }));
    child.stdin!.end(input);
  });
}
/** 성공해야 하는 명령. 사람 출력을 돌려준다 */
async function orca(who: string, ...args: string[]): Promise<string> {
  const r = await run(who, args);
  assert.equal(r.code, 0, `${args.join(' ')}\n${r.out}\n${r.err}`);
  return r.out;
}
async function json(who: string, ...args: string[]): Promise<any> {
  const r = await run(who, [...args, '--json']);
  const v = JSON.parse(r.out);
  assert.equal(v.ok, true, `${args.join(' ')}\n${r.out}`);
  assert.deepEqual(Object.keys(v), ['id', 'ok', 'result', '_meta']);
  return v.result;
}
async function refuse(who: string, code: string, ...args: string[]): Promise<any> {
  const r = await run(who, [...args, '--json']);
  const v = JSON.parse(r.out);
  assert.equal(r.code, 1, `${args.join(' ')}\n${r.out}`);
  assert.equal(v.ok, false);
  assert.equal(v.error.code, code, `${args.join(' ')}: ${v.error.message}`);
  return v.error;
}
const js = async (who: string, expression: string, ...more: string[]) => (await json(who, 'eval', '--expression', expression, ...more)).result;

/** 이 시험이 띄운 것. 상태 폴더 경로가 명령줄에 실린 프로세스다 */
const processes = () => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(state));
const daemons = () => {
  const dirs = [join(browser, '.ade', 'ab'), ...readdirSync('/tmp').filter((n) => n.startsWith('ade-ab-')).map((n) => join('/tmp', n))];
  return dirs.flatMap((d) => { try { return readdirSync(d).filter((f) => f.endsWith('.pid')).flatMap((f) => { const pid = Number(readFileSync(join(d, f), 'utf8')); try { process.kill(pid, 0); return [pid]; } catch { return []; } }); } catch { return []; } });
};
async function until(what: string, ok: () => boolean, ms = 30_000) {
  for (const end = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 100))) assert.ok(Date.now() < end, what);
}
const stopAll = async () => {
  for (const f of readdirSync(join(browser, '.ade'))) if (f.endsWith('.keeper.json')) {
    try { process.kill(JSON.parse(readFileSync(join(browser, '.ade', f), 'utf8')).pid, 'SIGTERM'); } catch { /* 앞 시험이 죽인 상주다 */ }
  }
  await until('크롬이 꺼지지 않았다', () => processes().filter((l) => l.includes('user-data-dir')).length === 0);
};

const before_ = daemons();
after(async () => {
  try { await stopAll(); } finally {
    for (const pid of daemons().filter((p) => !before_.includes(p))) process.kill(pid);
    server.close();
    rmSync(`/tmp/ade-ab-${process.getuid!()}-${shortHash(browser)}`, { recursive: true, force: true });
  }
});

test('표의 명령마다 손잡이가 있고 도움말이 나온다', async () => {
  assert.deepEqual(missing(), []);
  assert.ok(commandNames().length > 70);
  assert.match(await orca('t', 'wait', '--help'), /^orca wait\n\nUsage: orca wait .*--time|--time/s);
  assert.match(await orca('t', 'tab', '--help'), /Commands:\n[^]*profile clone/);
});

test('브라우저를 띄우기 전에 막는 것', async () => {
  assert.match((await refuse('t', 'not_supported', 'extension', 'list')).message, /새 앱에는 없습니다/);
  await refuse('t', 'not_supported', 'tab', 'annotations');
  await refuse('t', 'not_supported', 'cookie', 'import', '--file', 'x');
  await refuse('t', 'invalid_argument', 'click', '--time', '1');
  await refuse('t', 'invalid_argument', 'snapshot', '--interactive=1');
  await refuse('t', 'invalid_argument', 'tab', 'profile', 'delete', '--profile', '../x');
  await refuse('t', 'browser_no_tab', 'snapshot');
  assert.equal((await run('t', ['tab', 'close'])).code, 1);
  assert.equal(await orca('t', 'tab', 'list'), 'No browser tabs open.');
  assert.throws(() => address('javascript:alert(1)'));
  assert.throws(() => address('두 낱말'));
  assert.equal(address('localhost:3000'), 'http://localhost:3000');
  assert.equal(address('example.com'), 'https://example.com');
  assert.equal(redact('https://kagi.com/search?token=abc&q=1'), 'https://kagi.com/search?token=[redacted]&q=1');
  validate(parse(['wait', '--page', 'x', '--time', '1']));
  assert.equal(processes().length, 0, '막은 명령이 크롬을 띄웠다');
});

let a = '', b = '';
test('두 터미널이 동시에 써도 섞이지 않고, 남의 --page 는 거절한다', async () => {
  const [x, y] = await Promise.all([json('term_a', 'tab', 'create', '--url', `${base}/?a`, '--worktree', 'active'), json('term_b', 'tab', 'create', '--url', `${base}/?b`)]);
  a = x.browserPageId; b = y.browserPageId;
  await Promise.all(['a', 'b'].map(async (who) => {
    await orca(`term_${who}`, 'fill', '--element', '#name', '--value', who.repeat(3));
    assert.equal(await js(`term_${who}`, 'location.search + document.querySelector("#name").value'), `?${who}${who.repeat(3)}`);
  }));
  for (const [who, mine] of [['term_a', a], ['term_b', b]]) assert.deepEqual((await json(who, 'tab', 'list')).tabs.map((t: any) => t.browserPageId), [mine]);
  for (const args of [['snapshot'], ['eval', '--expression', '1'], ['tab', 'close'], ['tab', 'show'], ['click', '--element', '#go']]) await refuse('term_b', 'browser_tab_not_found', ...args, '--page', a);
  await refuse('term_b', 'browser_tab_not_found', 'tab', 'switch', '--page', a);
  assert.equal((await json('term_a', 'tab', 'list')).tabs.length, 1);
  assert.equal(await js('term_a', 'document.querySelector("#h").textContent'), '제목');
});

test('세션들이 가장 많이 쓴 명령', async () => {
  const who = 'term_a', snap = await json(who, 'snapshot', '--interactive', '--page', a);
  assert.equal(snap.browserPageId, a);
  const ref = (name: string) => `@${Object.entries<any>(snap.refs).find(([, r]) => r.name === name)![0]}`;
  assert.match(await orca(who, 'click', '--element', ref('누르기')), /^Clicked @e\d+\n/);
  assert.equal(await js(who, 'h.textContent'), '눌림');
  assert.match(await orca(who, 'snapshot'), /^page: .*\n시험 — http/);
  assert.match(await orca(who, 'snapshot', '--delta'), /revision \d+ \(whole tree\)/);
  assert.match(await orca(who, 'snapshot', '--delta'), /no change since/);
  await refuse(who, 'browser_stale_ref', 'click', '--element', '@e999');
  await refuse(who, 'browser_error', 'click', '--element', '#없음');
  assert.match(await orca(who, 'fill', '--selector', '#name', '--value=--dash'), /^Filled #name/);
  assert.equal(await js(who, 'document.querySelector("#name").value'), '--dash');
  const piped = await run(who, ['fill', '--element', '#name', '--value-stdin'], {}, 'from stdin\n');
  assert.equal(piped.code, 0, piped.err);
  assert.equal(await js(who, 'document.querySelector("#name").value'), 'from stdin');
  await refuse(who, 'invalid_argument', 'fill', '--element', '#name', '--value=--json');
  await orca(who, 'clear', '--element', '#name');
  await orca(who, 'focus', '--element', '#name');
  assert.match(await orca(who, 'type', '--input', 'ab'), /^Typed input/);
  await orca(who, 'inserttext', '--text', 'cd');
  assert.equal(await js(who, 'document.querySelector("#name").value'), 'abcd');
  await orca(who, 'select-all', '--element', '#name');
  await orca(who, 'keypress', '--key', 'Backspace');
  assert.equal(await js(who, 'document.querySelector("#name").value'), '');
  assert.equal(await js(who, '({n: 1})'), '{"n":1}');
  assert.equal(await js(who, 'Promise.resolve(2)'), '2');
  await refuse(who, 'browser_eval_error', 'eval', '--expression', 'const x = ');
  await orca(who, 'wait', '--time', '100', '--page', a);
  await orca(who, 'wait', '--timeout', '100');
  await orca(who, 'wait', '--load', 'load');
  await orca(who, 'wait', '--text', '눌림');
  await orca(who, 'wait', '--selector', '#go', '--state', 'visible');
  await orca(who, 'wait', '--fn', 'window.document.title.length > 0');
  await refuse(who, 'browser_timeout', 'wait', '--text', '없는 글', '--timeout', '400');
  await refuse(who, 'invalid_argument', 'wait');
  const shot = await json(who, 'screenshot', '--page', a);
  assert.equal(readFileSync(shot.path).subarray(1, 4).toString(), 'PNG');
  assert.equal(statSync(shot.path).mode & 0o777, 0o600);
  const full = await json(who, 'full-screenshot', '--format', 'jpeg');
  assert.equal(readFileSync(full.path)[0], 0xff);
  const pdf = await json(who, 'pdf');
  assert.equal(readFileSync(pdf.path).subarray(0, 4).toString(), '%PDF');
});

test('나머지 조작 명령', async () => {
  const who = 'term_a';
  await orca(who, 'dblclick', '--element', '#go');
  assert.equal(await js(who, 'h.textContent'), '두 번');
  await orca(who, 'hover', '--element', '#go');
  assert.equal(await js(who, 'go.dataset.over'), '1');
  assert.match(await orca(who, 'select', '--element', '#pick', '--value', '2'), /^Selected 2/);
  await orca(who, 'check', '--element', '#agree');
  assert.equal(await js(who, 'agree.checked'), 'true');
  assert.equal(await orca(who, 'is', '--what', 'checked', '--element', '#agree'), 'true');
  await orca(who, 'uncheck', '--element', '#agree');
  assert.equal(await orca(who, 'is', '--what', 'checked', '--element', '#agree'), 'false');
  assert.equal((await json(who, 'get', '--what', 'title')).title, '시험');
  assert.equal((await json(who, 'get', '--what', 'count', '--selector', 'input')).count, 4);
  await json(who, 'find', '--locator', 'text', '--value', '누르기', '--action', 'click');
  assert.equal(await js(who, 'h.textContent'), '눌림');
  await orca(who, 'highlight', '--selector', '#go');
  await orca(who, 'drag', '--from', '#box', '--to', '#drop');
  assert.equal(await js(who, 'h.textContent'), '놓음');
  await orca(who, 'mouse', 'move', '--x', '5', '--y', '6');
  await orca(who, 'mouse', 'click', '--x', '7', '--y', '8');
  assert.equal(await js(who, 'String(window.last)'), '7,8,0');
  await orca(who, 'mouse', 'down', '--x', '9', '--y', '9', '--button', 'right');
  await orca(who, 'mouse', 'up', '--button', 'right');
  assert.equal(await js(who, 'String(window.last)'), '9,9,2');
  await orca(who, 'mouse', 'wheel', '--dy', '100');
  await orca(who, 'wait', '--fn', 'window.wheel === 100');
  await orca(who, 'scroll', '--direction', 'down', '--amount', '300');
  await orca(who, 'scrollintoview', '--element', '#end');
  await orca(who, 'wait', '--fn', 'scrollY > 1000');
  writeFileSync(join(work, 'up.txt'), 'u');
  assert.match(await orca(who, 'upload', '--element', '#file', '--files', join(work, 'up.txt')), /^Uploaded 1 file/);
  assert.equal(await js(who, 'document.querySelector("#file").files[0].name'), 'up.txt');
  // 받는 폴더는 은석님 것이다. 이미 있으면 권한을 건드리지 않는다
  chmodSync(work, 0o755);
  await orca(who, 'download', '--selector', '#dl', '--path', join(work, 'got.txt'));
  assert.equal(readFileSync(join(work, 'got.txt'), 'utf8'), '내려받음\n');
  assert.equal(statSync(work).mode & 0o777, 0o755);
  assert.equal(statSync(join(work, 'got.txt')).mode & 0o777, 0o600);
  await orca(who, 'download', '--selector', '#dl', '--path', join(work, 'new', 'got.txt'));
  assert.equal(statSync(join(work, 'new')).mode & 0o777, 0o700, '새로 만든 폴더는 나만');
  const shots = await run(who, ['screenshot', '--json'], { ORCA_BROWSER_SCREENSHOT_TMPDIR: work });
  assert.equal(shots.code, 0, shots.out);
  assert.equal(statSync(work).mode & 0o777, 0o755, '화면을 담을 곳으로 고른 폴더도');
  const popped = await orca(who, 'click', '--element', '#pop');
  assert.match(popped, /Opened tab [\w-]+:/);
  const tabs = (await json(who, 'tab', 'list')).tabs;
  assert.equal(tabs.length, 2, '팝업은 연 터미널의 것이다');
  assert.equal((await json('term_b', 'tab', 'list')).tabs.length, 1);
  assert.equal(tabs[0].active, true);
  assert.match(await orca(who, 'tab', 'switch', '--index', '1'), /^Switched to tab 1 \(/);
  assert.match((await json(who, 'tab', 'current')).tab.url, /popup$/);
  assert.match(await orca(who, 'tab', 'show', '--page', a), /active: false/);
  assert.equal(await orca(who, 'tab', 'close'), 'Tab closed');
  assert.equal((await json(who, 'tab', 'list')).tabs.length, 1);
});

test('확인창', async () => {
  const who = 'term_a';
  await refuse(who, 'browser_no_dialog', 'dialog', 'accept');
  const opened = await refuse(who, 'browser_dialog_opened', 'click', '--element', '#ask');
  assert.match(opened.message, /"이름\?"/);
  await refuse(who, 'browser_dialog_open', 'snapshot');
  const { screen } = await import('../src/browser/stream.ts'), stuck = await screen(who);
  assert.deepEqual([stuck!.jpeg, stuck!.dialog], [null, { type: 'prompt', message: '이름?' }]);
  await orca(who, 'dialog', 'accept', '--text', '철수');
  assert.equal(await js(who, 'h.textContent'), '철수');
  await refuse(who, 'browser_dialog_opened', 'eval', '--expression', 'confirm("?")');
  assert.equal(await orca(who, 'dialog', 'dismiss'), 'Dialog dismissed');
});

test('이동·기록·저장소·쿠키·에뮬레이션·exec', async () => {
  const who = 'term_a';
  assert.match(await orca(who, 'goto', '--url', `${base}/popup`), /^Navigated to http.*popup — 팝업/);
  assert.match(await orca(who, 'back'), /^Back to .* — 시험/);
  assert.match(await orca(who, 'forward'), /^Navigated forward to .*popup/);
  assert.match(await orca(who, 'reload'), /^Reloaded .* — 팝업/);
  assert.equal((await json(who, 'reload', '--expect-url', `${base}/popup`)).checkedUrl, `${base}/popup`);
  await refuse(who, 'browser_expected_url_mismatch', 'reload', '--expect-url', base);
  await refuse(who, 'browser_error', 'goto', '--url', 'http://127.0.0.1:1/');
  await orca(who, 'goto', '--url', base);
  assert.match((await json(who, 'console')).entries.map((e: any) => e.text).join(), /안녕/);
  await orca(who, 'capture', 'start');
  await js(who, 'fetch("/me").then(r => r.text())');
  assert.ok((await json(who, 'network', '--limit', '1')).entries.length === 1);
  await orca(who, 'capture', 'stop');
  await orca(who, 'intercept', 'enable', '--patterns', '**/me');
  await json(who, 'intercept', 'list');
  await orca(who, 'intercept', 'disable');
  for (const kind of ['local', 'session']) {
    await orca(who, 'storage', kind, 'set', '--key', 'k', '--value', 'v');
    assert.equal((await json(who, 'storage', kind, 'get', '--key', 'k')).value, 'v');
    await orca(who, 'storage', kind, 'clear');
    assert.equal(await js(who, `${kind}Storage.length`), '0');
  }
  await orca(who, 'cookie', 'set', '--name', 'c', '--value', '3');
  assert.match(await orca(who, 'cookie', 'get'), /c=3 \(127\.0\.0\.1\)/);
  assert.equal(await orca(who, 'cookie', 'delete', '--name', 'c'), 'Cookie "c" deleted');
  assert.equal((await run(who, ['cookie', 'delete', '--name', 'c'])).code, 1);
  await orca(who, 'viewport', '--width', '500', '--height', '400', '--scale', '2');
  assert.equal(await js(who, '[innerWidth, innerHeight, devicePixelRatio].join()'), '500,400,2');
  await refuse(who, 'not_supported', 'viewport', '--width', '1', '--height', '1', '--mobile');
  await orca(who, 'viewport', '--reset');
  await orca(who, 'set', 'device', '--name', 'iPhone 15');
  assert.equal(await js(who, 'navigator.maxTouchPoints > 0'), 'true');
  await orca(who, 'set', 'media', '--color-scheme', 'dark', '--reduced-motion', 'reduce');
  assert.equal(await js(who, 'matchMedia("(prefers-color-scheme: dark)").matches'), 'true');
  await orca(who, 'set', 'offline', '--state', 'on');
  assert.equal(await js(who, 'navigator.onLine'), 'false');
  assert.equal(await orca(who, 'set', 'offline'), 'Offline mode toggled');
  assert.equal(await js(who, 'navigator.onLine'), 'true');
  await orca(who, 'set', 'headers', '--headers', '{"x-a":"1"}');
  await orca(who, 'set', 'credentials', '--user', 'u', '--pass', 'p');
  await orca(who, 'geolocation', '--latitude', '37.5', '--longitude', '127');
  assert.equal(await js(who, 'new Promise(r => navigator.geolocation.getCurrentPosition(p => r(p.coords.latitude), e => r(e.message)))'), '37.5');
  assert.equal((await json(who, 'exec', '--command', 'get title')).title, '시험');
  for (const command of ['close', '--session x get title', 'cookies clear', 'stream enable', 'batch "tab close"', 'connect 1', 'get title --cdp=1', 'wait --download x.bin']) await refuse(who, 'invalid_argument', 'exec', '--command', command);
});

test('화면 한 장: 터미널 번호로 주소와 JPEG 를 준다', async () => {
  const { screen } = await import('../src/browser/stream.ts');
  const shot = await screen('term_b');
  assert.equal(shot!.page, b);
  assert.equal(shot!.url, `${base}/?b`);
  assert.equal(shot!.jpeg!.readUInt16BE(0), 0xffd8);
  assert.ok(shot!.wide > 1000 && shot!.high > 500, `${shot!.wide}x${shot!.high}`);
  assert.equal(await screen('term_none'), null);
});

test('데몬은 화면 방송을 열지 않는다', () => {
  const pids = daemons().filter((p) => !before_.includes(p));
  assert.ok(pids.length >= 2);
  for (const pid of pids) assert.throws(() => execFileSync('lsof', ['-a', '-p', String(pid), '-iTCP', '-sTCP:LISTEN'], { stdio: 'pipe' }));
});

test('로그인 쿠키가 껐다 켜도 남고 파일은 0600 이다. 프로필은 서로 섞이지 않는다', async () => {
  const who = 'term_c';
  await json(who, 'tab', 'create', '--url', `${base}/login`);
  await orca(who, 'tab', 'close');
  await stopAll();
  const cookies = join(browser, 'default', 'Default', 'Cookies');
  assert.equal(statSync(cookies).mode & 0o777, 0o600);
  assert.equal(statSync(join(browser, 'default')).mode & 0o777, 0o700);
  await json(who, 'tab', 'create', '--url', `${base}/me`);
  assert.equal(await js(who, 'document.body.innerText.split("; ").sort().join("; ")'), 'keep=1; sess=2');
  const made = (await json(who, 'tab', 'profile', 'create', '--label', '따로')).profile.id;
  await json(who, 'tab', 'create', '--url', `${base}/me`, '--profile', made);
  assert.equal(await js(who, 'document.body.innerText', '--page', (await json(who, 'tab', 'list')).tabs[1].browserPageId), '');
  assert.match(await orca(who, 'tab', 'profile', 'list'), /\* default {2}Default {2}default/);
  assert.match(await orca(who, 'tab', 'profile', 'show'), /profileId: default/);
  const first = (await json(who, 'tab', 'current')).tab.browserPageId;
  await orca(who, 'tab', 'profile', 'set', '--profile', made);
  assert.equal((await json(who, 'tab', 'current')).tab.profileId, made);
  assert.equal((await json(who, 'tab', 'current')).tab.browserPageId, first);
  await orca(who, 'tab', 'profile', 'use-default');
  await orca(who, 'tab', 'profile', 'clone', '--profile', 'work');
  await orca(who, 'tab', 'profile', 'set-default', '--profile', 'work');
  await orca(who, 'tab', 'profile', 'set-default', '--profile', 'default');
  await refuse('term_a', 'browser_profile_unavailable', 'tab', 'profile', 'delete', '--profile', made);
  await refuse(who, 'invalid_argument', 'tab', 'profile', 'delete', '--profile', 'default');
  await orca(who, 'tab', 'profile', 'delete', '--profile', made);
});

test('은석님의 크롬 프로필은 쓰지 않는다', () => {
  const chromes = processes().filter((l) => l.includes('--user-data-dir'));
  assert.ok(chromes.length);
  for (const l of chromes) assert.ok(l.includes(`--user-data-dir=${browser}/`), l.slice(0, 200));
});

test('--focus 는 창 있는 크롬으로 바꾸고, 남의 탭이 있으면 바꾸지 않는다', async () => {
  await stopAll();
  const headed = () => JSON.parse(readFileSync(join(browser, '.ade', 'default.keeper.json'), 'utf8')).headed;
  const one = (await json('term_a', 'tab', 'create', '--url', base)).browserPageId;
  assert.equal(headed(), false);
  await json('term_b', 'tab', 'create', '--url', base);
  const kept = await run('term_a', ['tab', 'switch', '--index', '0', '--focus']);
  assert.match(kept.err, /다른 터미널/);
  assert.equal(headed(), false);
  await orca('term_b', 'tab', 'close');
  await orca('term_a', 'tab', 'switch', '--index', '0', '--focus');
  assert.equal(headed(), true);
  assert.equal((await json('term_a', 'tab', 'current')).tab.browserPageId, one);
  assert.equal(await js('term_a', 'document.title'), '시험');
  await stopAll();
});

test('페이지를 열기만 해서는 파일이 받아지지 않는다. 내려받기 명령과 「창으로 열기」로 여신 창에서만 받는다', async () => {
  await stopAll();
  const who = 'term_dl', nap = () => new Promise((r) => setTimeout(r, 2500));
  const list = (dir: string) => { try { return readdirSync(dir); } catch { return []; } };
  const got = () => list(join(home, 'Downloads')), held = () => list(join(browser, '.ade', 'downloads'));
  const drive = async () => { await orca(who, 'goto', '--url', `${base}/drive`); await nap(); };
  const id = (await json(who, 'tab', 'create', '--url', `${base}/drive`)).browserPageId;
  await nap();
  assert.deepEqual([got(), held()], [[], []], '화면 없는 크롬은 받지 않는다');
  await orca(who, 'download', '--selector', '#dl', '--path', join(work, 'dl.txt'));
  assert.equal(readFileSync(join(work, 'dl.txt'), 'utf8'), '내려받음\n');
  await drive();
  assert.deepEqual([got(), held()], [[], []], '내려받기 명령 뒤에도 다시 막는다');
  const other = (await json(who, 'tab', 'create', '--url', base)).browserPageId;
  await orca(who, 'tab', 'close', '--page', other);
  await drive();
  assert.deepEqual([got(), held()], [[], []], '데몬이 떨어져도 막힌 그대로다');
  await orca(who, 'tab', 'switch', '--page', id, '--focus');
  await drive();
  assert.deepEqual([got(), held()], [[], []], '세션이 띄운 창도 받지 않는다');
  const { steer } = await import('../src/web.ts');
  await steer(who, 'window', id, '');
  await drive();
  assert.deepEqual(got(), ['drive-by.command'], '은석님이 여신 창에서는 받는다');
  await orca(who, 'download', '--selector', '#dl', '--path', join(work, 'dl2.txt'));
  assert.equal(readFileSync(join(work, 'dl2.txt'), 'utf8'), '내려받음\n');
  await drive();
  assert.equal(got().length, 2, '명령 뒤에도 여신 창은 받는다');
  assert.deepEqual(held(), []);
  await stopAll();
});

test('앞에 없는 탭도 맥이 낮은 순위로 내리지 않는다', async () => {
  // 내려가면 맥이 바쁠 때 그 탭은 차례가 오지 않아, 세션의 명령이 30초를 채우고 실패한다
  for (const n of ['하나', '둘']) await json('term_a', 'tab', 'create', '--url', `${base}/?${n}`);
  await new Promise((ok) => setTimeout(ok, 1500));
  const main = processes().find((l) => l.includes('user-data-dir') && !l.includes('--type='))!.trim().split(/\s+/)[0];
  const rows = execFileSync('ps', ['-axo', 'ppid=,pri=,command='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().split(/\s+/)).filter((c) => c[0] === main && c.includes('--type=renderer'));
  assert.ok(rows.length >= 2, `탭 프로세스 ${rows.length}`);
  assert.deepEqual(rows.map((c) => Number(c[1])).filter((n) => n < 20), []);
  await stopAll();
});

test('안 쓰면 스스로 꺼지고 프로세스가 남지 않는다. 터미널이 사라져도 같다', async () => {
  await stopAll();
  // 맥이 바쁘면 여는 데만 몇 초가 걸린다. 여는 사이에 꺼지지 않을 만큼 둔다
  const idle = { ADE_BROWSER_IDLE_MS: '15000' };
  // 시험이 끝나면 term_gone 은 다시 부르지 않는다
  const made = await run('term_gone', ['tab', 'create', '--url', base], idle);
  assert.equal(made.code, 0, made.err + made.out);
  assert.ok(processes().length > 0);
  await until('안 쓰는데 남아 있다', () => processes().length === 0 && daemons().every((p) => before_.includes(p)), 60_000);
  assert.deepEqual(readdirSync(join(browser, '.ade', 'pages')), []);
  await json('term_gone', 'tab', 'create', '--url', base);
});

test('상주가 죽으면 크롬도 죽는다', async () => {
  const k = JSON.parse(readFileSync(join(browser, '.ade', 'default.keeper.json'), 'utf8'));
  process.kill(k.pid, 'SIGKILL');
  await until('크롬이 남았다', () => processes().filter((l) => l.includes('user-data-dir')).length === 0, 15_000);
});

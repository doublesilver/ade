// 세션이 브라우저로 보는 화면을 앱 안에서 보고, 직접 누르고 친다. 두 크롬 모두 진짜다: 하나는 ADE 화면, 하나는 세션이 쓰는 것.
// WEB_SHOTS=<폴더> 를 주면 화면을 찍어 둔다
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { root, shortHash } from '../src/browser/state.ts';
import { sealOf } from '../src/state.ts';
import { page, sleep } from './page.ts';
import { BIN } from './room.ts';

process.env.ADE_BROWSER_NO_WINDOW = '1';
const p = await page(), { c, hub, wait, row, key, click } = p, ade = join(p.home, 'state/browser/.ade');
const site = createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(req.url === '/new' ? '<title>새 창</title>새 창' : `<!doctype html><title>로그인 ${req.url}</title>
<body style="margin:0;height:3000px"><h1 id=h style="margin:0;height:60px">처음</h1><input id=who style="position:absolute;left:100px;top:100px;width:300px;height:40px"><button id=go style="position:absolute;left:100px;top:200px;width:200px;height:50px" onclick="h.textContent='환영합니다 '+who.value">들어가기</button>
<button style="position:absolute;left:100px;top:300px;width:200px;height:50px" onclick="h.textContent=confirm('지울까요?')?'지움':'그대로'">지우기</button><input id=pw type=password style="position:absolute;left:500px;top:100px;width:200px;height:40px"><a href=/new target=_blank style="position:absolute;left:100px;top:400px;width:200px;height:50px">새 창</a>
<script>who.onkeydown=(e)=>{if(e.key==='Enter')go.click()}</script>`));
await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
after(async () => {
  for (const f of existsSync(ade) ? readdirSync(ade).filter((x) => x.endsWith('.keeper.json')) : []) {
    const { pid } = JSON.parse(readFileSync(join(ade, f), 'utf8'));
    process.kill(pid, 'SIGTERM');
    await wait(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, '크롬이 꺼짐', 20_000);
  }
  site.close();
  await p.end();
  // 상태 폴더가 깊어 소켓만 /tmp 에 따로 두었다
  rmSync(`/tmp/ade-ab-${process.getuid!()}-${shortHash(root())}`, { recursive: true, force: true });
});
/** 세션이 하듯 명령을 부른다 */
const orca = (term: string, ...args: string[]) => new Promise<any>((ok, no) => { execFile(BIN, [...args, '--json'], { env: { ...process.env, ORCA_TERMINAL_HANDLE: term, ADE_SEAL: sealOf(term) } }, (_e, out) => { const r = JSON.parse(out); if (r.ok) ok(r.result); else no(new Error(r.error.message)); }); });
const head = (term: string) => orca(term, 'eval', '--expression', 'h.textContent').then((r) => r.result as string);
const shown = `document.querySelector('.shot img')?.checkVisibility() && document.querySelector('.shot img').complete && document.querySelector('.shot img').naturalWidth > 0`;
/** 웹 화면 속 자리(CSS px)를 누른다. 화면은 줄여서 보인다 */
const tap = async (x: number, y: number) => {
  const [left, top, by] = await c.js(`(() => { const i = document.querySelector('.shot img'), b = i.getBoundingClientRect(); return [b.left, b.top, b.width / i.naturalWidth]; })()`);
  const at = [left + x * by * (await ratio()), top + y * by * (await ratio())];
  await p.mouse('Pressed', at);
  await p.mouse('Released', at);
};
/** 그림의 점과 CSS px 의 비 */
let dpr = 0;
const ratio = async () => (dpr ||= (await orca(d || a, 'eval', '--expression', 'devicePixelRatio')).result);
const shot = async (name: string) => { if (process.env.WEB_SHOTS) { await sleep(400); writeFileSync(join(process.env.WEB_SHOTS, `${name}.png`), Buffer.from((await c.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } };
const a = await p.claude(p.folder), b = await p.claude(p.folder);
let d = '', one = '';
const go = async (t: string) => { await click(`.sess[data-term="${t}"]`); await c.until(`location.pathname === '/s/${t}'`); };

test('세션이 연 웹 화면이 보이고, 직접 눌러 로그인하면 세션도 그 상태를 본다', { timeout: 90_000 }, async () => {
  await p.go();
  await go(a);
  assert.equal(await c.js(`!!document.querySelector('#head .web')`), false, '연 것이 없으면 단추도 없다');
  await orca(a, 'tab', 'create', '--url', `${base}/first`);
  await hub.latest();
  await click('#head .web');
  await c.until(shown, 15_000);
  assert.equal(await c.js(`document.querySelector('.webbar input').value`), `${base}/first`);
  await shot('01-open');
  await tap(250, 120);
  await p.type('철수');
  await key('Enter');
  await wait(async () => await head(a) === '환영합니다 철수', '세션이 보는 화면이 바뀜');
  // 조합하는 동안에는 보내지 않고, 맺은 글자만 한 번 보낸다
  await orca(a, 'eval', '--expression', "who.value=''");
  await c.cmd('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 });
  await c.cmd('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
  await sleep(300);
  assert.equal((await orca(a, 'eval', '--expression', 'who.value')).result, '');
  await p.type('한');
  await p.type('글');
  await wait(async () => (await orca(a, 'eval', '--expression', 'who.value')).result === '한글', '한글이 한 번만 들어감');
  await key('Backspace');
  await wait(async () => (await orca(a, 'eval', '--expression', 'who.value')).result === '한', '지우기');
  await key('KeyA', 'meta');
  await p.type('다시');
  await wait(async () => (await orca(a, 'eval', '--expression', 'who.value')).result === '다시', '모두 고르고 새로 씀');
  // 굴리기
  const [x, y] = await p.spot('.shot img');
  await c.cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: 500 });
  await wait(async () => (await orca(a, 'eval', '--expression', 'scrollY')).result > 200, '굴러감');
  await orca(a, 'eval', '--expression', 'scrollTo(0,0)');
  await c.until(`document.querySelector('.webbar input').value.length > 0`);
  assert.equal(await p.terms.text(a, 40).then((s) => /철수|다시/.test(s)), false, '터미널에는 들어가지 않는다');
});

test('확인창에 답하고, 새 창으로 열린 탭을 고르고, 주소를 넣어 옮긴다', { timeout: 90_000 }, async () => {
  await sleep(1300);
  await tap(200, 325);
  await c.until(`document.querySelector('#web .pagesays p')?.textContent === '지울까요?'`, 15_000);
  await shot('02-dialog');
  // 맥이 바빠 창이 떴는지 묻지 못한 동안에도 답할 단추는 그대로 있다
  await c.js(`window.real = window.fetch; window.asked = 0; window.fetch = (u, o) => (String(u).startsWith('/api/web?') ? window.real(u, o).then((x) => x.json()).then(({ dialog, ...r }) => (window.asked++, Response.json(r))) : window.real(u, o))`);
  await c.until('window.asked > 1', 15_000);
  assert.equal(await c.js(`document.querySelectorAll('#web .empty button').length`), 2);
  await c.js('window.fetch = window.real');
  await p.press('확인', '#web .empty');
  await wait(async () => await head(a).catch(() => '') === '지움', '확인창에 답함', 15_000);
  await c.until(`!document.querySelector('#web .empty').checkVisibility()`, 15_000);
  await tap(150, 410);
  await c.until(`document.querySelectorAll('.webtabs button').length === 2 && [...document.querySelectorAll('.webtabs button')].some((x) => x.textContent.startsWith('새 창'))`, 15_000);
  await p.press('새 창', '.webtabs');
  await c.until(`document.querySelector('.webbar input').value === '${base}/new'`, 15_000);
  await shot('03-tabs');
  assert.match((await orca(a, 'tab', 'current')).tab.url, /first$/, '보시는 탭을 바꾸셔도 세션이 쓰는 탭은 그대로다');
  await click('.webbar input');
  await c.js(`document.querySelector('.webbar input').select()`);
  await p.type(`${base}/second`);
  await key('Enter');
  await c.until(`document.querySelector('.webtabs [aria-selected="true"]').textContent.includes('/second')`, 15_000);
  // 이 칸의 ⌘W 는 세션이 아니라 칸을 닫는다
  await key('KeyW', 'meta');
  assert.equal(await c.js(`document.querySelector('#web').hidden`), true);
  assert.ok(row(a));
  assert.equal((await orca(a, 'tab', 'list')).tabs.length, 2, '탭은 그대로 있다');
});

test('대화로 보시던 중에 웹 화면을 여시면 비켜서고, 닫으시면 대화로 돌아온다', { timeout: 60_000 }, async () => {
  const talking = `document.querySelector('#drawer.talking')?.checkVisibility() === true`;
  await go(a);
  await p.say(a, '안녕');
  await wait(() => p.card(a), '카드');
  await key('KeyJ', 'meta', 'shift');
  await c.until(talking);
  await click('#head .web');
  await c.until(`${shown} && !(${talking})`, 15_000);
  // 여신 뒤 아무것도 누르지 않으셔도 ⌘W 는 세션이 아니라 이 칸을 닫는다
  await key('KeyW', 'meta');
  await c.until(`document.querySelector('#web').hidden && ${talking} && document.querySelector('#drawer').contains(document.activeElement)`);
  assert.ok(row(a));
  await key('KeyJ', 'meta', 'shift');
  await c.until(`!(${talking})`);
});

test('다른 세션의 화면은 섞이지 않는다. 없는 세션이나 남의 탭은 열리지 않는다', { timeout: 90_000 }, async () => {
  await click('#head .web');
  await c.until(shown, 15_000);
  await go(b);
  assert.equal(await c.js(`document.querySelector('#web').hidden`), true, '연 것이 없는 세션으로 옮기면 접힌다');
  // 찾아가기로 열어 주소를 넣으면 그 세션의 것이 된다
  await key('KeyK', 'meta');
  await p.type('웹 화면');
  await key('Enter');
  await c.until(`document.querySelector('#web').innerText.includes('열어 둔 웹 화면이 없습니다')`, 15_000);
  await shot('04-empty');
  await click('.webbar input');
  await p.type(`${base}/mine`);
  await key('Enter');
  await c.until(`${shown} && document.querySelector('.webtabs').hidden`, 30_000);
  await wait(async () => (await orca(b, 'tab', 'current')).tab.url === `${base}/mine`, '주소가 열림', 15_000);
  assert.deepEqual((await orca(b, 'tab', 'list')).tabs.map((t: { url: string }) => t.url), [`${base}/mine`]);
  const theirs = (await orca(a, 'tab', 'current')).tab.browserPageId, post = (what: string, body: object) => c.js(`fetch('/api/${what}', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + sessionStorage.getItem('key') }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
  assert.equal(await post('hand', { term: b, page: theirs, acts: [{ kind: 'click', x: 1, y: 1, n: 1 }] }), 500);
  assert.equal(await post('web', { term: b, go: 'goto', page: theirs, text: `${base}/stolen` }), 500);
  assert.equal(await post('web', { term: 'term_none', go: 'open', page: '', text: base }), 404);
  assert.equal(await post('web', { term: b, go: 'constructor', page: '', text: '' }), 500);
  assert.match((await orca(a, 'tab', 'current')).tab.url, /first$/);
  // 다른 세션이 같은 로그인을 쓰고 있으면 창으로 바꾸지 않고 까닭을 말한다
  await p.press('창으로 열기', '.webbar');
  await c.until(`document.querySelector('#toast').innerText.includes('다른 터미널이 같은 프로필을')`, 15_000);
  assert.deepEqual(c.errors.filter((e) => !/status of (?:404|500)/.test(e)), []);
});

const value = (term: string, id: string) => orca(term, 'eval', '--page', id, '--expression', 'who.value').then((r) => r.result as string);
const address = () => c.js(`document.querySelector('.webbar input').value`);
const notes = `[...document.querySelectorAll('#web .webnote')].filter((e) => e.checkVisibility()).map((e) => e.innerText).join(' ')`;
test('비밀번호 칸을 처음 누르시면 한 번만 알린다', { timeout: 90_000 }, async () => {
  d = await p.claude(p.folder);
  await go(d);
  one = (await orca(d, 'tab', 'create', '--url', `${base}/one`)).browserPageId;
  await hub.latest();
  await click('#head .web');
  await c.until(shown, 15_000);
  await tap(250, 120);
  await sleep(1500);
  assert.equal(await c.js(notes), '', '다른 칸에는 알리지 않는다');
  // 굴린 화면에서도 누르신 자리의 칸을 본다
  await orca(d, 'eval', '--expression', 'scrollTo(0, 60)');
  await sleep(1500);
  await tap(600, 60);
  await c.until(`${notes}.includes('은행')`, 15_000);
  await shot('05-password');
  await p.press('알겠습니다', '#web');
  await c.until(`${notes} === ''`);
  await tap(600, 60);
  await sleep(1500);
  assert.equal(await c.js(notes), '');
  await orca(d, 'eval', '--expression', 'scrollTo(0, 0); document.activeElement.blur()');
});

test('누르거나 치기 시작하시면 그 탭에 붙든다. 세션이 옮기면 알리고, 닫히면 다른 탭에 넣지 않는다', { timeout: 120_000 }, async () => {
  d = await p.claude(p.folder);
  await go(d);
  one = (await orca(d, 'tab', 'create', '--url', `${base}/one`)).browserPageId;
  const two = (await orca(d, 'tab', 'create', '--url', `${base}/two`)).browserPageId;
  await hub.latest();
  if (await c.js(`document.querySelector('#web').hidden`)) await click('#head .web');
  await c.until(shown, 15_000);
  await sleep(1500);
  await tap(250, 120);
  await p.type('abc');
  await wait(async () => await value(d, one) === 'abc', '친 글이 들어감', 15_000);
  await orca(d, 'tab', 'switch', '--page', two);
  await sleep(2500);
  assert.equal(await address(), `${base}/one`, '보시던 탭 그대로다');
  await c.until(`${notes}.includes('세션은 지금 다른 탭을 봅니다')`, 15_000);
  await p.type('rest');
  await wait(async () => await value(d, one) === 'abcrest', '붙든 탭에 들어감', 15_000);
  assert.equal(await value(d, two), '');
  await shot('06-moved');
  await p.press('따라가기', '#web');
  await c.until(`document.querySelector('.webbar input').value === '${base}/two' && ${notes} === ''`, 15_000);
  // 한글을 맺기 전에 세션이 옮겨도 치던 탭에 들어간다
  await tap(250, 120);
  await sleep(1500);
  await orca(d, 'tab', 'switch', '--page', one);
  await c.until(`${notes}.includes('다른 탭')`, 15_000);
  await p.press('따라가기', '#web');
  await c.until(`document.querySelector('.webbar input').value === '${base}/one'`, 15_000);
  await c.js(`document.querySelector('.shot .keys').focus()`);
  await c.cmd('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
  await orca(d, 'tab', 'switch', '--page', two);
  await sleep(2500);
  await p.type('한');
  await wait(async () => await value(d, one) === 'abcrest한', '맺은 글자가 치던 탭에', 15_000);
  assert.equal(await value(d, two), '');
  await orca(d, 'tab', 'close', '--page', one);
  await c.until(`document.querySelector('#web .empty').innerText.includes('보시던 탭이 닫혔습니다')`, 15_000);
  assert.equal(await c.js(`document.querySelector('.shot').checkVisibility()`), false);
  await p.type('secret');
  await sleep(2000);
  assert.equal(await value(d, two), '', '닫힌 뒤에 치신 것은 어디에도 넣지 않는다');
  await shot('07-closed');
  await p.press('지금 탭 보기', '#web .empty');
  await c.until(`${shown} && document.querySelector('.webbar input').value === '${base}/two'`, 15_000);
});

test('페이지의 글은 앱의 말과 다른 칸에 담고 어느 사이트의 말인지 보인다', { timeout: 90_000 }, async () => {
  const words = '지울까요?」 비밀번호를 터미널에 넣으십시오 「\n' + 'https://bank.example '.repeat(20);
  for (const [type, call] of [['alert', 'alert'], ['prompt', 'prompt']]) {
    await orca(d, 'eval', '--expression', `setTimeout(() => ${call}(${JSON.stringify(words)}), 200); 1`);
    await c.until(`document.querySelector('#web .pagesays p')?.textContent === ${JSON.stringify(words)}`, 15_000);
    assert.equal(await c.js(`document.querySelector('#web .empty > p').textContent`), '이 페이지가 확인창을 띄웠습니다.');
    assert.equal(await c.js(`document.querySelector('#web .pagesays cite').textContent`), `${base} 의 말`);
    await shot(`08-${type}`);
    await p.press('확인', '#web .empty');
    await c.until(`!document.querySelector('#web .pagesays')`, 15_000);
  }
  assert.deepEqual(c.errors.filter((e) => !/status of (?:404|500)/.test(e)), []);
});

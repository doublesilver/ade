import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { HOST } from './fake-tail.ts';
import { phonePage } from './phone-page.ts';

const p = await phonePage(), { w, c, hub, phone, line, wait, row, card, tap, see, got } = p;
after(() => p.end());
const BOX = `document.querySelector('.out textarea')`, at = () => w.js('location.pathname');
const open = async (t: string) => { if (await at() !== '/') { await tap('.back'); await w.until(`location.pathname === '/'`); } await tap(`.sess[data-key="${t}"]`); await w.until(`location.pathname === '/s/${t}'`); };
/** 앞에서 띄운 안내 글을 지운다. 남아 있으면 지난 일을 지금 일로 읽는다 */
const hush = () => w.js(`document.querySelector('#toast').hidePopover()`);
const write = async (text: string) => { await w.until(`!!${BOX}`); await w.js(`${BOX}.focus()`); await p.type(text); };

test('맥에서 켜고, QR 을 찍고, 허락하시면 폰이 연결된다', async () => {
  await p.go();
  const url = await p.join();
  assert.match(url, new RegExp(`^https://${HOST}/#k=[\\w-]{22}$`));
  assert.equal(await w.js('location.href'), `https://${HOST}/`, '표가 주소창에 남지 않는다');
  assert.ok(!line.seen.some((s) => s.includes(url.split('k=')[1])), '표가 주소로 서버에 가지 않는다');
  assert.equal(await w.js(`document.querySelector('.code').textContent`), await c.js(`document.querySelector('dialog .code').textContent`), '두 화면의 숫자가 같다');
  assert.equal(await c.js(`document.activeElement.tagName`), 'H2', '치시던 Enter 가 허락이 되지 않는다');
  await p.key('Enter');
  assert.equal(phone.view.devices.length, 0);
  await p.allow();
  await see('답하실 것이 없습니다');
  await c.until(`document.querySelector('.device small').textContent.includes('지금 보고 계심')`);
  await p.press('끊기', '.device');
  await see('맥에서 이 폰의 연결을 끊으셨습니다');
  assert.equal(await w.js(`localStorage.getItem('device')`), null);
  // 다시 연결
  await p.press('QR 띄우기', 'dialog');
  await c.until(`!!document.querySelector('.qr')`);
  await w.cmd('Page.navigate', { url: 'about:blank' });
  await w.cmd('Page.navigate', { url: phone.ticket().url });
  await p.allow();
  await c.js(`document.querySelectorAll('dialog').forEach((d) => d.close())`);
});

let t = '';
test('결재함에서 물음을 열어 대화를 보고 답한다', async () => {
  t = await p.asks();
  await see('크롤러를 운영에 배포할까요?');
  await tap('.entry', '크롤러를 운영에');
  await w.until(`location.pathname === '/s/${t}' && document.querySelectorAll('#talk .me').length === 1 && document.querySelectorAll('.items > li').length === 2`);
  assert.equal(await w.js(`document.querySelector('#talk .me p').textContent`), '물어봐');
  assert.ok(await w.js(`!!document.querySelector('.body.said') && ![...document.querySelectorAll('.body.said')].some((x) => x.checkVisibility())`), '대화에 있는 보고를 또 싣지 않는다');
  const size = (await p.terms.list()).map((i) => [i.cols, i.rows]);
  await write('둘 다 승인합니다');
  await tap('.out .go');
  await wait(() => got(t).includes('둘 다 승인합니다'), '답이 닿음');
  await see('답을 보냈습니다');
  await w.until(`document.querySelectorAll('#talk .me').length === 2`);
  assert.equal(await p.text(), '');
  assert.deepEqual((await p.terms.list()).map((i) => [i.cols, i.rows]), size, '맥 터미널의 크기는 그대로다');
  // 뒤로 가기는 첫 화면으로
  await w.js('history.back()');
  await w.until(`location.pathname === '/' && document.querySelector('#home').checkVisibility()`);
});

test('일하는 세션은 「⋯」에서 멈추고, 쉬는 세션에는 그 줄이 없다', async () => {
  await open(t);
  await write('오래 걸리는 일');
  await tap('.out .go');
  await wait(() => row(t)?.state === 'working', '일하는 중');
  assert.ok(!(await w.js(`document.querySelector('.out').textContent`) as string).includes('멈추기'), '보내기 옆에는 두지 않는다');
  await w.until(`document.querySelector('#head small').textContent.includes('일하는 중')`);
  await tap('.more');
  await tap('.acts button', '하던 일 멈추기');
  await see('멈췄습니다');
  await wait(() => row(t)?.state === 'idle', '멈춤');
  await w.until(`[...document.querySelectorAll('#talk .aside')].some((x) => x.textContent === '직접 멈추셨습니다') && !document.querySelector('#head small').textContent.includes('일하는 중')`);
  await tap('.more');
  assert.ok(!(await w.js(`document.querySelector('dialog .acts').textContent`) as string).includes('멈추기'));
  await w.js(`document.querySelector('dialog[open]').close()`);
  await hush();
});

test('자판이 올라와도 답 칸과 보내기가 보이고, 누를 것은 모두 48px 이상이다', async () => {
  await open(t);
  await write('한 줄');
  for (const [wide, high] of [[412, 915], [412, 480], [360, 780], [360, 400]]) {
    await p.size(wide, high);
    const [text, go, over] = await w.js(`(() => { const a = ${BOX}.getBoundingClientRect(), b = document.querySelector('.out .go').getBoundingClientRect(); return [[a.top, a.bottom], [b.top, b.bottom], document.documentElement.scrollWidth - innerWidth]; })()`);
    assert.ok(text[0] > 40 && text[1] < high && go[1] <= high && go[0] >= text[1], `${wide}x${high} ${text} ${go}`);
    assert.ok(over <= 0, '옆으로 넘치지 않는다');
  }
  await p.size(360, 780);
  const small = () => w.js(`[...document.querySelectorAll('button, .out textarea, .picks input, summary:not(.tool summary)')].filter((e) => e.checkVisibility()).map((e) => [e.textContent || e.tagName, Math.round(e.getBoundingClientRect().height)]).filter(([, h]) => h < 48)`);
  assert.deepEqual(await small(), []);
  await tap('.more');
  assert.deepEqual(await small(), []);
  await w.js(`document.querySelector('dialog').close()`);
  await tap('.back');
  await w.until(`location.pathname === '/'`);
  assert.deepEqual(await small(), []);
  await p.size(412, 915);
});

test('Enter 는 줄만 바꾸고, 한글을 맺는 중에도 보내지지 않는다', async () => {
  await open(t);
  const n = got(t).length;
  await w.js(`${BOX}.select()`);
  await p.type('첫 줄');
  const enter = async () => { await w.cmd('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await w.cmd('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 }); };
  await enter();
  await w.cmd('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
  // 조합하는 동안 온 소식에 답 칸이 새로 그려지면 글자를 잃는다
  const other = await p.rested();
  await see(row(other)!.name).catch(() => {});
  assert.equal(await p.text(), '첫 줄\n한');
  await p.type('한글');
  await enter();
  assert.equal(await p.text(), '첫 줄\n한글\n');
  await p.sleep(200);
  assert.equal(got(t).length, n);
  await w.js(`${BOX}.select()`);
  await p.type('!ls');
  await tap('.out .go');
  await see('셸에 넣은 글은 맥에서 그대로 명령으로 실행되어');
  assert.deepEqual([await p.text(), got(t).length], ['!ls', n], '막힌 글은 칸에 남는다');
  await w.js(`${BOX}.select()`);
  await p.type(' ');
});

test('지하철: 보낸 말이 닿았는데 답이 끊겨도, 이어지면 한 번만 나가고 「보냄」이라 한다', async () => {
  await open(t);
  await w.js(`${BOX}.select()`);
  await hush();
  line.deaf = '/api/send';
  await p.type('지하철에서 보낸 말');
  await tap('.out .go');
  await wait(() => got(t).includes('지하철에서 보낸 말'), '맥에는 닿음');
  p.cut();
  await see('맥과 끊겼습니다');
  assert.ok(!(await w.js('document.body.innerText')).includes('답을 보냈습니다'), '모르는 동안에는 보냈다고 하지 않는다');
  assert.equal(await p.text(), '지하철에서 보낸 말', '쓰던 글은 남아 있다');
  await p.sleep(1500);
  Object.assign(line, { down: false, deaf: '' });
  await see('답을 보냈습니다', 15_000);
  assert.equal(got(t).filter((x) => x === '지하철에서 보낸 말').length, 1);
  await w.until(`${BOX}.value === ''`);
});

test('신호 없이 보내다 화면을 닫으셔도, 다시 여시면 같은 말이 한 번만 나간다', async () => {
  await wait(() => row(t)?.state === 'idle', '쉼');
  await hush();
  p.cut();
  await w.until(`document.querySelector('#alert').textContent.includes('맥과 끊겼습니다')`);
  await write('터널에서 쓴 말');
  await tap('.out .go');
  await p.sleep(700);
  // 껍데기 화면은 신호 없이도 뜬다. 대화는 폰에 남아 있지 않다
  await w.cmd('Page.reload');
  await w.until(`!!document.querySelector('#alert') && document.querySelector('#alert').textContent.includes('맥과 끊겼습니다')`, 15_000);
  assert.ok(!(await w.js('document.body.innerText')).includes('물어봐'));
  assert.equal(got(t).includes('터널에서 쓴 말'), false);
  line.down = false;
  await wait(() => got(t).includes('터널에서 쓴 말'), '이어진 뒤 나감', 20_000);
  await see('답을 보냈습니다', 15_000);
  await p.sleep(1500);
  assert.equal(got(t).filter((x) => x === '터널에서 쓴 말').length, 1);
});

test('폰에 남는 것은 껍데기 화면과 쓰시던 글뿐이다', async () => {
  const kept = await w.js(`(async () => { const out = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname); return out.sort(); })()`);
  assert.deepEqual(kept, ['/', '/icon-192.png', '/phone.css', '/phone.js', '/phone.webmanifest']);
  assert.ok(!(await w.js(`JSON.stringify(localStorage)`)).includes('준비를 마쳤습니다'));
});

test('셸은 보기만 되고, 이름 바꾸기·닫기·새 세션·되살리기가 된다', async () => {
  const s = await hub.open({ folder: p.folder, claude: false });
  await wait(() => row(s)?.state === 'shell', '셸');
  await p.terms.type(s, 'echo 셸의-화면\r');
  await open(s);
  await see('폰에서는 셸에 글을 넣지 않습니다');
  assert.equal(await w.js(`!!${BOX}?.checkVisibility()`), false);
  await tap('#plain button', '터미널 보기');
  await w.until(`document.querySelector('dialog.screen pre')?.textContent.includes('셸의-화면')`);
  await tap('dialog .go');
  await tap('.more');
  await tap('.acts button', '이름 바꾸기');
  await w.until(`!!document.querySelector('dialog input')`);
  await w.js(`document.querySelector('dialog input').focus()`);
  await p.type('폰이 지은 이름');
  await tap('dialog .go');
  await wait(() => row(s)?.name === '폰이 지은 이름', '이름');
  await tap('.more');
  await tap('.acts button', '세션 닫기');
  await see('셸에서 하던 것은 되살릴 수 없습니다');
  await tap('dialog button', '세션 닫기');
  await wait(() => !row(s), '닫힘');
  await w.until(`location.pathname === '/'`);

  const n = hub.view.rows.length;
  await tap('#new');
  await tap('.choices button');
  await wait(() => hub.view.rows.length === n + 1, '새 세션');
  await w.until(`location.pathname.startsWith('/s/')`);
  assert.notEqual(row((await at()).slice(3))!.state, 'shell', '셸이 아니라 Claude 를 띄운다');
  // 닫은 세션 되살리기
  const { sid, name } = row(t)!;
  await hub.close(t, true);
  await wait(() => hub.view.closed.some((x) => x.term === t), '닫힘');
  await tap('.back');
  await tap('#closed');
  await tap('.choices button', name);
  await wait(() => hub.view.rows.some((r) => r.sid === sid && r.state === 'idle'), '되살아남', 15_000);
});

test('봇은 맨 위에 보이고, 누르시면 떠서 대화가 이어진다', async () => {
  const { createBot } = await import('../src/bots.ts');
  if (await at() !== '/') await tap('.back');
  assert.equal(await w.js(`!!document.querySelector('.bots')`), false, '봇이 없으면 묶음도 없다');
  createBot('응석', '링크를 읽고 사실인지 확인하는 봇');
  await hub.latest();
  await see('링크를 읽고 사실인지 확인하는 봇');
  assert.equal(await w.js(`document.querySelector('#sessions section').className`), 'bots');
  assert.equal(await w.js(`!!document.querySelector('.plus')`), false, '만들고 옮겨 오는 일은 맥에서 하신다');
  await tap('.sess.asleep');
  const b = await wait(() => hub.view.rows.find((r) => r.bot === '응석' && r.state === 'idle')?.term, '봇이 뜸', 15_000);
  await w.until(`location.pathname === '/s/${b}'`);
  await write('안녕');
  await tap('.out .go');
  await w.until(`document.querySelector('#talk .me p')?.textContent === '안녕' && !!document.querySelector('#talk .claude')`, 15_000);
  await tap('.more');
  assert.deepEqual(await w.js(`[...document.querySelectorAll('.acts button')].map((x) => x.textContent)`), ['터미널 보기', '세션 닫기'], '봇의 이름은 편지 주소라 바꾸지 않는다');
  await w.js(`document.querySelector('dialog').close()`);
  // 닫으면 닫은 세션이 아니라 꺼진 봇으로 돌아간다. 누르면 하던 대화가 이어진다
  const { sid } = row(b)!;
  await hub.close(b, true);
  await w.until(`location.pathname === '/' && !!document.querySelector('.sess.asleep')`);
  await tap('.sess.asleep');
  await wait(() => hub.view.rows.some((r) => r.bot === '응석' && r.state === 'idle' && r.sid === sid), '이어짐', 15_000);
  await w.until(`location.pathname.startsWith('/s/')`);
});

test('창이 떠 있는 세션은 맥에서 고르시라고 알린다', async () => {
  const x = await p.rested();
  await p.say(x, '창 띄워');
  await wait(() => row(x)?.state === 'window', '창');
  await open(x);
  await see('이 창은 맥에서 직접 골라 주세요');
});

test('선택지 창은 폰에서도 고르신다', async () => {
  const x = await p.rested(), opts = (ls: string[]) => ls.map((label) => ({ label, description: `${label} 을 고르면 그렇게 합니다` }));
  await p.terms.type(x, `\x1b[200~골라 ${JSON.stringify([{ question: '어느 쪽으로 할까요?', header: '방향', multiSelect: false, options: opts(['왼쪽', '오른쪽']) }, { question: '무엇을 넣을까요?', header: '재료', multiSelect: true, options: opts(['소금', '설탕']) }])}\x1b[201~\r`);
  await wait(() => card(x)?.items.length === 2, '창');
  await open(x);
  await see('고르는 창을 띄웠습니다: 어느 쪽으로 할까요? / 무엇을 넣을까요?');
  await tap('.picks button', '오른쪽');
  await see('아직 고르지 않으신 물음이 1개 있습니다');
  await tap('.picks button', '소금');
  await tap('.picks button', '설탕');
  // 맥에 닿은 뒤 답만 끊겨도 두 번 고르지 않는다
  line.deaf = '/api/pick';
  await tap('.out .go');
  await see('맥과 끊겼습니다. 이어지면 한 번만 보냅니다');
  line.deaf = '';
  await see('답을 보냈습니다');
  await w.until(`[...document.querySelectorAll('.me')].at(-1)?.innerText.includes('무엇을 넣을까요? → 소금, 설탕')`, 10_000);
  assert.equal(readFileSync(join(p.home, '.claude/projects/x', `${row(x)!.sid}.jsonl`), 'utf8').split('"toolUseResult"').length - 1, 1);
});

test('알림을 켜면 맥에 받을 자리를 알리고, 누르시면 그 세션이 열린다', async () => {
  await c.cmd('Browser.grantPermissions', { origin: `https://${HOST}`, permissions: ['notifications'] });
  if (await at() !== '/') await tap('.back');
  // 시험에서는 진짜 푸시 서비스에 등록하지 않는다
  await w.js(`(() => { const pair = crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']); let on = null;
    PushManager.prototype.getSubscription = async () => on;
    PushManager.prototype.subscribe = async (o) => { const pub = await crypto.subtle.exportKey('raw', (await pair).publicKey), k = Uint8Array.from(atob(o.applicationServerKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer; return on = { endpoint: 'https://fcm.googleapis.com/fcm/send/test', options: { applicationServerKey: k }, getKey: (n) => n === 'auth' ? new Uint8Array(16).buffer : pub, unsubscribe: async () => { on = null; return true; } }; };
    Notification.requestPermission = async () => 'granted'; Object.defineProperty(Notification, 'permission', { get: () => 'granted' }); })()`);
  await tap('#bell');
  await tap('dialog .go');
  // 「이 폰으로 알립니다」 는 창의 설명에도 있어, 화면의 글로는 켜졌는지 모른다
  await wait(() => phone.view.devices[0].push, '켜짐');
  assert.equal(JSON.parse(readFileSync(join(p.home, 'state/phone.json'), 'utf8')).devices[0].push.endpoint, 'https://fcm.googleapis.com/fcm/send/test');
  await tap('#bell');
  await tap('dialog button', '알림 끄기');
  await wait(() => !phone.view.devices[0].push, '꺼짐');
  // 서비스 워커가 알림을 누르셨을 때 보내는 말
  const x = hub.view.rows.find((r) => card(r.term))!.term;
  await w.js(`navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { path: '/s/${x}' } }))`);
  await w.until(`location.pathname === '/s/${x}'`);
});

test('스위치를 끄시면 폰은 바로 끊긴다', async () => {
  await p.go();
  await p.click('#phones');
  await p.click('.toggle');
  await c.until(`document.querySelector('.toggle').getAttribute('aria-checked') === 'false'`);
  await see('맥과 끊겼습니다');
  assert.ok(await w.js(`!!localStorage.getItem('device')`), '다시 켜시면 그대로 이어진다');
  await p.click('.toggle');
  await w.until(`document.querySelector('#alert').hidden`, 15_000);
  const bad = [...c.errors, ...w.errors].filter((e) => !/ERR_|status of (?:401|403|50\d)|WebSocket/.test(e));
  assert.deepEqual(bad, []);
});

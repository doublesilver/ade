// 맥에서 세션을 대화로 볼 때: 터미널을 덮은 동안 글자가 보이지 않는 터미널로 가지 않고, 옮겨 다니셔도 그대로이고, 쓰시던 글을 잃지 않는다.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { answer, page, sleep, TEXT } from './page.ts';

const p = await page(), { c, hub, wait, row, card, go, key, type, click, press, focused, folder, got } = p;
/** 물음이 있는 세션, 다 마친 세션, 빈 셸 */
let a = '', b = '', s = '';
before(async () => { a = await p.asks(); b = await p.rested(); s = await hub.open({ folder: join(p.home, 'projects/다라'), claude: false }); await wait(() => row(s)?.state === 'shell', '셸'); });
after(p.end);
const talking = `document.querySelector('#drawer.talking')?.checkVisibility() === true`, box = `document.activeElement === ${TEXT}`;
const on = async () => { await key('KeyJ', 'meta', 'shift'); await c.until(`${talking} && !!document.querySelector('#talk .me')`); };
const said = () => c.js(`[...document.querySelectorAll('#talk .me p')].map((x) => x.textContent)`) as Promise<string[]>;
const to = (term: string) => click(`.sess[data-term="${term}"]`);
const off = async () => { if (await c.js(talking)) await key('KeyJ', 'meta', 'shift'); await c.until(`!(${talking})`); };
const screen = (term: string) => hub.terms.text(term, 30);

test('⇧⌘J 를 누르시면 대화가 터미널을 덮고, 치시는 글은 답 칸으로만 간다', async () => {
  await go(`/s/${b}`);
  await on();
  assert.deepEqual([await said(), await c.js(box)], [['안녕'], true]);
  await type('대화에서 하는 말');
  assert.ok(!(await screen(b)).includes('대화에서'), '덮인 터미널에 들어가지 않는다');
  await key('Enter', 'meta');
  await wait(() => got(b).includes('대화에서 하는 말'), '세션이 받음');
  await c.until(`document.querySelectorAll('#talk .me').length === 2 && document.querySelectorAll('#talk .claude').length === 2`);
  // 보내신 뒤에도 펴진 채이고, 바로 이어 쓰신다
  await c.until(`${talking} && ${box} && ${answer} === ''`);
  // 보고 원문과 마지막 지시는 대화에 있으므로 카드에 또 싣지 않는다
  assert.equal(await c.js(`[...document.querySelectorAll('#drawer .body.said')].some((x) => x.checkVisibility())`), false);
  await key('KeyJ', 'meta', 'shift');
  await wait(async () => (await focused()) === b, '접으면 터미널로');
  assert.deepEqual([await c.js(talking), c.errors], [false, []]);
});

test('셸이나 결재함에 다녀오셔도, 화면이 다시 읽혀도 대화로 보시던 그대로다', async () => {
  await go(`/s/${b}`);
  await on();
  await to(s);
  await wait(async () => (await focused()) === s, '셸에는 대화가 없다');
  assert.equal(await c.js(talking), false);
  await to(a);
  await c.until(`${talking} && ${box} && document.querySelector('#talk .me p')?.textContent === '물어봐' && document.querySelectorAll('#drawer .picks').length === 2`);
  await key('KeyI', 'meta');
  await c.until(`document.body.classList.contains('inbox')`);
  assert.equal(await c.js(`!!document.querySelector('#ask-card > .card')`), true, '카드는 결재함으로 돌아가 있다');
  await to(b);
  await c.until(`${talking} && ${box} && document.querySelector('#talk .me p')?.textContent === '안녕'`);
  await go(`/s/${b}`);
  await c.until(`${talking} && !!document.querySelector('#talk .me')`);
  // 카드만 보시거나 터미널로 가시면 거기서 끝난다
  await key('KeyJ', 'meta');
  await c.until(`!(${talking}) && document.querySelector('#drawer .card')?.checkVisibility()`);
  await to(a);
  await c.until(`document.querySelector('#head .name')?.textContent === ${JSON.stringify(row(a)!.name)}`);
  assert.equal(await c.js(talking), false);
  await key('KeyJ', 'meta');
});

test('빈 칸에 계신 동안 온 물음은 바로 보이고, 쓰시던 글이 있으면 그대로 두고 알린다', async () => {
  await go(`/s/${b}`);
  await on();
  await p.say(b, '물어봐');
  await c.until(`document.querySelectorAll('#drawer .picks').length === 2`, 15_000);
  assert.deepEqual([await c.js(box), await c.js(`document.querySelector('#drawer .fresh')?.checkVisibility() ?? false`)], [true, false], '초점은 새로 그린 칸에 있다');
  await type('쓰던 글');
  await p.say(b, '안녕');
  await c.until(`document.querySelector('#drawer .fresh')?.checkVisibility() && document.querySelector('#drawer .fresh').textContent.includes('쓰시던 글은 그대로입니다')`, 15_000);
  assert.equal(await c.js(answer), '쓰던 글');
  await press('새로 보기', '#drawer');
  await c.until(`!document.querySelector('#drawer .picks')`);
  assert.equal(await c.js(answer), '쓰던 글');
  await p.wipe();
  await off();
});

test('일하는 세션은 「멈추기」로 멈추고, 쉬는 세션에는 그 단추가 없다', async () => {
  await go(`/s/${b}`);
  await on();
  const stop = `[...document.querySelectorAll('#drawer .out button')].find((x) => x.textContent === '멈추기')?.checkVisibility() ?? false`;
  assert.equal(await c.js(stop), false);
  await type('오래 걸리는 일');
  await key('Enter', 'meta');
  await wait(() => row(b)?.state === 'working', '일하는 중');
  await c.until(stop);
  await press('멈추기', '#drawer');
  await wait(() => row(b)?.state === 'idle', '멈춤');
  await c.until(`[...document.querySelectorAll('#talk .aside')].some((x) => x.textContent === '직접 멈추셨습니다') && !(${stop})`);
  // 쉬는 세션이나 다른 대화에는 누르지 않는다
  for (const [sid, why] of [[row(b)!.sid, '지금은 일하는 중이 아닙니다'], ['없는-대화', '그사이 이 칸의 대화가 바뀌었습니다']]) await assert.rejects(hub.halt(b, sid), { message: why });
  await off();
});

test('대화에서 찾고, 글자 크기를 바꾸고, 고르는 창에 답하신다', async () => {
  await go(`/s/${a}`);
  await on();
  await key('KeyF', 'meta');
  await type('크롤러를 운영에');
  await key('Enter');
  await wait(() => c.js(`CSS.highlights.get('hit')?.size > 0`), '찾음');
  await key('Escape');
  await c.until(`!document.querySelector('.find') && ${box}`);
  const size = () => c.js(`document.querySelector('#talk .claude p').getBoundingClientRect().height`) as Promise<number>, was = await size();
  await key('Equal', 'meta');
  await key('Equal', 'meta');
  await wait(async () => (await size()) > was, '대화의 글자가 커짐');
  await key('Digit0', 'meta');
  await p.say(a, `골라 ${JSON.stringify([{ question: '어디에 배포할까요?', header: '곳', multiSelect: false, options: [{ label: '시험 서버', description: '' }, { label: '운영', description: '' }] }])}`);
  await c.until(`document.querySelectorAll('#drawer .picks.tall button').length === 2`, 15_000);
  await wait(() => c.js(`document.activeElement?.id === 'drawer'`), '답 칸이 없으면 대화에 초점');
  await key('Digit1');
  await c.until(`document.querySelector('#drawer .picks.tall [aria-pressed="true"]')?.textContent.includes('시험 서버')`);
  await key('Enter', 'meta');
  await c.until(`[...document.querySelectorAll('#talk .me p')].at(-1).textContent === '시험 서버' && ${talking}`, 20_000);
  await off();
});

test('나눈 칸에서는 오른쪽에만 펴고, 새로 뜬 세션에 이미 치고 계시면 덮지 않는다', async () => {
  await go(`/s/${b}`);
  await on();
  assert.ok(await c.js(`(() => { const d = document.getElementById('drawer').getBoundingClientRect(), s = document.getElementById('stage').getBoundingClientRect(); return d.left <= s.left + 1 && d.right >= s.right - 1; })()`), '한 칸이면 다 덮는다');
  await key('KeyD', 'meta');
  await wait(() => row(b) && hub.view.rows.filter((r) => r.tab === row(b)!.tab).length === 2, '칸을 나눔');
  const near = hub.view.rows.find((r) => r.tab === row(b)!.tab && r.term !== b)!.term;
  await wait(async () => (await focused()) === near, '새 셸로');
  await key('BracketLeft', 'meta');
  await c.until(`${talking} && ${box}`);
  assert.ok(await c.js(`document.getElementById('drawer').getBoundingClientRect().left > document.getElementById('stage').getBoundingClientRect().left + 100`), '옆 칸이 보인다');
  // 덮인 터미널의 부품이 대화 위로 올라오지 않는다
  assert.equal(await c.js(`(() => { const e = document.querySelector('#stage .xterm-decoration-overview-ruler'), b = e.getBoundingClientRect(); e.style.pointerEvents = 'auto'; const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); e.style.pointerEvents = ''; return !!top.closest('#drawer'); })()`), true);
  await key('BracketRight', 'meta');
  await wait(async () => (await focused()) === near && !(await c.js(talking)), '셸로 돌아옴');
  await hub.close(near, true);
  // 새 세션: 뜨자마자 터미널에 치기 시작하셨으면 그대로 둔다
  await key('KeyT', 'meta', 'alt');
  const n = await wait(() => hub.view.rows.find((r) => ![a, b, s, near].includes(r.term))?.term, '새 세션');
  await wait(async () => (await focused()) === n, '새 세션에 초점');
  await key('KeyX');
  await wait(() => row(n)?.state === 'idle' && card(n), '새 세션이 뜸', 20_000);
  await sleep(1200);
  assert.deepEqual([await c.js(talking), await focused()], [false, n]);
  await to(b);
  await c.until(talking);
  await to(n);
  await c.until(`${talking} && ${box}`);
  await off();
  await hub.close(n, true);
});

test('맥의 문도 목록에 있는 세션의 대화만, 열쇠가 있을 때만 준다', async () => {
  const at = p.at(), ask = (q: string, k = p.token) => fetch(`${at}/api/talk?${q}`, { headers: k ? { authorization: `Bearer ${k}` } : {} });
  const r = await ask(`term=${b}`), j = await r.json() as { sid: string; items: { who: string; text: string }[] };
  assert.deepEqual([r.status, j.sid, j.items[0].text], [200, row(b)!.sid, '안녕']);
  assert.deepEqual([(await ask(`term=${b}`, '')).status, (await ask('term=term_none')).status, (await ask('term=../../etc/passwd')).status], [401, 404, 404]);
  // 비밀값은 가려서 준다
  writeFileSync(join(p.home, 'reply.txt'), '접속은 password=Tr0ub4dor&3xyz 입니다.');
  await p.say(b, '열쇠 알려줘');
  await wait(async () => JSON.stringify(await (await ask(`term=${b}`)).json()).includes('〔가림〕'), '가려서 줌');
  assert.ok(!JSON.stringify(await (await ask(`term=${b}`)).json()).includes('Tr0ub4dor'));
});

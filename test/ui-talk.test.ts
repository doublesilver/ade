// 맥에서 세션을 대화로 볼 때: 터미널을 덮은 동안 글자가 보이지 않는 터미널로 가지 않고, 옮겨 다니셔도 그대로이고, 쓰시던 글을 잃지 않는다.
import assert from 'node:assert/strict';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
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
const stop = `[...document.querySelectorAll('#drawer .out button')].find((x) => x.textContent === '멈추기')?.checkVisibility() ?? false`;
/** 이 세션의 등록 파일 */
const reg = async (term: string) => join(p.home, '.claude/sessions', `${(await hub.desk.list()).find((x) => x.id === term)!.pid}.json`);
const nowhere = `document.activeElement === document.body`;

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
  assert.equal(await c.js(`[...CSS.highlights.get('hit')].every((r) => r.startContainer.parentElement.checkVisibility())`), true, '숨긴 보고 원문은 세지 않는다');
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
  // 빈 답 칸에 막 치시려던 참이면, 이어 치신 숫자가 창의 선택이 되지 않는다
  await key('Digit1');
  await sleep(300);
  assert.equal(await c.js(`!!document.querySelector('#drawer .picks.tall [aria-pressed="true"]')`), false);
  await sleep(1400);
  await key('Digit1');
  await c.until(`document.querySelector('#drawer .picks.tall [aria-pressed="true"]')?.textContent.includes('시험 서버')`);
  await key('Enter', 'meta');
  await c.until(`[...document.querySelectorAll('#talk .me p')].at(-1).textContent === '시험 서버' && ${talking}`, 20_000);
  await off();
});

test('일하는 중에 보내신 말은 줄 선 채로 보이고, 읽히면 대화에 한 번만 올라온다', async () => {
  await go(`/s/${b}`);
  await on();
  const waiting = () => c.js(`[...document.querySelectorAll('#talk .waiting p')].map((x) => x.textContent)`) as Promise<string[]>, stops = () => c.js(`[...document.querySelectorAll('#talk .aside')].filter((x) => x.textContent === '직접 멈추셨습니다').length`) as Promise<number>, was = await stops();
  await type('오래 걸리는 일');
  await key('Enter', 'meta');
  await c.until(`(${stop}) && ${box} && ${answer} === '' && !${TEXT}.readOnly`);
  await type('오래 걸리는 다음 일');
  await key('Enter', 'meta');
  await wait(async () => (await waiting()).join() === '오래 걸리는 다음 일', '줄 선 말이 보임');
  assert.equal(await c.js(`document.querySelector('#talk .waiting').getBoundingClientRect().bottom <= document.querySelector('#drawer .out').getBoundingClientRect().top + 1`), true, '답 칸에 가리지 않는다');
  // 두 번 누르셔도 줄 서 있던 일은 멈추지 않는다
  await press('멈추기', '#drawer');
  await press('멈추기', '#drawer');
  await wait(async () => !(await waiting()).length && (await said()).filter((x) => x === '오래 걸리는 다음 일').length === 1, '읽혀서 대화에 올라옴');
  await sleep(600);
  assert.deepEqual([await stops(), row(b)?.state], [was + 1, 'working']);
  await sleep(1600);
  await hub.halt(b, row(b)!.sid);
  await wait(() => row(b)?.state === 'idle', '멈춤');
  // 글을 쓰시는 사이에 일을 시작해도 단추가 나온다
  await type('쓰던 글');
  await p.say(b, '오래 걸리는 일');
  await c.until(stop);
  assert.equal(await c.js(answer), '쓰던 글');
  await sleep(1600);
  await hub.halt(b, row(b)!.sid);
  await c.until(`!(${stop})`);
  await p.wipe();
  await off();
});

test('덮인 터미널과 옆 세션에는 어떻게 해도 글이 들어가지 않는다', async () => {
  await go(`/s/${b}`);
  await wait(async () => (await focused()) === b, '터미널에 초점');
  await key('KeyX');
  await on();
  for (let i = 0; i < 30; i++) { await key('Tab', 'shift'); assert.equal(await focused(), '', `⇧Tab ${i + 1}번`); }
  await c.js(`${TEXT}.focus()`);
  // 보내시자마자 찾기를 여시면 찾을 말은 찾기 칸으로 간다
  await type('바로 찾기');
  await key('Enter', 'meta');
  await key('KeyF', 'meta');
  await wait(() => got(b).includes('바로 찾기') && row(b)?.state === 'idle', '세션이 받음');
  await sleep(300);
  await type('찾을 말');
  assert.deepEqual([await c.js(`document.querySelector('.find input')?.value`), await c.js(answer)], ['찾을 말', '']);
  await key('Escape');
  // Claude 가 잠깐 안 보이면 접히지만 터미널에 이어 치시게 하지 않고, 돌아오면 다시 편다
  const at = await reg(b);
  await c.until(box);
  renameSync(at, `${at}.away`);
  await c.until(`!(${talking})`);
  assert.equal(await c.js(nowhere), true);
  renameSync(`${at}.away`, at);
  await c.until(`${talking} && ${box}`);
  // 폰이나 다른 세션이 닫았으면, 옮겨 간 세션에 이어 치시게 하지 않는다. 이 화면에서 닫으셨으면 이어 치신다
  const [n, m] = [await p.rested(), await p.rested()];
  await to(n);
  await c.until(`${talking} && ${box}`);
  await type('쓰던 글');
  await hub.close(n, true);
  await c.until(`!document.querySelector('.sess[data-term="${n}"]')`);
  await type('이어 쓴 글');
  assert.deepEqual([await c.js(nowhere), await c.js(`[...document.querySelectorAll('textarea')].some((x) => x.value.includes('이어 쓴'))`)], [true, false]);
  await to(m);
  await c.until(`${talking} && ${box}`);
  await key('KeyW', 'meta');
  await c.until(`document.activeElement?.closest('dialog') !== null`);
  await key('Enter');
  await c.until(`!document.querySelector('.sess[data-term="${m}"]') && ${talking} && ${box}`);
  // 목록을 읽지 못하는 동안에도, 셸로 옮기시면 앞 세션의 답 칸은 접힌다
  await to(b);
  await c.until(`${talking} && ${box}`);
  const broken = join(p.home, '.claude/sessions', `${process.pid}.json`);
  writeFileSync(broken, JSON.stringify({ pid: process.pid, sessionId: 'x' }));
  await c.until(`!document.getElementById('alert').hidden`);
  await to(s);
  await c.until(`!(${talking})`);
  writeFileSync(broken, JSON.stringify({ pid: process.pid, sessionId: 'x', entrypoint: 'sdk' }));
  await c.until(`document.getElementById('alert').hidden`, 15_000);
  await to(b);
  await off();
});

test('보고가 저절로 접히거나 세션이 닫혀도, 터미널이나 창에 쓰시던 초점은 그대로다', async () => {
  const x = await p.rested();
  await go(`/s/${x}`);
  await key('KeyJ', 'meta');
  await c.until(`document.getElementById('drawer').checkVisibility() && !(${talking})`);
  await c.js(`document.querySelector('.pane[data-term="${x}"] .xterm-helper-textarea').focus()`);
  await type('/quit');
  await key('Enter');
  await c.until(`!document.getElementById('drawer').checkVisibility()`);
  assert.equal(await focused(), x, '셸에 이어 치신다');
  await key('KeyK', 'meta');
  await c.until(`document.activeElement?.closest('dialog') !== null`);
  await hub.close(x, true);
  await c.until(`!document.querySelector('.sess[data-term="${x}"]')`);
  await type('찾을 말');
  assert.equal(await c.js(`document.activeElement.closest('dialog') && document.activeElement.value`), '찾을 말');
  await key('Escape');
});

test('위로 굴려 읽으시며 쓰셔도, 물음이 바뀌었다는 줄이 보인다', async () => {
  writeFileSync(join(p.home, 'reply.txt'), Array.from({ length: 60 }, (_, i) => `${i + 1}번째 줄입니다.`).join('\n\n'));
  await go(`/s/${b}`);
  await on();
  await p.say(b, '열쇠 알려줘');
  await c.until(`document.querySelector('#drawer').scrollHeight > 1500`, 15_000);
  await type('쓰던 글');
  await c.js(`document.querySelector('#drawer').scrollTop = 0`);
  rmSync(join(p.home, 'reply.txt'));
  await p.say(b, '물어봐');
  await c.until(`document.querySelector('#drawer .fresh')?.checkVisibility()`, 15_000);
  await c.js(`document.querySelector('#drawer').scrollTop = 0`);
  assert.equal(await c.js(`(() => { const q = document.querySelector('#drawer .fresh').getBoundingClientRect(); return document.elementFromPoint(q.left + 20, q.top + q.height / 2)?.closest('.fresh') !== null; })()`), true);
  await p.wipe();
  await off();
});

test('나눈 칸에서는 그 세션의 칸만 덮고, 새로 뜬 세션에 이미 치고 계시면 덮지 않는다', async () => {
  await go(`/s/${b}`);
  await on();
  assert.ok(await c.js(`(() => { const d = document.getElementById('drawer').getBoundingClientRect(), s = document.getElementById('stage').getBoundingClientRect(); return d.left <= s.left + 1 && d.right >= s.right - 1; })()`), '한 칸이면 다 덮는다');
  await key('KeyD', 'meta');
  await wait(() => row(b) && hub.view.rows.filter((r) => r.tab === row(b)!.tab).length === 2, '칸을 나눔');
  const near = hub.view.rows.find((r) => r.tab === row(b)!.tab && r.term !== b)!.term;
  await wait(async () => (await focused()) === near, '새 셸로');
  await key('BracketLeft', 'meta');
  await c.until(`${talking} && ${box}`);
  // 왼쪽 칸을 대화로 보셔도 오른쪽 칸은 다 보인다. 창 크기를 바꾸셔도 따라간다
  const fits = `(() => { const [d, q, o] = ['#drawer', '.pane[data-term="${b}"]', '.pane[data-term="${near}"]'].map((x) => document.querySelector(x).getBoundingClientRect()), n = document.querySelector('.pane[data-term="${b}"] .pane-name').getBoundingClientRect(); return Math.abs(d.left - q.left) < 1 && Math.abs(d.right - q.right) < 1 && Math.abs(d.top - n.bottom) < 1 && Math.abs(d.bottom - q.bottom) < 1 && d.right <= o.left + 1; })()`;
  assert.equal(await c.js(fits), true, '그 칸만 덮는다');
  await p.size(1100, 700);
  await c.until(fits);
  await p.size(1440, 900);
  await c.until(fits);
  // 옆 칸을 누르셨다가 다시 이 칸을 누르셔도 대화의 답 칸으로 돌아온다
  await click(`.pane[data-term="${near}"] .pane-term`);
  await wait(async () => (await focused()) === near && !(await c.js(talking)), '옆 칸으로');
  await click(`.pane[data-term="${b}"] .pane-term`);
  await c.until(`${talking} && ${box}`);
  await key('Enter', 'meta', 'shift');
  await c.until(`(() => { const d = document.getElementById('drawer').getBoundingClientRect(), s = document.getElementById('stage').getBoundingClientRect(); return d.left <= s.left + 1 && d.right >= s.right - 1; })()`);
  await key('Enter', 'meta', 'shift');
  await c.until(`${fits} && ${box}`);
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

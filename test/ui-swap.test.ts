// 보시던 창·카드·칸이 은석님 손이 아니라 소식으로 바뀔 때: 누르신 것이 다른 물음의 답이 되지 않고, 이어 쓰시는 글을 잃지 않는다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { answer, page, sleep, TEXT } from './page.ts';

const p = await page(), { c, hub, wait, row, card, go, key, type, click, focused, folder, got } = p;
/** 다 마친 세션 둘 */
let a = '', b = '';
before(async () => { a = await p.rested(); b = await p.rested(); });
after(p.end);
const talking = `document.querySelector('#drawer.talking')?.checkVisibility() === true`, box = `document.activeElement === ${TEXT}`, gone = (term: string) => c.until(`!document.querySelector('.sess[data-term="${term}"]')`);
const on = async () => { if (!await c.js(talking)) await key('KeyJ', 'meta', 'shift'); await c.until(`${talking} && !!document.querySelector('#talk .me')`); };
const off = async () => { if (await c.js(talking)) await key('KeyJ', 'meta', 'shift'); await c.until(`!(${talking})`); };
const ask = (term: string, question: string, options: string[]) => p.say(term, `골라 ${JSON.stringify([{ question, header: '곳', multiSelect: false, options: options.map((label) => ({ label, description: '' })) }])}`);
const shown = (q: string) => c.until(`document.querySelector('.card .picks.tall')?.closest('li').textContent.includes('${q}')`, 20_000);
const marked = () => c.js(`document.querySelector('.card .picks.tall [aria-pressed="true"]')?.textContent.trim() ?? ''`) as Promise<string>;
const texts = (sel: string) => c.js(`[...document.querySelectorAll('${sel}')].map((x) => x.textContent)`) as Promise<string[]>;
const waiting = () => texts('#talk .waiting p'), said = () => texts('#talk .me:not(.waiting) p');
/** 폰에서 창에 답하신다 */
const byPhone = async (term: string, at: number) => { const x = card(term)!, r = await hub.choose({ term, sid: x.sid, ask: x.key.slice('window:'.length), picks: [{ at: [at], text: '' }] }); assert.equal(r.how, 'sent', r.why); };
const stop = `[...document.querySelectorAll('#drawer .out button')].find((x) => x.textContent === '멈추기')`;
/** 마우스로 「멈추기」 */
const halt = async () => { await c.until(`${stop}?.checkVisibility()`); const at = await c.js(`(() => { const q = ${stop}.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`); await p.mouse('Pressed', at); await p.mouse('Released', at); };
const working = (term: string) => wait(() => row(term)?.state === 'working', '일하는 중');

test('폰에서 창에 답하시면, 맥의 대화에서는 답 칸으로 돌아와 바로 이어 쓰신다', async () => {
  await go(`/s/${b}`);
  await on();
  await ask(b, '어디에 배포할까요?', ['시험 서버', '운영']);
  await shown('어디에 배포할까요?');
  assert.equal(await c.js(`document.activeElement.id`), 'drawer', '창이 떠 있으면 답 칸이 없다');
  await byPhone(b, 0);
  await c.until(`${box} && ${answer} === ''`, 20_000);
  await off();
});

test('보시던 창이 다른 창으로 바뀐 순간 누르신 숫자와 Enter 는 그 창의 답이 되지 않는다', async () => {
  await go(`/s/${b}`);
  await on();
  await ask(b, '어디에 배포할까요?', ['시험 서버', '운영']);
  await shown('어디에 배포할까요?');
  await sleep(1200);
  await byPhone(b, 0);
  await wait(() => row(b)?.state === 'idle', '앞 창이 닫힘');
  await ask(b, '운영 자료를 지울까요?', ['지움', '그대로 둠']);
  await shown('운영 자료를 지울까요?');
  await key('Digit1');
  await key('Enter');
  await sleep(800);
  assert.deepEqual([await marked(), row(b)?.state], ['', 'window']);
  assert.match((await texts('#toast'))[0], /^방금 바뀐 창이라/, '눌러도 안 되는 까닭이 보인다');
  // 보시고 다시 누르시면 고르신 것이다
  await sleep(400);
  await key('Digit2');
  await c.until(`document.querySelector('.card .picks.tall [aria-pressed="true"]')?.textContent.includes('그대로 둠')`);
  await key('Enter');
  await wait(async () => (await said()).at(-1) === '그대로 둠', '고르신 답이 감', 20_000);
  await off();
});

test('보시던 세션이 다른 곳에서 닫혀 결재함이 열려도, 치시던 숫자와 누르신 단추가 거기 창의 답이 되지 않는다', async () => {
  await ask(a, '운영 자료를 지울까요?', ['지움', '그대로 둠']);
  await wait(() => card(a)?.items.length, '창');
  const x = await p.rested();
  // 고르다 두신 창이다
  await go();
  await click(p.entry(a));
  await shown('운영 자료를 지울까요?');
  await sleep(1200);
  await key('Digit2');
  assert.match(await marked(), /그대로 둠/);
  // 다른 데 다녀오신 적이 없어, 닫히면 결재함으로 간다
  await c.js(`localStorage.setItem('recent', '[]')`);
  await go(`/s/${x}`);
  await on();
  await type('답은 ');
  await hub.close(x, true);
  await gone(x);
  await c.until(`document.body.classList.contains('inbox')`);
  await key('Digit1');
  await key('Enter');
  await c.js(`document.querySelector('#ask-card .go').click()`);
  await sleep(1000);
  assert.deepEqual([row(a)?.state, (await marked()).includes('그대로 둠')], ['window', true]);
  assert.match((await texts('#ask-card .fresh')).join(), /방금 바뀐 카드입니다/);
  await c.js(`document.querySelector('#ask-card .go').click()`);
  await wait(() => row(a)?.state === 'idle', '한 번 더 누르시면 간다', 20_000);
  await go();
  await c.js(`localStorage.setItem('chat', 'false')`);
});

test('셸을 스스로 끝내시면 옆 칸에 이어 치시고, 답을 쓰시는 사이에 닫힌 것이면 옆 칸으로 새지 않는다', async () => {
  const s = await hub.open({ folder, claude: false });
  await wait(() => row(s)?.state === 'shell', '셸');
  await go(`/s/${a}`);
  await off();
  await click(`.sess[data-term="${s}"]`);
  await wait(async () => (await focused()) === s, '셸에 초점');
  await type('exit');
  await key('Enter');
  await gone(s);
  await wait(async () => (await focused()) === a, '옆 칸에 초점');

  const x = await p.rested();
  await click(`.sess[data-term="${x}"]`);
  await wait(async () => (await focused()) === x, '그 세션에 초점');
  await type('안녕');
  await key('Enter');
  await wait(() => got(x).length === 2 && row(x)?.state === 'idle' && card(x)?.report, '터미널에서 하신 말을 받음');
  await click('#head .more');
  await click('#drawer .out textarea');
  await type('배포는 ');
  await hub.close(x, true);
  await gone(x);
  await type('승인합니다');
  await key('Enter');
  await sleep(1500);
  assert.deepEqual([await focused(), got(a).includes('승인합니다'), (await hub.terms.text(a, 30)).includes('승인합니다')], ['', false, false]);
});

test('「멈추기」를 누르시고 바로 이어 쓰신 글은 답 칸에 남고, 쓰시는 사이 대화 번호가 바뀌어도 멈춘다', async () => {
  await go(`/s/${b}`);
  await on();
  await type('오래 걸리는 일');
  await key('Enter', 'meta');
  await working(b);
  await c.until(`${box} && !${TEXT}.readOnly && ${answer} === ''`);
  await halt();
  await type('이제 ');
  await wait(() => row(b)?.state === 'idle', '멈춤');
  await sleep(600);
  await type('이것을');
  assert.equal(await c.js(answer), '이제 이것을');
  const old = row(b)!.sid;
  await hub.terms.type(b, '/clear\r');
  await wait(() => row(b)?.sid !== old, '번호가 바뀜');
  await hub.terms.type(b, '오래 걸리는 일\r');
  await working(b);
  await sleep(1600);
  await halt();
  await wait(() => row(b)?.state === 'idle', '바뀐 대화도 멈춤');
  assert.equal(await c.js(answer), '이제 이것을');
  await p.wipe();
  await off();
});

test('줄 선 말이 여럿이면 읽힌 것부터 하나씩 대화에 올라오고, 옆 세션에 얼른 다녀오셔도 그대로 보인다', async () => {
  const more = '오래 걸리는 다음 일', count = async () => [(await waiting()).filter((x) => x === more).length, (await said()).filter((x) => x === more).length];
  await go(`/s/${b}`);
  await on();
  await p.say(b, '오래 걸리는 일');
  await working(b);
  await p.say(b, more);
  await p.say(b, more);
  await wait(async () => (await count()).join() === '2,0', '둘 다 줄을 섬');
  await c.js(`for (const t of ['${a}', '${b}']) document.querySelector('.sess[data-term="' + t + '"]').click()`);
  await sleep(2500);
  assert.deepEqual(await count(), [2, 0], '다녀오셔도 보인다');
  for (const left of ['1,1', '0,2']) {
    await sleep(1600);
    await hub.halt(b, row(b)!.sid);
    await wait(async () => (await count()).join() === left, `하나씩 읽힘(${left})`);
    await sleep(2500);
    assert.equal((await count()).join(), left);
  }
  await sleep(1600);
  await hub.halt(b, row(b)!.sid);
  await wait(() => row(b)?.state === 'idle', '멈춤');
  assert.deepEqual(c.errors, []);
});

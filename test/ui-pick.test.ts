// 선택지 창에 카드에서 답하기: 고르신 것만, 고르신 창에, 보내실 때 한 번 들어간다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { page, sleep } from './page.ts';

const p = await page(), { c, hub, terms, wait, row, card, go, key, type, press, click } = p;
after(p.end);
const Q = (question: string, header: string, labels: string[], multiSelect = false) => ({ question, header, multiSelect, options: labels.map((label) => ({ label, description: `${label} 을 고르면 그렇게 합니다` })) });
const ONE = [Q('어느 쪽으로 할까요?', '방향', ['왼쪽', '오른쪽'])], TWO = [Q('자리는 어디로 할까요?', '자리', ['앞', '뒤']), Q('무엇을 넣을까요?', '재료', ['소금', '설탕', '후추'], true)];
const show = (t: string, qs: object[]) => terms.type(t, `\x1b[200~골라 ${JSON.stringify(qs)}\x1b[201~\r`);
/** 창을 띄운 세션의 카드를 결재함에서 연다 */
async function asked(qs: object[]): Promise<string> {
  const t = await p.claude(p.folder);
  await show(t, qs);
  await wait(() => card(t)?.items.length === qs.length, '창');
  await go();
  await click(p.entry(t));
  await c.until(`document.querySelectorAll('.card .picks.tall').length === ${qs.length}`);
  return t;
}
const answers = (t: string) => readFileSync(join(p.home, '.claude/projects/x', `${row(t)!.sid}.jsonl`), 'utf8').split('\n').filter((l) => l.includes('"toolUseResult"')).map((l) => JSON.parse(l).toolUseResult.answers);
const GO = `document.querySelector('.card .out .go')`, note = `document.querySelector('.card .out .bar [role=status]').textContent`, banner = `(document.querySelector('.card .fresh').hidden ? '' : document.querySelector('.card .fresh').textContent)`;
const on = () => c.js(`[...document.querySelectorAll('.card .picks button[aria-pressed="true"] b')].map((b) => b.textContent)`) as Promise<string[]>;
const field = (n: number) => `.items > li:nth-child(${n}) input`;

test('카드에서 고르고 보내시면 창에 그대로 들어간다', async () => {
  const t = await asked(TWO);
  assert.equal(await c.js(`${GO}.disabled`), true, '고르시기 전에는 보낼 수 없다');
  await press('2. 뒤');
  assert.equal(await c.js(note), '아직 고르지 않으신 물음이 1개 있습니다.');
  await press('1. 앞');
  assert.deepEqual(await on(), ['1. 앞'], '하나만 고르는 물음');
  await press('1. 소금');
  await press('3. 후추');
  await press('1. 소금');
  await press('2. 설탕');
  assert.deepEqual([await on(), await c.js(`${GO}.disabled`)], [['1. 앞', '2. 설탕', '3. 후추'], false]);
  assert.equal(answers(t).length, 0, '고르기만 해서는 아무것도 나가지 않는다');
  await key('Enter', 'meta');
  await wait(() => answers(t).length, '받음');
  assert.deepEqual(answers(t), [{ '자리는 어디로 할까요?': '앞', '무엇을 넣을까요?': '설탕, 후추' }]);
  await c.until(`document.querySelector('#toast').textContent.includes('답을 보냈습니다')`);
  assert.equal(await c.js(`Object.keys(localStorage).filter((k) => k.startsWith('pick:')).length`), 0, '보낸 것은 남기지 않는다');
});

test('직접 쓰시면 그 글이 답이 되고, 고르다 두신 것은 화면을 다시 열어도 남는다', async () => {
  const t = await asked(TWO);
  await press('2. 뒤');
  await click(field(1));
  await type('창가 자리로');
  assert.deepEqual(await on(), [], '하나만 고르는 물음에 쓰시면 고르신 것은 풀린다');
  await press('1. 소금');
  await click(field(2));
  await type('식초 조금');
  assert.deepEqual(await on(), ['1. 소금'], '여러 개를 고르는 물음에는 더해진다');
  await go();
  await click(p.entry(t));
  await c.until(`document.querySelector('${field(1)}')?.value === '창가 자리로' && document.querySelector('${field(2)}').value === '식초 조금'`);
  assert.deepEqual(await on(), ['1. 소금']);
  await click('.card .out .go');
  await wait(() => answers(t).length, '받음');
  assert.deepEqual(answers(t), [{ '자리는 어디로 할까요?': '창가 자리로', '무엇을 넣을까요?': '소금, 식초 조금' }]);
});

test('숫자로 고르면 다음 물음으로 넘어가고, 다 고르면 Enter 로 보낸다', async () => {
  const t = await asked([ONE[0], TWO[0]]);
  await c.js(`document.activeElement.blur()`);
  await key('Digit2');
  await key('Digit9');
  await key('Digit1');
  assert.deepEqual([await on(), await c.js(`document.activeElement === ${GO}`)], [['2. 오른쪽', '1. 앞'], true]);
  await key('Enter');
  await wait(() => answers(t).length, '받음');
  assert.deepEqual(answers(t), [{ '어느 쪽으로 할까요?': '오른쪽', '자리는 어디로 할까요?': '앞' }]);
});

test('창이 터미널에서 먼저 닫히면 보내지 않고, 다음 창에 앞 창의 답이 따라가지 않는다', async () => {
  const t = await asked(ONE);
  await press('1. 왼쪽');
  await click(field(1));
  await type('쓰던 말');
  await terms.type(t, '2');
  await wait(() => answers(t).length === 1, '터미널에서 고르심');
  await c.until(`${banner}.includes('그사이 창이 닫혔거나')`);
  await key('Enter', 'meta');
  await sleep(300);
  assert.equal(answers(t).length, 1);
  assert.equal(await c.js(`document.querySelector('${field(1)}').value`), '쓰던 말', '쓰시던 글은 새로 보시기 전까지 그대로 있다');
  await press('새로 보기', '.fresh');
  await wait(() => row(t)?.state === 'idle', '쉼');
  // 새로 보신 뒤에는 답 칸에 계신다. 거기 계신 동안에는 창이 떠도 화면을 바꾸지 않는다
  await show(t, ONE);
  await c.until(`${banner}.includes('그사이 고르는 창이 떴습니다')`);
  await press('새로 보기', '.fresh');
  await c.until(`document.querySelectorAll('.card .picks.tall').length === 1`);
  assert.deepEqual([await on(), await c.js(`document.querySelector('${field(1)}').value`), await c.js(`${GO}.disabled`)], [[], '', true]);
});

test('넣지 못하면 까닭을 말하고 고르신 것은 그대로 둔다', async () => {
  const t = await asked(ONE), real = hub.choose.bind(hub);
  await press('2. 오른쪽');
  hub.choose = async () => { await sleep(400); return { how: 'refused', why: '창에 직접 쓰시던 글이 있어 누르지 않았습니다' }; };
  try {
    await press('고른 것 보내기');
    assert.equal(await c.js(note), '창에 넣는 중입니다…');
    await press('1. 왼쪽');
    await c.until(`${note} === '창에 직접 쓰시던 글이 있어 누르지 않았습니다'`);
    assert.deepEqual([await on(), await c.js(`${GO}.disabled`)], [['2. 오른쪽'], false], '넣는 동안에는 고르신 것이 바뀌지 않는다');
  } finally { hub.choose = real; }
  await press('고른 것 보내기');
  await wait(() => answers(t).length, '받음');
  assert.deepEqual(answers(t), [{ '어느 쪽으로 할까요?': '오른쪽' }]);
});

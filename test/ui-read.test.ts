// 결재함과 보고를 읽으실 때: 모르는 것을 「없다」고 하지 않고, 찾고 키우고 옮겨도 보시던 자리를 잃지 않는다.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { page } from './page.ts';

const p = await page(), { c, hub, wait, row, card, go, key, type, click, folder } = p;
after(p.end);
const toast = `document.getElementById('toast').textContent`, hits = (name: string) => c.js(`[...(CSS.highlights.get('${name}') ?? [])].map((r) => r.toString())`) as Promise<string[]>;
/** 이 글을 보고한 세션 */
const told = async (text: string) => { writeFileSync(join(p.home, 'reply.txt'), text); const t = await p.rested(); return t; };

test('표의 금액이 숫자 가운데서 끊기지 않고, 표가 옆으로 굴러간다', async () => {
  const t = await told(`| 매장 | 1월 | 2월 | 3월 | 4월 | 5월 | 합계 |\n|---|---|---|---|---|---|---|\n${['강남점', '역삼점'].map((n) => `| ${n} | 1,975,308원 | 3,703,701원 | 2,962,962원 | 1,111,111원 | 9,876,543원 | 12,345,678원 |`).join('\n')}`);
  await go(`/s/${t}`);
  await key('KeyJ', 'meta');
  await c.until(`document.querySelectorAll('#drawer td').length === 14`);
  const [lines, wide] = await c.js(`(() => {
    const rows = [...document.querySelectorAll('#drawer td')].map((td) => { const r = new Range(); r.selectNodeContents(td); return new Set([...r.getClientRects()].map((q) => Math.round(q.top))).size; });
    const w = document.querySelector('#drawer .wide'); return [Math.max(...rows), w.scrollWidth > w.clientWidth];
  })()`) as [number, boolean];
  assert.deepEqual([lines, wide], [1, true]);
});

test('⌘F 는 결재함에서는 보고 글에서, 카드를 여신 터미널에서는 초점이 있는 쪽에서 찾는다', async () => {
  const t = await told(`점검한 매장입니다.\n${Array.from({ length: 60 }, (_, i) => `- ${i + 1}호점은 **정상**입니다`).join('\n')}\n\n31호점의 \`31호점 공유기\`를 교체했습니다.`);
  await go();
  await c.js(`document.querySelector('#asks details').open = true`);
  await click(p.entry(t));
  await key('KeyF', 'meta');
  await c.until(`document.activeElement.getAttribute('aria-label') === '화면에서 찾기'`);
  await type('31호점');
  await key('Enter');
  assert.deepEqual([await hits('hit'), await hits('hit-now')], [['31호점', '31호점', '31호점'], ['31호점']]);
  const place = () => c.js(`(() => { const r = [...CSS.highlights.get('hit-now')][0].getBoundingClientRect(), b = document.querySelector('.card').getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom && document.querySelector('.card').scrollTop; })()`) as Promise<number | false>;
  const one = await place();
  assert.ok(one, '찾은 곳이 보인다');
  await key('Enter');
  const two = await place();
  assert.ok(two && two > one, '다음 것으로 내려간다');
  await key('Enter', 'shift');
  assert.equal(await place(), one);
  // 굵은 글씨로 나뉜 글도 잇고, 줄이 바뀌면 잇지 않는다
  for (const [q, n] of [['호점은 정상입니다', 60], ['정상입니다2호점', 0], ['31호점.', 0]] as const) {
    await c.js(`(() => { const i = document.activeElement; i.value = ''; i.focus(); })()`);
    await type(q);
    await key('Enter');
    assert.deepEqual([(await hits('hit')).length, await c.js(`document.activeElement.classList.contains('none')`)], [n, !n], q);
  }
  await key('Escape');
  assert.deepEqual(await c.js(`[!!document.querySelector('.find'), CSS.highlights.size, document.activeElement.className]`), [false, 0, 'card']);
  // 터미널 옆 카드를 읽으시는 중이면 카드에서, 터미널이면 터미널에서 찾는다
  await go(`/s/${t}`);
  await key('KeyJ', 'meta');
  await c.until(`document.activeElement.className === 'card'`);
  await key('KeyF', 'meta');
  await type('31호점');
  await key('Enter');
  assert.equal((await hits('hit')).length, 3);
  await key('Escape');
  await key('KeyJ', 'meta');
  await wait(async () => (await p.focused()) === t, '터미널에 초점');
  await key('KeyF', 'meta');
  await type('가짜');
  await key('Enter');
  assert.deepEqual([await hits('hit'), await c.js(`document.activeElement.classList.contains('none')`)], [[], false]);
  await key('Escape');
  assert.deepEqual(c.errors, []);
});

test('⌘+ 는 보고 계신 쪽의 글자만 키우고, 다시 여셔도 그대로다', async () => {
  const t = hub.view.rows[0].term, size = () => c.js(`[Math.round(document.querySelector('.card').currentCSSZoom * 100), Math.round(document.getElementById('asks').currentCSSZoom * 100), JSON.parse(localStorage.getItem('px') ?? '14')]`);
  const whole = () => c.js(`(() => { const b = document.querySelector('.card').getBoundingClientRect(); return [Math.round(b.bottom) === innerHeight, Math.round(b.right) === innerWidth]; })()`);
  await go();
  assert.deepEqual([await size(), await whole()], [[100, 100, 14], [true, true]]);
  for (let i = 0; i < 3; i++) await key('Equal', 'meta');
  assert.deepEqual([await size(), await whole()], [[130, 130, 14], [true, true]], '키워도 화면 밖으로 넘치지 않는다');
  await go();
  assert.deepEqual(await size(), [130, 130, 14]);
  await click(`.sess[data-term="${t}"]`);
  await wait(async () => (await p.focused()) === t, '터미널에 초점');
  await key('Equal', 'meta');
  await key('KeyI', 'meta');
  assert.deepEqual(await size(), [130, 130, 15]);
  await key('Digit0', 'meta');
  assert.deepEqual(await size(), [100, 100, 15]);
});

test('단축키로 옮기셔도 왼쪽 목록이 따라오고, 잘린 이름은 올려 보시면 다 보인다', async () => {
  const more: string[] = [];
  for (let i = 0; i < 6; i++) more.push(await hub.open({ folder, claude: false }));
  await wait(() => more.every((t) => row(t)?.state === 'shell'), '셸들');
  hub.name(more[5], '픽코 어드민 정산 화면 고치기를 이어서 하는 아주 긴 이름 (개발)');
  await p.size(1440, 420);
  try {
    await go(`/s/${hub.view.rows[0].term}`);
    const seen = () => c.js(`(() => { const r = document.querySelector('#sessions [aria-current="true"]').getBoundingClientRect(), b = document.getElementById('sessions').getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1; })()`);
    for (let i = 0; i < hub.view.tabs.length; i++) { await key('BracketRight', 'meta', 'shift'); assert.equal(await seen(), true, `${i + 1}번 옮긴 뒤`); }
    // 보시는 칸이 그대로면, 소식이 와도 굴려 두신 자리를 지킨다
    await c.js(`document.getElementById('sessions').scrollTop = 9999`);
    const at = await c.js(`document.getElementById('sessions').scrollTop`);
    hub.name(more[0], '바뀐 이름');
    await c.until(`[...document.querySelectorAll('.sess b')].some((x) => x.textContent === '바뀐 이름')`);
    assert.equal(await c.js(`document.getElementById('sessions').scrollTop`), at);
    assert.ok((await c.js(`document.querySelector('.sess[data-term="${more[5]}"]').title`) as string).startsWith('픽코 어드민 정산 화면 고치기를 이어서 하는 아주 긴 이름 (개발)\n'));
  } finally { await p.size(1440, 900); }
  for (const t of more) await hub.close(t, true);
  assert.deepEqual(c.errors, []);
});

test('방금 닫은 세션은 「방금 닫음」이라고 적힌다', async () => {
  const t = await p.rested(), line = `document.querySelector('.palette .choices small')?.textContent`;
  await go();
  await hub.close(t, true);
  await c.until(`!document.querySelector('.sess[data-term="${t}"]')`);
  await c.js(`document.getElementById('closed').click()`);
  await c.until(`!!${line}`);
  assert.match(await c.js(line) as string, /^방금 닫음 · /);
  await key('Escape');
});

test('세션이 모두 끊기면 「답하실 것이 없습니다」라고 하지 않고, 되살리면 물음이 돌아온다', async () => {
  writeFileSync(join(p.home, 'reply.txt'), '1. 크롤러를 운영에 배포할까요?');
  const t = await p.asks(), blank = `document.querySelector('#asks .empty')?.textContent ?? ''`, real = hub.revive.bind(hub), other = hub.view.rows.find((r) => r.term !== t && r.sid)!.term;
  await go();
  await c.until(`document.querySelectorAll('#asks .entry').length > 0`);
  process.kill(await p.hostPid(), 'SIGKILL');
  await wait(() => hub.view.rows.every((r) => r.state === 'lost'), '모두 끊김');
  const n = hub.view.rows.filter((r) => r.sid).length;
  await c.until(`${blank}.startsWith('끊긴 세션 ${n}개에 물음이 있었는지 모릅니다.')`);
  assert.equal(hub.count, -1, 'Dock 숫자도 모른다고 한다');
  hub.revive = (term) => (term === other ? Promise.reject(new Error('시험에서 막음')) : real(term));
  try {
    await p.press('모두 되살리기', '#asks');
    await c.until(`${blank}.includes('되살리는 중입니다')`);
    await wait(() => card(t)?.items.length === 1, '물음이 돌아옴', 20_000);
    await c.until(`${toast}.includes('개는 되살리지 못했습니다')`, 20_000);
    assert.match(await c.js(toast) as string, new RegExp(`^${n - 1}개를 되살렸습니다\\. 1개는 되살리지 못했습니다\\. 「.+」 시험에서 막음$`));
  } finally { hub.revive = real; }
});

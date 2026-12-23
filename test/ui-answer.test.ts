// 답 칸: 쓰시던 글을 잃지 않고, 두 번 나가지 않고, 다른 세션으로 가지 않는다.
import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { answer, page, sleep, TEXT } from './page.ts';

const p = await page(), { c, hub, wait, row, card, go, key, type, got, asks, write } = p;
after(p.end);
const note = `document.querySelector('.card .out .bar [role=status]')?.textContent`, banner = `(document.querySelector('.card .fresh')?.checkVisibility() ? document.querySelector('.card .fresh').textContent : '')`;
const send = () => key('Enter', 'meta');
const keys = () => c.js(`[...document.querySelectorAll('#asks .entry')].map((x) => x.dataset.key)`) as Promise<string[]>;
/** 서버의 보내기를 잠깐 바꿔 끼운다 */
async function slow(f: (real: typeof hub.answer, o: Parameters<typeof hub.answer>[0]) => ReturnType<typeof hub.answer>, body: () => Promise<void>): Promise<void> {
  const real = hub.answer.bind(hub);
  hub.answer = (o) => f(real, o);
  try { await body(); } finally { hub.answer = real; }
}

test('화면이 다시 읽혀도, 앱을 껐다 켜도 쓰시던 카드와 글로 돌아온다', async () => {
  const a = await asks(), b = await asks();
  await go();
  const other = (await p.picked()) === a ? b : a;
  await write(other, '둘째 카드에 쓰던 글');
  await go();
  await c.until(`${answer} === '둘째 카드에 쓰던 글'`);
  assert.equal(await p.picked(), other);
  // 새 창은 앱을 껐다 켠 것과 같다. 창마다 따로인 저장소는 비어 있다
  const w = await c.another(p.at());
  await wait(async () => (await w.js(answer)) === '둘째 카드에 쓰던 글', '새 창에도 있음');
  w.close();
  // 지운 글은 되살아나지 않는다
  await p.wipe();
  await go();
  await c.until(`${answer} === ''`);
});

test('쓰시는 중에 계정이 바뀌어 대화 번호가 달라져도 글이 남는다', async () => {
  const a = await asks(), old = row(a)!.sid, sid = crypto.randomUUID(), dir = join(p.home, '.claude/projects/x');
  await go();
  await write(a, '오래 공들여 쓰던 답');
  copyFileSync(join(dir, `${old}.jsonl`), join(dir, `${sid}.jsonl`));
  await p.terms.type(a, '/quit\r');
  await wait(() => row(a)?.state !== 'idle', '꺼짐');
  await p.terms.type(a, `${process.execPath} ${import.meta.dirname}/fake-claude.mjs ${p.home} --resume ${sid}\r`);
  await wait(() => row(a)?.sid === sid && card(a)?.items.length === 2, '새 번호로 이어짐');
  await sleep(300);
  assert.deepEqual([await p.picked(), await c.js(answer), await c.js('document.activeElement.tagName')], [a, '오래 공들여 쓰던 답', 'TEXTAREA']);
});

test('쓰시는 중에 그 세션이 닫혀도 다른 카드로 바뀌지 않고 그렇다고 알린다', async () => {
  const x = await asks();
  await go();
  await write(x, '닫힌 세션에 쓰던 글');
  await hub.close(x, true);
  await c.until(`${banner}.includes('목록에서 빠졌습니다')`);
  assert.equal(await c.js(answer), '닫힌 세션에 쓰던 글');
  await p.wipe();
});

test('카드는 하나라, 터미널 옆에서 고치거나 보낸 글이 결재함에 옛것으로 남지 않는다', async () => {
  const x = await asks(), beside = async () => { await p.click(`.sess[data-term="${x}"]`); await key('KeyJ', 'meta'); await c.until(`!document.getElementById('drawer').hidden && !!${TEXT}`); };
  await go();
  await write(x, '배포하세요');
  await beside();
  await c.js(`${TEXT}.focus(); ${TEXT}.setSelectionRange(99, 99)`);
  await type(' 말고 멈추세요');
  await key('KeyI', 'meta');
  await c.until(`document.querySelector('#ask-card .out textarea')?.value === '배포하세요 말고 멈추세요'`);
  await write(x);
  await send();
  await wait(() => got(x).length === 2, '도착');
  assert.equal(got(x)[1], '배포하세요 말고 멈추세요');
  // 일하는 세션에 옆 카드로 보낸 글은 결재함으로 돌아와 다시 눌러도 또 나가지 않는다
  await wait(() => row(x)?.state === 'idle', '쉼');
  await p.say(x, '오래 걸리는 일');
  await wait(() => row(x)?.state === 'working' && card(x)?.lane === '도는 중', '일하는 중');
  await go();
  await write(x, '한 번만 보낼 말');
  await beside();
  await p.press('보내기', '#drawer');
  await wait(() => got(x).includes('한 번만 보낼 말'), '도착');
  await c.until(`document.getElementById('drawer').hidden`);
  await key('KeyI', 'meta');
  await write(x);
  assert.deepEqual(await c.js(`[${answer}, document.querySelector('.card .go').disabled]`), ['', true]);
  await send();
  await sleep(700);
  assert.equal(got(x).filter((t) => t === '한 번만 보낼 말').length, 1);
});

test('보내는 동안에는 칸을 잠그고 그렇다고 보인다. 접수되지 않으면 글이 그대로 남는다', async () => {
  const x = await asks();
  await go();
  await write(x, '이번 주에 배포하세요');
  await slow(async () => { await sleep(600); return { how: 'refused', why: '창이 떠 있어 보내지 않았습니다' }; }, async () => {
    await send();
    await c.until(`${note} === '보내는 중입니다…'`);
    await type(' 이어 쓴 글');
    assert.equal(await c.js(answer), '이번 주에 배포하세요', '나가는 글과 보이는 글이 달라지지 않는다');
    await c.until(`${note} === '창이 떠 있어 보내지 않았습니다'`);
  });
  await type(' 이어 쓴 글');
  assert.equal(await c.js(answer), '이번 주에 배포하세요 이어 쓴 글');
  await p.wipe();
});

test('⌘⏎ 를 누른 채 두시거나 한 번 더 누르셔도 다음 카드에 쓰다 두신 글은 나가지 않는다', async () => {
  const two = [await asks(), await asks()];
  await go();
  const [first, next] = (await keys()).filter((k) => two.includes(k));
  await write(next, '아직 쓰는 중');
  await write(first, '첫 답');
  // 맥은 누르고 계시면 keydown 이 되풀이해 온다
  const ev = { code: 'Enter', key: 'Enter', modifiers: 4, windowsVirtualKeyCode: 13 };
  for (let i = 0; i < 30; i++) { await c.cmd('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...ev, autoRepeat: i > 0 }); await sleep(33); }
  await c.cmd('Input.dispatchKeyEvent', { type: 'keyUp', ...ev });
  await wait(() => got(first).at(-1) === '첫 답', '첫 답이 감');
  await c.until(`${answer} === '아직 쓰는 중'`);
  await send();
  await c.until(`${banner}.includes('한 번 더 눌러 주세요')`);
  assert.deepEqual(got(next).length, 1);
  await send();
  await wait(() => got(next).at(-1) === '아직 쓰는 중', '한 번 더 누르시면 감');
});

test('스스로 넘어온 카드에서 자판으로 고르셔도 ⌘⏎ 한 번에 나간다', async () => {
  const two = [await asks(), await asks()];
  await go();
  const [first, next] = (await keys()).filter((k) => two.includes(k));
  await write(first, '첫 답');
  await send();
  await wait(() => got(first).at(-1) === '첫 답', '첫 답이 감');
  await wait(async () => (await p.picked()) === next, '다음 카드로 넘어옴');
  await sleep(1100); // 넘어오자마자 고르신 것은 앞 카드를 보고 누르신 것일 수 있어 한 번 더 여쭌다
  await c.js(`document.querySelector('.card .picks button').focus()`);
  const space = { code: 'Space', key: ' ', windowsVirtualKeyCode: 32 };
  await c.cmd('Input.dispatchKeyEvent', { type: 'keyDown', ...space, text: ' ' });
  await c.cmd('Input.dispatchKeyEvent', { type: 'keyUp', ...space });
  await c.until(`${answer}.includes('→ 진행')`);
  await send();
  await wait(() => got(next).at(-1)!.includes('→ 진행'), '한 번에 감', 4000);
});

test('고친 줄 위에서 다른 단추를 누르셔도 서로 어긋나는 답 두 줄이 되지 않는다', async () => {
  const x = await asks(), pick = (n: number) => c.js(`document.querySelectorAll('.card .picks')[${n}].querySelector('button').click()`);
  await go();
  await write(x);
  await pick(0);
  await c.js(`(() => { const t = ${TEXT}, at = t.value.indexOf('→ 진행') + 4; t.focus(); t.setSelectionRange(at, at); })()`);
  await type(', 단 밤 11시 이후에만');
  await pick(1);
  const lines = (await c.js(answer) as string).split('\n');
  assert.deepEqual([lines.filter((l) => l.includes('배포할까요?')), lines.filter((l) => l.includes('알림을 켤까요?'))], [['1. 「크롤러를 운영에 배포할까요?」 → 진행, 단 밤 11시 이후에만'], ['2. 「알림을 켤까요?」 → 진행']]);
  // 물음이 바뀐 뒤 「새로 보기」를 누르시면, 새 물음에 옛 답이 붙어 나가지 않는다
  const old = card(x)!.key;
  await p.say(x, '다시 물어봐');
  await wait(() => card(x)!.key !== old && card(x)!.items.length === 2 && row(x)?.state === 'idle', '새 물음');
  await c.until(`${banner}.includes('새 보고가 와서')`);
  await send();
  await sleep(300);
  assert.equal(got(x).length, 2, '새로 보시기 전에는 나가지 않는다');
  await p.press('새로 보기');
  await c.until(`${banner}.includes('사라진 물음에 쓰신 답은 뺐습니다')`);
  assert.ok(!(await c.js(answer) as string).includes('→ 진행'));
  await p.wipe();
});

test('보내는 사이 다른 카드를 고르시면 거기에 머문다', async () => {
  const three = [await asks(), await asks(), await asks()];
  await go();
  const [from, , to] = (await keys()).filter((k) => three.includes(k));
  await write(from, '답입니다');
  await slow(async (real, o) => { const r = await real(o); await sleep(700); return r; }, async () => {
    await send();
    await c.until(`${note} === '보내는 중입니다…'`);
    await p.click(p.entry(to));
    await wait(() => got(from).at(-1) === '답입니다', '도착');
    await sleep(1000);
  });
  assert.equal(await p.picked(), to);
});

test('한글을 조합하시는 중에 ⌘⏎ 를 누르셔도 다 맺은 글이 나간다', async () => {
  const x = await asks();
  await go();
  await write(x, '보내 주세');
  await c.cmd('Input.imeSetComposition', { text: '요', selectionStart: 1, selectionEnd: 1 });
  // 맥은 조합 중에 누른 Enter 를 229 로 한 번, 맺은 뒤 진짜 키로 또 한 번 준다
  await c.cmd('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: 'Enter', key: 'Process', windowsVirtualKeyCode: 229, modifiers: 4 });
  await type('요');
  await send();
  await wait(() => got(x).length === 2, '도착');
  await sleep(300);
  assert.deepEqual(got(x).slice(1), ['보내 주세요']);
});

test('서버와 끊겼다 이어져도 같은 답을 두 번 보내지 않고, 결과를 이어받는다', async () => {
  const x = await p.rested(), asked: string[] = [];
  await go();
  await write(x, '오래 배포');
  await slow(async (real, o) => { asked.push(o.n!); const r = await real(o); await sleep(500); return r; }, async () => {
    await send();
    await wait(() => got(x).length === 2, '도착');
    p.web.server.closeAllConnections();
    await wait(() => asked.length === 2, '같은 번호로 다시 물음');
    await c.until(`${answer} === ''`);
  });
  assert.deepEqual([asked[0] === asked[1], got(x).filter((t) => t === '오래 배포').length], [true, 1]);
});

test('서버가 답을 못 준 채 죽었다 살아나도, 갔는지 물어 두 번 보내지 않는다', async () => {
  const { app } = await import('../src/server.ts'), x = await p.rested(), port = Number(new URL(p.at()).port);
  await go();
  await write(x, '오래 운영에 배포해 주세요');
  await slow(async (real, o) => { await real(o); return new Promise(() => {}); }, async () => {
    await send();
    await wait(() => got(x).length === 2, '세션에는 닿음');
    p.web.close();
    p.web.server.closeAllConnections();
  });
  await sleep(400);
  assert.equal(await c.js(note), '보내는 중입니다…');
  const web = app(port, hub, p.token);
  await new Promise<void>((ok) => web.server.listen(port, '127.0.0.1', ok));
  await c.until(`document.getElementById('alert').hidden && ${answer} === ''`);
  assert.equal(got(x).filter((t) => t.includes('배포해')).length, 1);
  web.close();
  // 서버가 하나 떠 있어야 아래 정리가 된다
  assert.deepEqual(c.errors.filter((e) => !/Failed to load resource|WebSocket/.test(e)), []);
});

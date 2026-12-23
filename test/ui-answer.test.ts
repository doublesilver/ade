// 답 칸: 쓰시던 글을 잃지 않고, 두 번 나가지 않고, 다른 세션으로 가지 않는다.
import assert from 'node:assert/strict';
import { appendFileSync, copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { HOLD, LEAD } from '../src/words.ts';
import { answer, page, sleep, TEXT } from './page.ts';
import { simple } from './rig.ts';

let judge = simple();
const p = await page({ ask: (text) => judge(text) }), { c, hub, wait, row, card, go, key, type, got, asks, write } = p;
after(p.end);
const note = `document.querySelector('.card .out .bar [role=status]')?.textContent`, banner = `(document.querySelector('.card .fresh')?.checkVisibility() ? document.querySelector('.card .fresh').textContent : '')`;
const send = () => key('Enter', 'meta');
const keys = () => c.js(`[...document.querySelectorAll('#asks .entry')].map((x) => x.dataset.key)`) as Promise<string[]>;
/** 알림에 깨어나 은석님 말씀 없이 보고를 하나 더 한 세션 */
const report = (term: string, text: string) => appendFileSync(join(p.home, '.claude/projects/x', `${row(term)!.sid}.jsonl`), `${JSON.stringify({ timestamp: new Date().toISOString(), type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text }] } })}\n`);
/** 세션이 다음부터 할 대답. '' 이면 하던 대로 */
const reply = (text: string) => { if (text) writeFileSync(join(p.home, 'reply.txt'), text); else rmSync(join(p.home, 'reply.txt'), { force: true }); };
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
  const w = await c.another(p.web.url());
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

test('쓰시는 사이 보고가 하나 더 와도 물음이 그대로면 막지 않는다', async () => {
  const x = await asks(), ids = () => card(x)!.items.map((i) => i.id).join(), was = ids();
  await go();
  await write(x, '둘 다 진행해 주세요');
  try {
    judge = async (text) => { await sleep(1200); return simple(true)(text); };
    report(x, '워커가 끝나 결과를 정리했습니다.');
    await wait(() => card(x)?.by === 'pending', '판정 중');
    await sleep(200);
    assert.equal(await c.js(banner), '', '판정하는 동안 물음이 잠깐 비어도 바뀌었다고 하지 않는다');
    await send();
    await c.until(`${note}.includes('새 보고를 읽는 중')`);
    await wait(() => card(x)?.by === 'model' && card(x)!.items.length === 2, '판정 끝');
    // 물음이 바뀌었다가 돌아오면 띠도 거둔다
    judge = simple();
    report(x, '하나 더 정리했습니다.');
    await c.until(`${banner}.includes('물음이 바뀌었습니다')`);
    judge = simple(true);
    report(x, '마지막으로 정리했습니다.');
    await wait(() => card(x)?.by === 'model' && card(x)!.items.length === 2, '물음이 돌아옴');
    await c.until(`${banner} === ''`);
    assert.equal(ids(), was);
    await send();
    await wait(() => got(x).length === 2, '도착');
    assert.equal(got(x)[1], '둘 다 진행해 주세요');
  } finally { judge = simple(); }
});

test('쓰시는 사이 보고가 더 오고, 찾아가기나 찾기를 여셨다 닫으셔도 쓰시던 칸에 이어 쓰신다', async () => {
  const x = await asks();
  let n = 0;
  const more = async () => { const want = `정리 ${++n}`; report(x, `하나 더 정리했습니다(${n}).`); await wait(() => card(x)?.done === want, want); await sleep(150); };
  try {
    judge = async (text) => ({ ...await simple(true)(text), done: `정리 ${n}` });
    for (const [where, open] of [['/', () => write(x)], [`/s/${x}`, async () => { await key('KeyJ', 'meta'); await p.click('.card .out textarea'); }]] as const) {
      await go(where);
      await open();
      await p.wipe();
      await p.click('.card .out textarea');
      let want = '배포는';
      await type(want);
      await more();
      for (const [code, shown] of [['KeyK', `!!document.querySelector('dialog[open] .choices button')`], ['KeyF', `!!document.querySelector('.find input')`]] as const) {
        await key(code, 'meta');
        await c.until(shown);
        await more();
        await key('Escape');
        await c.until(`!document.querySelector('dialog, .find')`);
        await sleep(100);
        await type(` ${code}`);
        want += ` ${code}`;
        assert.equal(await c.js(answer), want, `${where} ${code}`);
      }
      assert.equal(await c.js(banner), '');
    }
    await p.wipe();
  } finally { judge = simple(); }
});

test('쓰시던 카드의 세션이 다른 말씀으로 일하기 시작하면, 왜 보내지 않았는지와 보내실 길을 알린다', async () => {
  const x = await asks(), want = '나 방식으로 해 주세요';
  await go();
  await write(x, want);
  await p.say(x, '오래 걸리는 일');
  await wait(() => card(x)?.lane === '도는 중' && !card(x)!.items.length, '일하는 중');
  await sleep(200);
  assert.equal(await c.js(banner), '');
  await send();
  await c.until(`${banner}.includes('다른 말씀으로 세션이 일하는 중')`);
  assert.ok(!got(x).includes(want));
  await p.press('새로 보기');
  await c.until(`${banner} === ''`);
  assert.equal(await c.js(answer), want);
  await send();
  await wait(() => got(x).at(-1) === want, '줄을 섬');
  await p.terms.type(x, '\x1b');
});

test('쓰시는 사이 Claude 가 꺼졌다 되살아나도 쓰시던 답이 남는다', async () => {
  const want = '1. 「크롤러를 운영에 배포할까요?」 → 진행, 단 밤 11시 이후에만';
  for (const look of [true, false]) {
    const x = await asks();
    await go();
    await write(x, want);
    process.kill(card(x)!.pid, 'SIGKILL');
    await wait(() => row(x)?.state === 'cut' && card(x)?.pid === 0, '꺼짐', 12_000);
    await c.until(`${banner}.includes('되살리시면 하던 대화가 이어집니다. 쓰시던 글은 그대로입니다.')`);
    await send();
    await c.until(`${banner}.startsWith('보내지 않았습니다.')`);
    // 꺼진 카드를 열어 보시면 되살리는 동안 다음 카드로 넘어가고, 그대로 두시면 그 자리에 있다
    if (look) { await p.press('새로 보기'); await p.press('이어서 되살리기'); } else await hub.revive(x);
    await wait(() => card(x)?.items.length === 2 && row(x)?.state === 'idle', '되살아남', 12_000);
    if (look) { await c.until(`document.querySelector('${p.entry(x)}')?.textContent.includes('쓰던 글 있음')`); await p.click(p.entry(x)); }
    await c.until(`${banner} === '' && (${answer} ?? '').startsWith(${JSON.stringify(want)})`);
    await p.wipe();
  }
  // 일하다 꺼졌으면 되살린 뒤에도 몇 초는 물음을 모른다. 그동안에도 꺼져 있다고 하지 않는다
  const y = await asks();
  await go();
  await p.say(y, '오래 걸리는 일');
  await wait(() => row(y)?.state === 'working', '일하는 중');
  await write(y, '끝나면 알려 주세요');
  process.kill(card(y)!.pid, 'SIGKILL');
  await c.until(`${banner}.includes('쓰시던 글은 그대로입니다.')`);
  await hub.revive(y);
  await wait(() => card(y)?.pid, '되살아남', 12_000);
  await c.until(`${banner} === ''`);
  assert.deepEqual([card(y)!.by, await c.js(answer)], ['pending', '끝나면 알려 주세요']);
  await p.wipe();
});

test('새 보고를 읽는 사이에 카드를 새로 열어 보내셔도, 옛 물음의 허락이 나가지 않는다', async () => {
  const x = await asks(), y = await asks();
  await go();
  await write(x, '둘 다 진행해 주세요');
  await p.click(p.entry(y));
  try {
    judge = async (text) => { await sleep(2500); return simple()(text); };
    report(x, '조건이 바뀌어 다시 여쭙니다.\n1. 크롤러를 모든 매장에 한꺼번에 배포할까요?');
    await wait(() => card(x)?.by === 'pending', '판정 중');
    await write(x);
    await c.until(`${answer} === '둘 다 진행해 주세요'`);
    await send();
    await c.until(`${note}.includes('새 보고를 읽는 중')`);
    assert.equal(got(x).length, 1);
    await wait(() => card(x)?.by === 'model', '판정 끝');
  } finally { judge = simple(); await p.wipe(); }
});

test('되물으신 뒤에 남은 물음은, 그것을 한 보고까지 보인다', async () => {
  const x = await p.rested(), text = `document.querySelector('.card').textContent`;
  try {
    judge = async (t) => { const v = await simple()(t); return { ...v, items: v.items.map((i) => ({ ...i, options: ['가 방식', '세션이 하지 않은 말'] })) }; };
    reply('가 방식은 매장마다, 나 방식은 본사가 한 번에 정산합니다.\n\n어느 방식으로 할까요?');
    await p.say(x, '정산 방식을 정리해 줘');
    await wait(() => card(x)?.items.length === 1, '물음');
    await go();
    await write(x);
    assert.match(await c.js(text), /단추로 만들지 않았습니다\. 아래 보고를 보고 골라 주세요/);
    reply('비용은 같습니다.');
    await type('비용 차이는?');
    await send();
    await wait(() => card(x)?.items[0]?.left && row(x)?.state === 'idle', '남음');
    await write(x);
    await c.until(`${text}.includes('비용은 같습니다.')`);
    assert.match(await c.js(text), /아래 「남은 물음을 한 보고」를 보고 골라 주세요.*보고 원문비용은 같습니다\..*남은 물음을 한 보고 · .*나 방식은 본사가 한 번에 정산합니다/);
  } finally { judge = simple(); reply(''); }
});

test('요약이 실패했거나 창이 잠깐 뜬 사이에 열어 보셔도, 쓰다 두신 답이 지워지지 않는다', async () => {
  const saved = (t: string) => c.js(`JSON.parse(localStorage.getItem('draft:${t}') ?? 'null')?.text ?? ''`), want = '1. 「크롤러를 운영에 배포할까요?」 → 진행, 단 밤 11시 이후에만';
  const start = async () => {
    const [x, y] = [await asks(), await asks()];
    await go();
    await write(x);
    await c.js(`document.querySelector('.card .picks button').click()`);
    await c.js(`(() => { const t = ${TEXT}, at = t.value.indexOf('→ 진행') + 4; t.focus(); t.setSelectionRange(at, at); })()`);
    await type(', 단 밤 11시 이후에만');
    await p.click(p.entry(y));
    return x;
  };
  const state = (x: string, status: string, waitingFor?: string) => { const f = join(p.home, '.claude/sessions', `${card(x)!.pid}.json`); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), status, waitingFor, statusUpdatedAt: Date.now() })); };
  const a = await start();
  try {
    judge = async () => { throw new Error('판정 못 함'); };
    report(a, '워커 하나가 끝났습니다.');
    await wait(() => card(a)?.by === 'failed', '판정 실패');
    await p.click(p.entry(a));
    await c.until(`document.querySelector('.card .warn')?.textContent.includes('요약하지 못했습니다')`);
    assert.ok((await saved(a) as string).startsWith(want));
    assert.equal(await c.js(banner), '');
    // 요약이 되면 물음이 그 자리에 돌아온다
    judge = simple(true);
    report(a, '워커 둘이 끝났습니다.');
    await c.until(`document.querySelectorAll('.card .picks').length === 2 && ${answer}.startsWith(${JSON.stringify(want)})`);
    assert.equal(await c.js(banner), '');
  } finally { judge = simple(); }
  for (const waiting of ['permission prompt', 'input needed']) {
    const b = await start();
    state(b, 'waiting', waiting);
    await wait(() => row(b)?.state === 'window', `창: ${waiting}`);
    // 무엇을 고르라는지 모르는 창은 처음 20초 동안 접힌 「도는 중」에 있다
    await c.js(`document.querySelectorAll('#asks details').forEach((x) => { x.open = true; })`);
    await p.click(p.entry(b));
    await c.until(`document.querySelector('.card')?.textContent.includes('터미널에서 직접 골라')`);
    if (waiting === 'permission prompt') assert.equal(await c.js(`document.querySelector('${p.entry(b)} strong').textContent`), '허락을 묻는 창이 떠 있습니다', '옛 보고가 아니라 지금 뜬 창이 앞에 보인다');
    state(b, 'idle');
    await wait(() => card(b)?.items.length === 2, '물음이 돌아옴');
    await c.until(`${answer}?.startsWith(${JSON.stringify(want)})`);
    assert.equal(await c.js(banner), '');
  }
});

test('쓰신 말씀은 그대로 나가고, 되물으신 물음은 설명을 들으신 뒤에도 남는다', async () => {
  const x = await asks(), facts = `document.querySelector('.card')?.textContent ?? ''`;
  await go();
  await write(x, '크롤러가 무엇인가요?');
  try {
    reply('매장 정보를 모으는 프로그램입니다. 아직 배포하지 않았습니다.');
    await send();
    await wait(() => got(x).length === 2, '도착');
    assert.equal(got(x)[1], '크롤러가 무엇인가요?');
    await wait(() => row(x)?.state === 'idle' && card(x)?.report.includes('매장 정보') && card(x)!.by === 'model', '설명을 마침');
    assert.deepEqual([card(x)!.lane, card(x)!.items.map((i) => i.said)], ['답할 것', ['크롤러를 운영에 배포할까요?', '알림을 켤까요?']]);
    await p.click(p.entry(x));
    await c.until(`(${facts}).includes('아직 정하지 않으신 것으로 보입니다') && document.querySelectorAll('.card .picks').length === 2`);
    // 이제 정하시면 일이 끝난 뒤에 다시 묻지 않고, 무엇을 정하신 것으로 보았는지 적는다
    reply('둘 다 마쳤습니다.');
    await write(x, '그거 왜 그래? 일단 해봐');
    await send();
    await wait(() => card(x)?.report === '둘 다 마쳤습니다.' && card(x)!.by === 'model' && row(x)?.state === 'idle', '일을 마침');
    assert.equal(got(x)[2], '그거 왜 그래? 일단 해봐');
    assert.deepEqual([card(x)!.lane, card(x)!.items.length, row(x)!.asks], ['끝남', 0, 0]);
    await c.js(`document.querySelector('#asks details').open = true`);
    await p.click(p.entry(x));
    await c.until(`(${facts}).includes('하신 말씀으로 정해진 것으로 본 물음: 「크롤러를 운영에 배포할까요?」 「알림을 켤까요?」')`);
  } finally { reply(''); }
});

test('카드의 번호는 세션이 보고에 붙인 번호다', async () => {
  reply('1. 로그 정리는 끝났습니다\n2. 새 수집기를 운영에 배포할까요?\n3. 오래된 기록을 모두 지울까요?');
  const x = await asks().finally(() => reply('')), heads = `[...document.querySelectorAll('.card .q')].map((q) => q.lastChild.previousSibling.textContent + q.lastChild.textContent)`;
  await go();
  await write(x);
  assert.deepEqual(await c.js(heads), ['2. 새 수집기를 운영에 배포할까요?', '3. 오래된 기록을 모두 지울까요?']);
  await p.press('진행');
  assert.equal(await c.js(answer), `2. 「새 수집기를 운영에 배포할까요?」 → 진행\n\n${HOLD}\n3. 「오래된 기록을 모두 지울까요?」`);
  await p.wipe();
});

test('답 칸에 그림을 붙이면 저장한 자리가 적히고, 저장하지 못하면 그렇다고 알린다', async () => {
  const x = await asks(), free = `document.querySelector('.card .picks input')`, paste = (type: string, text = '', at = TEXT) => c.js(`(() => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'a', { type: '${type}' })); ${text ? `d.setData('text/plain', ${JSON.stringify(text)});` : ''}
    const e = new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }); ${at}.dispatchEvent(e); return e.defaultPrevented; })()`);
  await go();
  await write(x, '이 그림처럼 해 주세요: ');
  await c.js(`${TEXT}.setSelectionRange(99, 99)`);
  assert.equal(await paste('image/png'), true);
  await c.until(`/해 주세요: \\S+\\.png $/.test(${answer})`);
  const path = /(\/\S+\.png)/.exec(await c.js(answer) as string)![1];
  assert.ok(existsSync(path), path);
  await go();
  await c.until(`${answer}?.includes('.png')`);
  // 엑셀처럼 글과 그림이 함께 오면 글을 붙이게 둔다
  await write(x);
  assert.equal(await paste('image/png', '가\t나'), false);
  await paste('image/bmp');
  await c.until(`document.getElementById('toast').textContent.includes('그림을 저장하지 못해')`);
  // 물음마다 있는 「직접 쓰기」 칸도 같다
  await p.wipe();
  await c.js(`${free}.focus()`);
  await type('이 그림처럼 ');
  assert.equal(await paste('image/png', '', free), true);
  await c.until(`/^1\\. 「크롤러를 운영에 배포할까요\\?」 → 이 그림처럼 \\/\\S+\\.png/.test(${answer})`);
  await p.wipe();
});

test('메신저에서 옮긴 글의 줄 나눔 글자도 보이는 그대로 나간다', async () => {
  const x = await asks();
  await go();
  await write(x, '시험부터 돌려 주세요\u2028배포는 하지 마세요');
  assert.deepEqual([await c.js(answer), await c.js(`document.querySelector('.card .lead').hidden`)], ['시험부터 돌려 주세요\n배포는 하지 마세요', false]);
  await c.js(`${TEXT}.setSelectionRange(2, 2)`);
  await type(' 1\u20282 ');
  await type('!');
  assert.equal(await c.js(answer), '시험 1\n2 !부터 돌려 주세요\n배포는 하지 마세요', '치시던 자리가 그대로다');
  await p.wipe();
  await c.js(`document.querySelector('.card .picks input').focus()`);
  await type('네\u2028그러세요');
  assert.match(await c.js(answer) as string, /→ 네 그러세요\n/);
  await p.wipe();
});

test('남은 물음에 답을 쓰다 두시고, 그 세션이 일하는 동안 열어 보셔도 글이 남는다', async () => {
  const [x, y] = [await asks(), await asks()], want = '「알림을 켤까요?」 → 진행, 단 밤 11시 이후에만';
  await go();
  await write(x);
  await p.press('진행');
  reply('배포를 마쳤습니다.');
  await send();
  await wait(() => row(x)?.state === 'idle' && card(x)?.by === 'model' && card(x)!.items[0]?.left, '하나가 남음').finally(() => reply(''));
  await write(x);
  await c.js(`document.querySelector('.card .picks input').focus()`);
  await type('진행, 단 밤 11시 이후에만');
  assert.equal(await c.js(answer), want);
  await p.click(p.entry(y));
  await p.say(x, '오래 걸리는 일');
  await wait(() => card(x)?.lane === '도는 중' && !card(x)!.items.length, '일하는 중');
  await write(x);
  assert.deepEqual([await c.js(answer), await c.js(banner)], [want, '']);
  await p.click(p.entry(y));
  assert.equal(await c.js(`JSON.parse(localStorage.getItem('draft:${x}')).text`), want);
  await p.terms.type(x, '\x1b');
});

test('답 칸에서 Esc 로 나와 화살표로 다른 카드에 간다. 글을 맺는 중의 Esc 는 입력기 것이다', async () => {
  const two = [await asks(), await asks()];
  await go();
  const [first, next] = (await keys()).filter((k) => two.includes(k)), at = () => c.js(`document.activeElement.className + document.activeElement.tagName`);
  await write(first, '쓰다 만 글');
  await c.cmd('Input.imeSetComposition', { text: '이', selectionStart: 1, selectionEnd: 1 });
  await c.cmd('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 229 });
  assert.equal(await at(), 'TEXTAREA');
  await type('이');
  await key('Escape');
  assert.equal(await at(), 'cardARTICLE');
  await key('ArrowDown');
  await wait(async () => (await p.picked()) === next, '다음 카드');
  await write(first);
  assert.equal(await c.js(answer), '쓰다 만 글이');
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

// 결재함과 보고를 읽으실 때: 모르는 것을 「없다」고 하지 않고, 찾고 키우고 옮겨도 보시던 자리를 잃지 않는다.
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { answer, page, sleep, TEXT } from './page.ts';

const p = await page(), { c, hub, wait, row, card, go, key, type, click, folder } = p, { shell } = await import('../src/launch.ts');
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
  // 옆으로 가려진 칸의 글도 찾으면 보인다
  await key('KeyF', 'meta');
  for (const q of ['12,345,678', '강남점']) {
    await c.js(`(() => { const i = document.querySelector('.find input'); i.value = ''; i.focus(); })()`);
    await type(q);
    await key('Enter');
    assert.equal(await c.js(`(() => { const r = [...CSS.highlights.get('hit-now')][0].getBoundingClientRect(), b = document.querySelector('#drawer .wide').getBoundingClientRect(); return r.left >= b.left && r.right <= b.right; })()`), true, q);
  }
  await key('Escape');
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

test('찾다가 카드와 터미널을 오가셔도 보고 계신 쪽에서 찾는다. 없으면 없다고 적힌다', async () => {
  const t = await told('31호점 공유기를 교체했습니다.\n\n- 5호점은 그대로입니다\n- 15호점은 어제 것입니다'), u = await told('5호점은 문을 닫았습니다.\n\n5호점은 다음 주에 엽니다.');
  const mark = `document.querySelector('.find span')`, seen = `[...document.querySelectorAll('.find')].length`, open = () => c.until(`document.activeElement.className === 'card'`);
  await go(`/s/${t}`);
  await wait(async () => (await p.focused()) === t, '터미널에 초점');
  await key('KeyF', 'meta');
  await type('31호점');
  await key('KeyJ', 'meta');
  await open();
  assert.equal(await c.js(seen), 0, '카드를 여시면 터미널의 찾기는 닫힌다');
  await key('KeyF', 'meta');
  await type('31호점');
  await key('Enter');
  assert.deepEqual([await hits('hit'), await c.js(`${mark}.hidden`)], [['31호점'], true]);
  // 찾기 칸에 계셔도 카드를 보시는 중이다
  await key('Equal', 'meta');
  assert.deepEqual(await c.js(`[localStorage.scale, localStorage.px]`), ['1.1', null]);
  await key('Digit0', 'meta');
  await click('.xterm-screen');
  await key('KeyF', 'meta');
  await type('가짜');
  await key('Enter');
  assert.deepEqual([await c.js(seen), await c.js(`${mark}.hidden`), await hits('hit')], [1, true, []], '터미널을 누르셨으면 터미널에서 찾는다');
  await type('없는글');
  await key('Enter');
  assert.deepEqual(await c.js(`[${mark}.checkVisibility() && ${mark}.textContent, getComputedStyle(document.activeElement).outlineColor === getComputedStyle(${mark}).color]`), ['없습니다', true]);
  await type('자');
  assert.equal(await c.js(`${mark}.hidden`), true, '고쳐 쓰시면 지운다');
  // 카드에서 찾던 채로 카드를 닫으셔도 이어 치신 글이 터미널로 간다
  await key('KeyJ', 'meta');
  await key('KeyJ', 'meta');
  await open();
  await key('KeyF', 'meta');
  await key('KeyJ', 'meta');
  assert.deepEqual([await c.js(seen), await p.focused()], [0, t]);
  // 다른 카드로 옮기거나 새 보고가 오면 처음부터 찾는다
  await go();
  await c.js(`document.querySelector('#asks details').open = true`);
  await click(p.entry(t));
  await key('KeyF', 'meta');
  await type('5호점은');
  await key('Enter');
  assert.equal((await hits('hit')).length, 2);
  await click(p.entry(u));
  assert.equal(await c.js(seen), 0);
  await key('KeyF', 'meta');
  await type('5호점은');
  await key('Enter');
  const at = `(() => { const r = [...CSS.highlights.get('hit-now')][0]; return r?.collapsed ? '' : r?.startContainer.textContent; })()`;
  assert.equal(await c.js(at), '5호점은 문을 닫았습니다.');
  writeFileSync(join(p.home, 'reply.txt'), '5호점은 새 보고의 첫 줄입니다.\n\n5호점은 둘째 줄입니다.');
  await p.say(u, '다시 봐 주세요');
  await c.until(`document.querySelector('.card').textContent.includes('새 보고의 첫 줄')`);
  await key('Enter');
  assert.equal(await c.js(at), '5호점은 새 보고의 첫 줄입니다.');
  await key('Escape');
  assert.deepEqual(c.errors, []);
});

test('창이나 카드를 닫으시면 쓰시던 자리로 돌아온다', async () => {
  const t = await told('다 했습니다.'), shown = `!document.getElementById('drawer').hidden`;
  await go(`/s/${t}`);
  await key('KeyJ', 'meta');
  await c.until(`!!${TEXT}`);
  await click('.card .out textarea');
  await type('배포하지 말고 ');
  await key('KeyK', 'meta');
  await c.until(`!!document.querySelector('dialog[open] .choices button')`);
  await key('Escape');
  await c.until(`!document.querySelector('dialog')`);
  await sleep(100);
  await type('기다려 주세요');
  assert.equal(await c.js(answer), '배포하지 말고 기다려 주세요');
  // 답을 보내시면 카드가 닫히고, 이어 치신 글은 터미널로 간다
  await key('Enter', 'meta');
  await c.until(`!(${shown})`);
  assert.equal(await p.focused(), t);
  assert.equal(p.got(t).at(-1), '배포하지 말고 기다려 주세요');
  // 위쪽 단추를 누르셔도 같다
  for (const on of [true, false]) { await click('#head .more'); await c.until(on ? shown : `!(${shown})`); }
  assert.equal(await p.focused(), t);
  assert.deepEqual(c.errors, []);
});

test('주소를 누르고 뜬 메뉴를 Esc 로 닫으셔도, 그 Esc 가 터미널로 가지 않는다', async () => {
  const t = await hub.open({ folder, claude: false }), lines = async () => (await p.terms.text(t, 60)).split('\n'), last = async () => (await lines()).filter((l) => l.trim()).at(-1);
  await wait(() => row(t)?.state === 'shell', '셸');
  await go(`/s/${t}`);
  await wait(async () => (await p.focused()) === t, '터미널에 초점');
  await type('echo https://example.com/abc; cat -v');
  await key('Enter');
  await wait(async () => (await lines()).some((l) => l.startsWith('https://example')), '주소');
  await key('Escape');
  await wait(async () => (await last()) === '^[', '메뉴가 없으면 들어간다');
  const n = (await lines()).findIndex((l) => l.startsWith('https://example')), size = (await p.terms.list()).find((i) => i.id === t)!;
  const at = await c.js(`(() => { const q = document.querySelector('.xterm-screen').getBoundingClientRect(); return [q.left + q.width / ${size.cols} * 10, q.top + q.height / ${size.rows} * (${n} + .5)]; })()`) as number[];
  await wait(async () => { await p.mouse('Moved', [at[0] - 3, at[1]]); await sleep(150); await p.mouse('Moved', at); await sleep(150); await p.mouse('Pressed', at); await p.mouse('Released', at); await sleep(100); return c.js(`!!document.querySelector('.menu')`); }, '메뉴');
  await key('Escape');
  assert.equal(await c.js(`!!document.querySelector('.menu')`), false);
  await type('끝');
  await wait(async () => (await last())?.endsWith('끝') || (await last())?.includes('M-'), '친 글이 들어감');
  assert.equal(((await last())!.match(/\^\[/g) ?? []).length, 1);
  await hub.close(t, true);
});

test('글자를 두 배로 키우셔도 보고를 읽을 자리가 있고, 긴 답을 쓰셔도 「보내기」가 보인다', async () => {
  const t = await told('다 했습니다.');
  await c.js(`localStorage.setItem('scale', '2')`);
  try {
    await go();
    await p.write(t, Array.from({ length: 40 }, (_, i) => `${i + 1}번째 줄`).join('\n'));
    const [text, asks, high] = await c.js(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), k = document.querySelector('.card'), z = k.currentCSSZoom, s = getComputedStyle(k); return [r('.card').width - (parseFloat(s.paddingLeft) + parseFloat(s.paddingRight)) * z, r('#asks').width, r('.card .out textarea').height]; })()`) as number[];
    assert.ok(text > 560 && asks < 480 && high <= 460, `보고 ${text} 목록 ${asks} 답 칸 ${high}`);
    await p.wipe();
  } finally { await c.js(`localStorage.setItem('scale', '1')`); }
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
    assert.match(await c.js(toast) as string, new RegExp(`^${n - 1}개를 되살리기 시작했습니다\\. 뜨지 않는 것은 결재함에 올라옵니다\\. 1개는 되살리지 못했습니다\\. 「.+」 시험에서 막음$`));
  } finally { hub.revive = real; }
});

test('되살리는 동안에도 물음이 없다고 하지 않는다', async () => {
  writeFileSync(join(p.home, 'reply.txt'), '1. 크롤러를 운영에 배포할까요?');
  const t = await p.asks(), bare = shell.claude, late = join(p.home, 'late.sh');
  for (const r of hub.view.rows) if (r.term !== t) await hub.close(r.term, true);
  await wait(() => hub.view.rows.length === 1, '하나만 남음');
  writeFileSync(late, `#!/bin/sh\nsleep 2\nexec ${bare} "$@"\n`, { mode: 0o755 });
  await go();
  for (const when of ['물음이 떠 있던 때', '되물으신 말씀에 답하던 때']) {
    if (when.startsWith('되')) { await p.say(t, '오래 걸리는 일은 뭐야?'); await wait(() => row(t)?.state === 'working', '일함'); await sleep(300); }
    process.kill(await p.hostPid(), 'SIGKILL');
    await wait(() => row(t)?.state === 'lost', '끊김');
    await c.until(`(document.querySelector('#asks .empty')?.textContent ?? '').startsWith('끊긴 세션 1개')`);
    await c.js(`(() => { window.watch?.disconnect(); window.seen = []; window.watch = new MutationObserver(() => { const x = document.querySelector('#asks .empty')?.textContent; if (x && seen.at(-1) !== x) seen.push(x); }); watch.observe(document.getElementById('asks'), { childList: true, subtree: true, characterData: true }); })()`);
    const counts = new Set<number>();
    shell.claude = late;
    try {
      await p.press('모두 되살리기', '#asks');
      await wait(() => { counts.add(hub.count); return card(t)?.items.length === 1; }, '물음이 돌아옴', 20_000);
    } finally { shell.claude = bare; }
    await c.until(`document.querySelectorAll('#asks .entry:not(.calm)').length === 1`);
    const seen = await c.js('seen') as string[];
    assert.ok(seen.includes('세션 1개를 띄우는 중입니다. 물음이 있었으면 곧 보입니다.') && !seen.includes('답하실 것이 없습니다.'), `${when}: ${seen.join(' / ')}`);
    assert.ok(!counts.has(0), `${when}: Dock 숫자도 0 이라고 하지 않는다`);
  }
  rmSync(join(p.home, 'reply.txt'));
});

test('받는 칸 밖에 놓으신 파일이 이 화면 대신 열리지 않는다', async () => {
  const t = await p.rested();
  await go();
  await p.write(t);
  /** 브라우저가 하려던 일을 막았는가 */
  const kept = (at: string, kind: string, file: boolean) => c.js(`(() => { const d = new DataTransfer(); ${file ? `d.items.add(new File(['x'], 'a.txt'))` : `d.setData('text/plain', '글')`}; const e = new DragEvent('${kind}', { bubbles: true, cancelable: true, dataTransfer: d }); document.querySelector('${at}').dispatchEvent(e); return e.defaultPrevented; })()`);
  for (const at of ['#sessions', '.card h2']) for (const kind of ['dragover', 'drop']) assert.equal(await kept(at, kind, true), true, `${at} ${kind}`);
  assert.equal(await kept('.card .out textarea', 'drop', false), false, '글을 끌어다 답 칸에 놓으시는 것은 그대로 된다');
});

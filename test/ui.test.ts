// 화면을 진짜 크롬으로 눌러 본다. 서버·상주 프로세스는 진짜이고 Claude 만 가짜다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chrome } from './chrome.ts';
import { LEAD } from '../src/words.ts';
import { rig } from './rig.ts';

const BAD = '<img src=x onerror="document.title=1"><script>document.title=2</script>';
const r = await rig({
  ask: async (text) => {
    const last = text.split(/\[보고 \d+[^\]]*\]\n/).at(-1)!, items = last.split('\n').filter((l) => /까요\?$/.test(l)).map((l) => l.replace(/^\d+\. /, ''));
    return { title: last.includes('나쁜') ? BAD : '크롤러 손보기', items: items.map((l) => ({ ask: l, quote: l, kind: '선택' as const, recommend: '', options: [], notes: [], deadline: '' })), plans: [], done: '준비를 마쳤습니다', running: '' };
  },
});
const { hub, wait, row, card, terms } = r, folder = join(r.home, 'projects/가나');
let c: Awaited<ReturnType<typeof chrome>>;
before(async () => {
  execFileSync(process.execPath, [new URL('../scripts/build.mjs', import.meta.url).pathname]);
  await r.serve();
  hub.start();
  c = await chrome();
  await c.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await c.cmd('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.cmd('Network.setCookie', { name: 'gyeoljae', value: r.token, url: r.at() });
});
after(async () => { c?.close(); await r.close(); });

const go = (path = '/') => c.cmd('Page.navigate', { url: r.at() + path }).then(() => c.until(`document.getElementById('alert')?.hidden && document.querySelectorAll('.sess').length === ${hub.view.rows.length}`));
const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
async function key(code: string, ...mods: (keyof typeof MOD)[]): Promise<void> {
  const named: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Equal: '=', Minus: '-' }, k = named[code] ?? code.replace(/^(Key|Digit)/, '').replace(/^[A-Z]$/, (x) => x.toLowerCase());
  const o = { code, key: k, modifiers: mods.reduce((n, m) => n | MOD[m], 0), windowsVirtualKeyCode: { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38 }[code] ?? k.toUpperCase().charCodeAt(0) };
  await c.cmd('Input.dispatchKeyEvent', { type: code === 'Enter' && !mods.length ? 'keyDown' : 'rawKeyDown', ...o, ...(code === 'Enter' && !mods.length ? { text: '\r' } : {}) });
  await c.cmd('Input.dispatchKeyEvent', { type: 'keyUp', ...o });
}
const type = (text: string) => c.cmd('Input.insertText', { text });
const say = (term: string, text: string) => hub.answer({ term, sid: row(term)!.sid, ids: [], text });
const got = (term: string) => readFileSync(join(r.home, '.claude/projects/x', `${row(term)!.sid}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((o) => o.type === 'user').map((o) => o.message.content as string);
const answer = `document.querySelector('#ask-card .out textarea').value`;
const buttons = `[...document.querySelectorAll('#ask-card .picks')].map((p) => [...p.querySelectorAll('button')].map((b) => b.textContent).join(','))`;
const press = (text: string, at = '#ask-card') => c.js(`[...document.querySelectorAll('${at} button')].find((b) => b.textContent.startsWith(${JSON.stringify(text)})).click()`);
/** 지금 초점이 있는 터미널 */
const focused = () => c.js(`document.activeElement?.closest('.pane')?.dataset.term ?? ''`) as Promise<string>;
/** 입력기를 새로 붙이느라 초점이 잠깐 빠졌다 돌아올 수 있어 기다려 본다 */
const at = (term: string) => wait(async () => (await focused()) === term, `초점이 ${term} 에`);
const shown = () => c.js(`[...document.querySelectorAll('.pane')].map((p) => p.dataset.term)`) as Promise<string[]>;

test('고른 답은 세션이 물은 문장과 함께, 「보내기」를 누르신 때만 나간다', async () => {
  const a = await r.claude(folder);
  await say(a, '크롤러를 점검하고 물어봐');
  await wait(() => card(a)?.items.length === 2, '물음 둘');
  await go();
  await c.until(`${buttons}.length === 2`);
  assert.deepEqual(await c.js(buttons), ['진행,하지 않음,보류', '진행,하지 않음,보류']);
  await press('진행');
  const want = '1. 「크롤러를 운영에 배포할까요?」 → 진행\n\n아래는 아직 답하지 않았습니다. 진행하지 말고 기다려 주세요.\n2. 「알림을 켤까요?」';
  assert.equal(await c.js(answer), want);
  assert.equal(got(a).length, 1, '고르기만 해서는 아무것도 나가지 않는다');
  // 손으로 한 줄 덧붙인 뒤 다른 단추를 눌러도 그 줄은 남는다
  await c.js(`(() => { const t = document.querySelector('#ask-card .out textarea'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); })()`);
  await type('\n로그도 남겨 주세요');
  await press('하지 않음');
  assert.equal(await c.js(answer), `${want.replace('진행\n', '하지 않음\n')}\n로그도 남겨 주세요`);
  // 다시 읽어도 쓰던 것이 남는다
  await go();
  await c.until(`${answer}.endsWith('로그도 남겨 주세요')`);
  assert.ok(await c.js(`document.querySelector('#ask-card .lead').checkVisibility() && document.querySelector('#ask-card .lead').textContent.includes(${JSON.stringify(LEAD.trim())})`), '앞에 붙는 한 줄도 미리 보인다');
  await c.js(`document.querySelector('#ask-card .out textarea').focus()`);
  // 새 카드 소식이 결과보다 늦게 와도 나간 글이 답 칸에 남지 않는다
  const on = hub.on;
  hub.on = (p) => { if (p.ev === 'board') setTimeout(() => on(p), 700); else on(p); };
  await key('Enter', 'meta');
  await wait(() => got(a).length === 2, '답이 도착함');
  await c.until(`${answer} === ''`, 600);
  hub.on = on;
  assert.equal(got(a)[1], `${LEAD}${want.replace('진행\n', '하지 않음\n')}\n로그도 남겨 주세요`);
  await wait(() => card(a)?.items.length === 1 && card(a)!.items[0].left, '답한 물음은 빠지고 남은 물음은 그대로');
  await c.until(`document.querySelectorAll('#ask-card .picks').length === 1 && ${answer} === ''`);
  assert.deepEqual(c.errors, []);
});

test('쓰는 중에는 새 보고가 와도 글·초점·카드가 그대로다', async () => {
  const a = hub.view.rows[0].term;
  await c.js(`document.querySelector('#ask-card .out textarea').focus()`);
  await type('쓰던 글');
  const still = `${answer} === '쓰던 글' && document.activeElement.tagName === 'TEXTAREA'`;
  const before = card(a)!.key;
  await say(a, '다른 일도 물어봐');
  await wait(() => row(a)?.state === 'idle' && card(a)!.key !== before && card(a)!.items.length === 2, '새 보고의 물음 둘');
  await c.until(`!!document.querySelector('#ask-card .fresh button')`);
  assert.ok(await c.js(still));
  await press('새로 보기');
  await c.until(`document.querySelectorAll('#ask-card .picks').length === 2`);
  assert.equal(await c.js(answer), '쓰던 글', '새로 봐도 쓰던 글은 남는다');
  await c.js(`(() => { const t = document.querySelector('#ask-card .out textarea'); t.value = ''; t.dispatchEvent(new Event('input')); t.blur(); })()`);
});

test('세션 글에 섞인 태그는 글자로만 보인다', async () => {
  const a = hub.view.rows[0].term;
  await say(a, `나쁜 글 ${BAD}`);
  await wait(() => card(a)?.title === BAD, '나쁜 제목');
  await c.until(`document.querySelector('#ask-card h2')?.textContent.includes('onerror')`);
  assert.deepEqual(await c.js(`[document.title, document.querySelectorAll('img, .card script').length]`), ['ADE', 0]);
  assert.deepEqual(c.errors, []);
});

test('⌘T 는 보던 폴더에 빈 셸을 열고 바로 칠 수 있다. 나누고 옮기고 키우고 닫는다', async () => {
  await go();
  const n = hub.view.rows.length;
  await key('KeyT', 'meta');
  const t = await wait(() => (hub.view.rows.length === n + 1 ? hub.view.rows.find((x) => x.state === 'shell')?.term : undefined), '새 셸');
  assert.equal(row(t)!.folder, '~/projects/가나');
  await at(t);
  await type('echo 가나다');
  await key('Enter');
  await wait(async () => /\n가나다\n/.test(await terms.text(t)), '친 글이 셸에 닿음');

  await key('KeyD', 'meta');
  const other = (n: number, not: string) => wait<string | false>(async () => (await shown()).length === n && (await focused()) !== not && focused(), `칸 ${n}개`) as Promise<string>;
  const right = await other(2, t);
  await key('KeyD', 'meta', 'shift');
  const down = await other(3, right);
  assert.deepEqual(hub.view.tabs.find((x) => x.id === row(t)!.tab)!.layout, { dir: 'row', at: 0.5, kids: [{ term: t }, { dir: 'col', at: 0.5, kids: [{ term: right }, { term: down }] }] });
  await key('BracketRight', 'meta');
  await at(t);
  await key('BracketLeft', 'meta');
  await at(down);
  await key('Enter', 'meta', 'shift');
  assert.deepEqual(await shown(), [down], '한 칸만 크게');
  await key('Enter', 'meta', 'shift');
  assert.equal((await shown()).length, 3);
  // 칸마다 제 크기를 갖는다
  await wait(async () => { const s = new Map((await terms.list()).map((x) => [x.id, x])); return s.get(t)!.rows > s.get(down)!.rows + 10 && s.get(t)!.cols < 80; }, '칸 크기');

  await key('KeyW', 'meta');
  await wait(async () => (await shown()).length === 2, '셸은 묻지 않고 닫힌다');
  assert.ok([t, right].includes(await wait(focused, '닫은 뒤에도 초점이 터미널에 있다')));
  assert.deepEqual(c.errors, []);
});

test('다시 읽어도 보던 탭과 화면이 돌아온다', async () => {
  const path = await c.js('location.pathname') as string;
  assert.equal(path, `/s/${await focused()}`);
  await go(path);
  await c.until(`document.querySelectorAll('.pane .xterm').length === 2`);
  assert.equal(await c.js('location.pathname'), path);
  const t = path.split('/').at(-1)!;
  await at(t);
  await type('echo 다시 붙음');
  await key('Enter');
  await wait(async () => /\n다시 붙음\n/.test(await terms.text(t)), '다시 붙은 뒤에도 칠 수 있다');
});

test('끝난 칸에서 새 셸을 열면 그 자리에서 바로 칠 수 있다', async () => {
  const t = await focused();
  await type('echo 옛것; exit 3');
  await key('Enter');
  await c.until(`document.querySelector('.pane[data-term="${t}"] .pane-dead')?.hidden === false`);
  await press('새 셸 열기', '.pane-dead:not([hidden])');
  await wait(() => row(t)?.state === 'shell', '새 셸');
  await at(t);
  await type('echo 새것이다');
  await key('Enter');
  await wait(async () => /\n새것이다\n/.test(await terms.text(t)), '친 글이 새 셸에 닿음');
  const seen = `document.querySelector('.pane[data-term="${t}"] .xterm-rows').textContent`;
  await c.until(`${seen}.includes('새것이다')`);
  assert.ok(!(await c.js(seen) as string).includes('옛것'), '끝난 셸의 글은 남지 않는다');
  assert.deepEqual(c.errors, []);
});

test('Claude 세션은 무엇이 끊기는지 보이고 한 번 묻는다. ⌘⇧T 로 되살아난다', async () => {
  const b = await r.claude(join(r.home, 'projects/다라'));
  await say(b, '뒤에서 시험을 돌려줘');
  await wait(() => row(b)?.state === 'background', '뒤에서 도는 중');
  await c.until(`!!document.querySelector('.sess[data-term="${b}"].back')`);
  await c.js(`document.querySelector('.sess[data-term="${b}"]').click()`);
  await at(b);
  await key('KeyW', 'meta');
  await c.until(`!!document.querySelector('dialog[open]')`);
  assert.match(await c.js(`document.querySelector('dialog').textContent`), /긴 시험/);
  assert.equal(await c.js(`document.activeElement.textContent`), '그대로 두기', 'Enter 를 눌러도 도는 일은 끊기지 않는다');
  await key('Enter');
  await c.until(`!document.querySelector('dialog')`);
  assert.ok(row(b));
  await key('KeyW', 'meta');
  await c.until(`!!document.querySelector('dialog[open]')`);
  await press('세션 닫기', 'dialog');
  await wait(() => !row(b), '닫힘');
  await key('KeyT', 'meta', 'shift');
  const again = await wait(() => hub.view.rows.find((x) => x.folder.endsWith('다라') && x.state === 'idle')?.term, '되살아남', 15000);
  await at(again);
  assert.deepEqual(c.errors, []);
});

test('터미널에서 물음을 보고 그 자리에서 답한다', async () => {
  const b = hub.view.rows.find((x) => x.folder.endsWith('다라'))!.term;
  await say(b, '점검하고 물어봐');
  await c.until(`document.querySelector('#head .asks')?.textContent.startsWith('물음 2')`);
  await key('KeyJ', 'meta');
  await c.until(`!document.getElementById('drawer').hidden && document.querySelectorAll('#drawer .picks').length === 2`);
  await press('진행', '#drawer');
  await press('보내기', '#drawer');
  await wait(() => got(b).at(-1)!.includes('→ 진행'), '답이 도착함');
  await c.until(`document.getElementById('drawer').hidden`);
});

test('찾아가기에서 세션 이름으로 옮겨 가고, 이름을 바꾼다', async () => {
  await key('KeyK', 'meta');
  await c.until(`!!document.querySelector('.palette input')`);
  await type('다라');
  await c.until(`document.querySelectorAll('.choices button').length > 0`);
  await key('Escape');
  await c.until(`!document.querySelector('dialog')`);
  await key('KeyR', 'meta');
  await c.until(`!!document.querySelector('dialog input')`);
  await type('크롤러 담당');
  await key('Enter');
  await c.until(`[...document.querySelectorAll('.sess b')].some((x) => x.textContent === '크롤러 담당')`);
  await key('KeyI', 'meta');
  await c.until(`document.body.classList.contains('inbox')`);
  assert.deepEqual(c.errors, []);
});

test('일하던 중에 멈춘 세션은 창을 고르라고 하지 않고, 이어 달라는 말을 채워 준다', async () => {
  const t = await r.claude(folder);
  await say(t, '끊길 일을 해줘');
  await wait(() => card(t)?.lane === '손이 필요한 것', '멈춘 것으로 보임', 12000);
  await go(`/s/${t}`);
  await c.until(`!!document.querySelector('#head button[aria-expanded]')`);
  await key('KeyJ', 'meta');
  await c.until(`document.querySelector('#drawer .warn')?.textContent.includes('답 없이 멈췄습니다')`);
  assert.ok(!(await c.js(`document.querySelector('#drawer').textContent`) as string).includes('직접 골라 주세요'));
  await press('이어서 해 달라고', '#drawer');
  await key('Enter', 'meta');
  await wait(() => got(t).at(-1) === '끊긴 곳부터 이어서 해 주세요.', '이어 달라는 말이 도착함');
  await hub.close(t, true);
});

test('목록에서 줄과 폴더를 끌어 순서를 바꾸고, 놓을 때 그 세션으로 건너가지 않는다', async () => {
  const other = join(r.home, 'projects/다라'), ts = [await hub.open({ folder: other, claude: false }), await hub.open({ folder: other, claude: false }), await hub.open({ folder: other, claude: false })];
  await wait(() => ts.every(row), '셋 다 목록에 오름');
  await go('/');
  const list = () => c.js(`[...document.querySelectorAll('.sess')].map((x) => x.dataset.term)`) as Promise<string[]>, mine = async () => (await list()).filter((t) => ts.includes(t));
  const mid = (sel: string) => c.js(`(() => { const q = document.querySelector('${sel}').getBoundingClientRect(); return [q.left + 60, q.top, q.bottom]; })()`) as Promise<number[]>;
  const mouse = (type: string, x: number, y: number) => c.cmd('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: 1, clickCount: 1 });
  const pull = async (from: string, x: number, y: number, drop = true) => { const [fx, a, b] = await mid(from), m = (a + b) / 2; await mouse('mousePressed', fx, m); await mouse('mouseMoved', fx, m + 10); await mouse('mouseMoved', x, y); if (drop) await mouse('mouseReleased', x, y); };
  const where = await c.js('location.pathname'), row0 = `.sess[data-term="${ts[0]}"]`, [x, , bottom] = await mid(`.sess[data-term="${ts[2]}"]`);
  await pull(row0, x, bottom - 4);
  await wait(async () => (await mine()).join() === [ts[1], ts[2], ts[0]].join(), '첫 줄이 맨 뒤로');
  assert.equal(await c.js('location.pathname'), where, '끌기만 했으니 보던 곳 그대로다');
  // Esc 는 없던 일로 한다
  const [ex, top] = await mid(`.sess[data-term="${ts[1]}"]`);
  await pull(row0, ex, top + 2, false);
  assert.equal(await c.js(`document.querySelectorAll('.dragged, .drop-above').length`), 2);
  await key('Escape');
  await mouse('mouseReleased', ex, top + 2);
  assert.deepEqual([(await mine()).join(), await c.js(`document.querySelectorAll('.dragged, .drop-above, .drop-below').length`)], [[ts[1], ts[2], ts[0]].join(), 0]);
  // 폴더 이름을 끌면 그 폴더의 줄이 모두 따라간다
  const heads = () => c.js(`[...document.querySelectorAll('#sessions h2 span')].map((h) => h.textContent)`) as Promise<string[]>, was = await heads();
  assert.equal(was.at(-1), '다라');
  await c.js(`document.querySelectorAll('#sessions h2').forEach((h, i) => { h.id = 'h' + i; })`);
  const [hx, htop] = await mid('#h0');
  await pull(`#h${was.length - 1}`, hx, htop + 1);
  await wait(async () => (await heads()).join() === ['다라', ...was.slice(0, -1)].join(), '폴더가 맨 앞으로');
  assert.deepEqual(await mine(), [ts[1], ts[2], ts[0]], '폴더를 옮겨도 안의 차례는 그대로다');
  for (const t of ts) await hub.close(t, true);
  assert.deepEqual(c.errors, []);
});

test('누르고 계신 사이에 목록이 바뀌어도 누르신 것이 먹는다', async () => {
  const a = await hub.open({ folder, claude: false }), b = await hub.open({ folder, claude: false });
  await wait(() => row(a) && row(b), '둘 다 목록에 오름');
  await go('/');
  await c.until(`document.querySelectorAll('.sess[data-term="${b}"]').length === 1`);
  const at = await c.js(`(() => { const q = document.querySelector('.sess[data-term="${b}"]').getBoundingClientRect(); return [q.left + 60, q.top + 12]; })()`) as number[];
  const mouse = (type: string, clickCount = 1) => c.cmd('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', buttons: 1, clickCount });
  await mouse('mousePressed');
  hub.name(a, '그사이 바뀐 이름');
  await wait(() => row(a)?.name === '그사이 바뀐 이름', '이름이 바뀜');
  await new Promise((ok) => setTimeout(ok, 150));
  await mouse('mouseReleased');
  await c.until(`location.pathname === '/s/${b}'`, 1500);
  await c.until(`document.querySelector('.sess[data-term="${a}"] b').textContent === '그사이 바뀐 이름'`, 1500);
  // 두 번 누르면 이름 바꾸기. 첫 번에 목록이 다시 그려져도 두 번째가 먹는다
  await mouse('mousePressed'); await mouse('mouseReleased'); await mouse('mousePressed', 2); await mouse('mouseReleased', 2);
  await c.until(`document.querySelector('dialog h2')?.textContent === '세션 이름'`, 1500);
  await key('Escape');
  for (const t of [a, b]) await hub.close(t, true);
  assert.deepEqual(c.errors, []);
});

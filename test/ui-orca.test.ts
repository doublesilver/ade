// 오르카에서 옮겨 오는 창: 무엇을 끄게 되는지 보고 고르시고, 끊기는 것은 스스로 고르셔야만 옮긴다.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fakeOrca, leaf, split } from './fake-orca.ts';
import { page } from './page.ts';

const p = await page(), { c, hub, wait, row, go, click, press, key, type, folder } = p, o = await fakeOrca(p);
after(async () => { await p.end(); o.end(); });
const T = (n: number) => `term_0000000${n}-0000-0000-0000-000000000000`;
const lines = () => c.js(`[...document.querySelectorAll('.sweep label')].map((l) => { const i = l.querySelector('input'); return [l.querySelector('b').textContent, l.querySelector('span').textContent, i.checked, i.disabled]; })`) as Promise<unknown[]>;
const strip = () => c.js(`document.getElementById('theirs').hidden ? '' : document.getElementById('theirs').textContent`) as Promise<string>;
const toast = () => c.js(`document.getElementById('toast').textContent`) as Promise<string>;

test('쉬는 것만 미리 골라져 있고, 고르신 것만 차례로 옮겨 온다', async () => {
  o.write('tabsByWorktree', 'repo::/x', [{ id: 'a1', customTitle: '크롤러 작업' }, { id: 'b2', customTitle: '배포 준비' }, { id: 'c3', customTitle: '로그 정리' }, { id: 'd4', customTitle: '문서' }]);
  o.write('terminalLayoutsByTabId', 'a1', { root: split('vertical', leaf('11'), leaf('12')) });
  const one = await o.claude('a1:11', T(1), folder), two = await o.claude('a1:12', T(2), folder), busy = await o.claude('b2:21', T(3), folder), back = await o.claude('c3:31', T(4), folder), left = await o.claude('d4:41', T(5), folder);
  o.asleep('d4:49', '기록이-지워진-대화', folder);
  await busy.say('오래 걸리는 일');
  await back.say('뒤에서 돌려');
  await wait(() => busy.status() === 'busy' && back.status() === 'shell', '일함');
  await wait(() => hub.board.cards.filter((x) => !x.terminal).length === 5, '카드');
  await go();
  await c.until(`document.getElementById('theirs').textContent.startsWith('오르카에 세션 5개')`);
  await click('#theirs button');
  await c.until(`document.querySelectorAll('.sweep label').length === 6`);
  assert.deepEqual(await lines(), [['크롤러 작업', '쉬는 중', true, false], ['크롤러 작업', '쉬는 중', true, false], ['배포 준비', '일하는 중', false, true], ['로그 정리', '뒤에서 도는 것이 끊김', false, false], ['문서', '쉬는 중', true, false], ['문서', '기록이 지워져 이을 수 없음', false, true]]);
  // 하나는 고르신 뒤에 새 말을 쓰기 시작하셨다
  o.draft(T(5), '쓰는 중');
  await press('3개 옮겨 오기', 'dialog');
  await c.until(`document.getElementById('theirs').textContent.startsWith('옮겨 오는 중')`);
  await c.until(`document.getElementById('toast').textContent.startsWith('2개를 옮겨 왔습니다')`, 30_000);
  assert.match(await toast(), /「문서」 입력 칸에 글이 있습니다: 「쓰는 중」/);
  assert.deepEqual([row(T(1))?.name, row(T(2))?.tab === row(T(1))?.tab, [busy, back, left].map((x) => x.status())], ['크롤러 작업', true, ['busy', 'shell', 'idle']]);
  await c.until(`document.getElementById('theirs').textContent.startsWith('오르카에 세션 3개')`);
  assert.ok(await c.js(`document.querySelectorAll('.sess').length === 2`));
  assert.deepEqual([one, two].map((x) => hub.view.rows.some((y) => y.sid === x.sid)), [true, true]);
});

test('오르카의 세션에 창이 떠도 무엇이 떴는지가 앞에 보이고, 이름은 한 번만 적힌다', async () => {
  const x = await o.claude('d4:43', T(7), folder), f = join(p.home, '.claude/sessions', `${x.pid}.json`), was = readFileSync(f, 'utf8');
  writeFileSync(f, JSON.stringify({ ...JSON.parse(was), status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: Date.now() }));
  await wait(() => hub.board.cards.some((k) => k.pid === x.pid && k.by === 'window'), '창');
  await go();
  const at = `[...document.querySelectorAll('#asks .entry')].find((e) => e.querySelector('strong').textContent === '허락을 묻는 창이 떠 있습니다')?.querySelector('small').textContent`;
  await c.until(at);
  assert.match(await c.js(at), /^[^·]* · [^·:]+ · 오르카$/);
  writeFileSync(f, was);
  await hub.latest();
});

test('물음이 있어도 끊기는 것이 가려지지 않고, 스스로 깨어날 세션은 직접 고르셔야 옮긴다', async () => {
  const z = await o.claude('e7:71', T(8), folder), at = () => c.js(`[...document.querySelectorAll('.sweep label')].filter((l) => /예약/.test(l.textContent)).map((l) => [l.querySelector('span').textContent, l.querySelector('span').className, l.querySelector('input').checked])`) as Promise<[string, string, boolean][]>;
  for (const t of ['예약 90', '깨우기 40']) {
    await z.say(t);
    await wait(() => readFileSync(join(p.home, '.claude/projects/x', `${z.sid}.jsonl`), 'utf8').includes(`다 했습니다: ${t}`) && z.status() === 'idle', t);
  }
  await z.say('물어봐');
  await wait(() => hub.board.cards.some((x) => x.pid === z.pid && x.items.length === 2) && z.status() === 'idle', '물음');
  await go();
  await click('#theirs button');
  await c.until(`document.querySelectorAll('.sweep label').length > 3`);
  const [[text, cls, on], ...more] = await at();
  assert.match(text, /^물음 2 · 스스로 깨우기 끊김\((\d+\. \d+\. )?\d\d:\d\d\) · 예약 1개\(다음 (\d+\. \d+\. )?\d\d:\d\d\)$/);
  assert.deepEqual([cls, on, more], ['warn', false, []]);
  await press('끊길 것이 없는 것 모두 고르기', 'dialog');
  assert.deepEqual([(await at())[0][2], (await lines()).filter((l) => (l as unknown[])[2]).length], [false, 2]);
  await press('모두 풀기', 'dialog');
  await c.js(`[...document.querySelectorAll('.sweep label')].find((l) => /예약/.test(l.textContent)).querySelector('input').click()`);
  await press('1개 옮겨 오기', 'dialog');
  await c.until(`document.getElementById('toast').textContent.startsWith('1개를 옮겨 왔습니다')`, 30_000);
  assert.match(await toast(), /스스로 깨우기\(.*\d\d:\d\d\)가 끊겼습니다\. 하던 것을 이어 가라고 해 주세요/);
  await hub.close(T(8), true);
});

test('첫 세션이 여기서 뜨지 않으면 나머지는 오르카에 둔다', async () => {
  const { sys } = await import('../src/live.ts'), { shell } = await import('../src/launch.ts'), bare = shell.claude, up = sys.upFor;
  const six = await o.claude('d4:42', T(6), folder);
  o.screens.clear();
  await hub.latest();
  await key('KeyK', 'meta');
  await type('오르카에서');
  await c.until(`document.querySelector('.choices button b')?.textContent === '오르카에서 옮겨 오기'`);
  await key('Enter');
  await c.until(`[...document.querySelectorAll('.sweep label input')].filter((x) => x.checked).length === 3`);
  [shell.claude, sys.upFor] = ['true', 800];
  await press('3개 옮겨 오기', 'dialog');
  await c.until(`document.getElementById('toast').textContent.startsWith('0개를 옮겨 왔습니다')`, 20_000);
  [shell.claude, sys.upFor] = [bare, up];
  assert.match(await toast(), /나머지 2개는 오르카에 그대로 두었습니다.*오르카의 칸은 그대로 두었습니다/);
  assert.equal(six.status(), 'idle');
  assert.match(await strip(), /^오르카에 세션 4개/);
});

// 옮겨 다니고 정리할 때: 초점과 자리를 잃지 않고, 하던 일이나 물음을 모르고 끊게 하지 않는다.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { page, sleep, TEXT } from './page.ts';

let broken = false;
const p = await page({
  ask: async (text) => {
    if (broken) throw new Error('판정 못 함');
    const items = text.split(/\[보고 \d+[^\]]*\]\n/).at(-1)!.split('\n').filter((l) => /까요\?$/.test(l)).map((l) => l.replace(/^\d+\. /, ''));
    return { title: '크롤러 손보기', items: items.map((l) => ({ ask: l, quote: l, kind: '선택' as const, recommend: '', options: [], notes: [], deadline: '' })), plans: [], done: '준비를 마쳤습니다', running: '' };
  },
});
const { c, hub, wait, row, card, go, key, type, click, press, focused, folder } = p;
/** 물음이 있는 세션과 빈 셸 */
let a = '', s = '';
before(async () => { a = await p.asks(); s = await hub.open({ folder: join(p.home, 'projects/다라'), claude: false }); await wait(() => row(s)?.state === 'shell', '셸'); });
after(p.end);
const tab = async (term: string) => { await click(`.sess[data-term="${term}"]`); await wait(async () => (await focused()) === term, '터미널에 초점'); };
const drawer = async (open: boolean) => { await key('KeyJ', 'meta'); await c.until(`document.getElementById('drawer').hidden === ${!open}`); };
const dialogs = () => c.js(`document.querySelectorAll('dialog[open]').length`) as Promise<number>;
const sweep = async () => { await c.js(`document.getElementById('sweep').click()`); await c.until(`!!document.querySelector('.sweep')`); };
const chosen = () => c.js(`[...document.querySelectorAll('.sweep label')].filter((l) => l.querySelector('input').checked).map((l) => l.querySelector('b').textContent)`) as Promise<string[]>;

test('카드를 닫으면 치시던 자리가 터미널로 돌아오고, 다른 터미널로 가면 앞 세션의 카드가 남지 않는다', async () => {
  await go();
  await tab(a);
  await drawer(true);
  await drawer(false);
  await wait(async () => (await focused()) === a, '터미널로 돌아옴');
  await drawer(true);
  await c.js(`${TEXT}.focus()`);
  await type('에이에게 하던 말');
  await tab(s);
  await c.until(`document.getElementById('drawer').hidden`);
  // 돌아오면 쓰시던 글이 있다
  await tab(a);
  await drawer(true);
  assert.equal(await c.js(`${TEXT}.value`), '에이에게 하던 말');
  await p.wipe();
});

test('찾기 칸은 다른 탭으로 가시면 닫히고, 거기서 다시 쓸 수 있다', async () => {
  await go();
  await tab(a);
  await key('KeyF', 'meta');
  await type('가짜');
  await tab(s);
  assert.equal(await c.js(`!!document.querySelector('.find')`), false);
  await key('KeyF', 'meta');
  await c.until(`document.activeElement.getAttribute('aria-label') === '화면에서 찾기'`);
  await key('Enter');
  await key('Escape');
  await wait(async () => (await focused()) === s, '터미널로 돌아옴');
  assert.deepEqual([await c.js(`!!document.querySelector('.find')`), c.errors], [false, []]);
});

test('화살표로는 보이는 카드만 넘기고, 소식이 와도 짚고 계신 줄의 초점이 남는다', async () => {
  const z = await p.rested();
  await go();
  await click(p.entry(a));
  for (let i = 0; i < 3; i++) await key('ArrowDown');
  assert.equal(await c.js(`document.querySelector('#asks [aria-current="true"]').checkVisibility({ contentVisibilityAuto: true })`), true);
  await c.js(`document.querySelector('.sess[data-term="${a}"]').focus()`);
  hub.name(s, '바뀐 이름');
  await c.until(`[...document.querySelectorAll('.sess b')].some((x) => x.textContent === '바뀐 이름')`);
  assert.equal(await c.js(`document.activeElement.dataset.term`), a);
  // 직접 붙이신 이름은 답하는 카드에도 보인다
  hub.name(a, '정산 담당');
  await c.until(`document.querySelector('#ask-card .meta').textContent.includes('세션 「정산 담당」')`);
  await hub.close(z, true);
});

test('보고 속 주소는 웹 주소만 눌리고, 나머지는 글자로만 보인다', async () => {
  const x = await p.rested();
  await p.say(x, '[눌러](javascript:alert(1)) <a href="javascript:alert(2)">x</a> [자료](data:text/html,x) https://ingstory.kr');
  await wait(() => card(x)?.report.includes('javascript') && row(x)?.state === 'idle', '보고');
  await go();
  await p.write(x);
  assert.deepEqual(await c.js(`[[...document.querySelectorAll('#ask-card a')].filter((l) => !/^https?:/.test(l.getAttribute('href'))).length, document.querySelectorAll('#ask-card a').length > 0]`), [0, true]);
  await hub.close(x, true);
});

test('요약하지 못했거나 그사이 일을 시작한 세션을 「물음도 도는 일도 없는 것」으로 닫지 않는다', async () => {
  const x = await p.claude(folder);
  hub.name(x, '못 읽은 세션');
  broken = true;
  await p.say(x, '요약하지 못할 보고');
  await wait(() => card(x)?.by === 'failed' && row(x)?.state === 'idle', '요약 실패');
  broken = false;
  const y = await p.rested(), z = await p.rested();
  hub.name(y, '쉬는 세션');
  // 다시 깨기로 한 세션은 쉬는 것처럼 보여도, 닫아 두시면 그때 깨지 못한다
  hub.name(z, '예약 둔 세션');
  await p.say(z, '예약 90');
  await wait(() => row(z)?.state === 'idle' && row(z)!.wakes.length === 1 && card(z)?.lane === '끝남', '예약을 검');
  await go();
  await sweep();
  await press('물음도 도는 일도', 'dialog');
  assert.deepEqual((await chosen()).filter((n) => /세션$/.test(n)), ['쉬는 세션']);
  assert.match(await c.js(`[...document.querySelectorAll('.sweep label')].find((l) => l.textContent.includes('예약 둔 세션')).querySelector('.warn').textContent`), /^예약 .*\d\d:\d\d$/);
  // 창 안쪽 빈 곳을 누르셔도 고르신 것이 사라지지 않는다
  const edge = await c.js(`(() => { const q = document.querySelector('dialog').getBoundingClientRect(); return [q.left + 9, q.top + q.height / 2]; })()`) as number[];
  await p.mouse('Pressed', edge);
  await p.mouse('Released', edge);
  assert.equal(await dialogs(), 1);
  await p.say(y, '오래 걸리는 운영 작업');
  await wait(() => row(y)?.state === 'working', '일하는 중');
  const n = (await chosen()).length;
  await press(`${n}개 닫기`, 'dialog');
  await c.until(`document.querySelector('#toast')?.textContent.includes('쉬는 세션') || document.querySelectorAll('dialog[open]').length`);
  await sleep(300);
  assert.ok(row(y), '일을 시작한 세션은 남는다');
  await c.js(`document.querySelectorAll('dialog').forEach((d) => d.close())`);
  s = row(s) ? s : await hub.open({ folder: join(p.home, 'projects/다라'), claude: false });
  await tab(z);
  await key('KeyW', 'meta');
  await c.until(`!!document.querySelector('dialog .facts')`);
  assert.match(await c.js(`document.querySelector('dialog .facts').textContent`), /^세션이 걸어 둔 예약 1개\(다음 .*\)\. 닫아 두신 동안에는 울리지 않고, 그사이 때가 지난 것은 되살리셔도 울리지 않습니다\.$/);
  assert.equal(await c.js(`document.querySelector('dialog .go').textContent`), '그대로 두기');
  await key('Escape');
  // 예약이 있다고만 적으면, 일하는 중인 줄 모르고 고르셔서 하던 일이 끊긴다
  await p.say(z, '깨우기 40');
  await wait(() => row(z)?.state === 'idle' && row(z)!.wakes.length === 2, '스스로 깨우기를 검');
  await p.say(z, '오래 걸리는 일');
  await wait(() => row(z)?.state === 'working', '일하는 중');
  await sweep();
  assert.match(await c.js(`[...document.querySelectorAll('.sweep label')].find((l) => l.textContent.includes('예약 둔 세션')).querySelector('.warn').textContent`), /^일하는 중 · 예약 .*\d\d:\d\d$/);
  await key('Escape');
  await key('KeyW', 'meta');
  await c.until(`!!document.querySelector('dialog .facts')`);
  assert.match(await c.js(`document.querySelector('dialog .facts').textContent`), /지금 일하는 중입니다.*세션이 걸어 둔 예약 1개.*스스로 깨어나 이어서 할 세션입니다\(.*\d\d:\d\d\)\. 닫으면 되살리셔도 깨어나지 않습니다\.$/);
  await key('Escape');
  for (const t of [x, y, z]) await hub.close(t, true);
});

test('앞 보고를 요약하지 못한 채 다음 일을 마친 세션은, 물음이 있었을 수 있다고 알리고 한꺼번에 닫지 않는다', async () => {
  const x = await p.claude(folder), reply = join(p.home, 'reply.txt'), Q = '크롤러를 운영에 배포할까요?';
  /** 경고와, 그 물음이 든 앞 보고의 원문이 카드에 함께 있는가 */
  const shows = (on: boolean) => c.until(`[...document.querySelectorAll('#drawer .card .warn')].some((w) => w.textContent.includes(${JSON.stringify(`「${Q}」`)})) === ${on} && [...document.querySelectorAll('#drawer .card .body')].some((b) => /^요약하지 못한 앞 보고/.test(b.textContent) && b.textContent.includes('그동안 이것을 합니다')) === ${on}`);
  hub.name(x, '지나온 세션');
  writeFileSync(reply, `${Q}\n\n그동안 이것을 합니다.\n- 하나\n- 둘\n- 셋`);
  broken = true;
  try {
    await p.say(x, '점검해 줘');
    await wait(() => card(x)?.by === 'failed' && row(x)?.state === 'idle', '요약 실패');
    // 알림에 깨어나 한 번 더 보고했는데 그것도 읽지 못했다
    appendFileSync(join(p.home, '.claude/projects/x', `${row(x)!.sid}.jsonl`), `${JSON.stringify({ timestamp: new Date().toISOString(), type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: '로그를 정리했습니다.' }] } })}\n`);
    await wait(async () => { await hub.latest(); return card(x)?.report === '로그를 정리했습니다.' && card(x)!.by === 'failed'; }, '둘째 보고');
    await go();
    await tab(x);
    await drawer(true);
    await shows(true);
    await drawer(false);
  } finally { broken = false; rmSync(reply); }
  await p.say(x, '다른 일부터 해 줘');
  await wait(() => card(x)?.by === 'model' && card(x)!.lane === '끝남' && row(x)?.state === 'idle', '다음 일을 마침');
  await go();
  await tab(x);
  await drawer(true);
  await shows(true);
  await drawer(false);
  await sweep();
  await press('물음도 도는 일도', 'dialog');
  assert.ok(!(await chosen()).includes('지나온 세션'));
  assert.equal(await c.js(`[...document.querySelectorAll('.sweep label')].find((l) => l.textContent.includes('지나온 세션')).querySelector('span').textContent`), '앞 보고 요약 못 함');
  await key('Escape');
  // 물음이 없는 카드라도 경고는 치우실 수 있다
  await tab(x);
  await drawer(true);
  await c.js(`(() => { const t = document.querySelector('#drawer .card .out textarea'); t.value = '이어서 로그도 봐 주세요'; t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await c.js(`(() => { const real = window.fetch; window.fetch = (u, o) => { if (String(u).endsWith('/put')) window.cleared = JSON.parse(o.body); return real(u, o); }; })()`);
  await press('이미 처리함', '#drawer .card');
  await wait(() => row(x)?.maybe === '', '경고가 치워짐');
  assert.deepEqual(await c.js('[window.cleared.ids, window.cleared.seen.length, window.cleared.stuck]'), [[], 2, false], '그려져 있던 것을 함께 보낸다');
  await shows(false);
  await c.until(`!document.querySelector('#drawer .card .warn') && [...document.querySelectorAll('#drawer .card button')].some((b) => b.textContent === '되돌리기')`);
  // 거기에 쓰시던 말은 남는다
  await drawer(false);
  await drawer(true);
  await c.until(`document.querySelector('#drawer .card .out textarea')?.value === '이어서 로그도 봐 주세요'`);
  await drawer(false);
  // 묻는 말이 보이지 않아도, 요약하지 못한 보고는 원문을 붙이고 닫지 않는다
  writeFileSync(reply, '### 크롤러 운영 배포\n밤 11시 이후에 냅니다.');
  broken = true;
  try {
    await p.say(x, '크롤러도 봐 줘');
    await wait(() => card(x)?.by === 'failed' && row(x)?.state === 'idle', '셋째 일도 요약 실패');
  } finally { broken = false; rmSync(reply); }
  await p.say(x, '넷째 일을 해 줘');
  await wait(() => card(x)?.by === 'model' && card(x)!.lane === '끝남' && row(x)?.state === 'idle', '넷째 일을 마침');
  await go();
  await tab(x);
  await drawer(true);
  await c.until(`document.querySelector('#drawer .card .warn')?.textContent.startsWith('앞 보고를 요약하지 못했습니다. 답할 것이 있는지') && [...document.querySelectorAll('#drawer .card .body')].some((b) => /^요약하지 못한 앞 보고/.test(b.textContent) && b.textContent.includes('밤 11시 이후에 냅니다'))`);
  await drawer(false);
  await sweep();
  await press('물음도 도는 일도', 'dialog');
  assert.ok(!(await chosen()).includes('지나온 세션'));
  await key('Escape');
  await hub.close(x, true);
});

test('셸에서 프로그램이 돌면 무엇인지 보이고, 닫기 전에 한 번만 묻는다', async () => {
  const x = await hub.open({ folder, claude: false });
  await wait(() => row(x), '셸');
  await p.terms.type(x, 'sleep 300\r');
  await wait(() => row(x)?.state === 'program', '도는 것을 알아봄', 10_000);
  await go();
  assert.equal(await c.js(`document.querySelector('.sess[data-term="${x}"] small').textContent`), 'sleep 300');
  await sweep();
  await press('물음도 도는 일도', 'dialog');
  assert.equal(await c.js(`[...document.querySelectorAll('.sweep label')].some((l) => l.textContent.includes('sleep 300') && l.querySelector('input').checked)`), false);
  await key('Escape');
  await tab(x);
  await key('KeyW', 'meta');
  await key('KeyW', 'meta');
  await c.until(`document.querySelectorAll('dialog[open]').length === 1`);
  await sleep(500);
  assert.deepEqual([await dialogs(), !!row(x)], [1, true]);
  await key('Escape');
  await hub.close(x, true);
});

test('끄시는 사이 목록이 바뀌어도 끌던 폴더가 놓으신 자리로 간다', async () => {
  for (const n of ['p1', 'p2', 'p3']) mkdirSync(join(p.home, 'projects', n));
  const ts: string[] = [];
  for (const n of ['p1', 'p2', 'p3']) ts.push(await hub.open({ folder: join(p.home, 'projects', n), claude: false }));
  await wait(() => ts.every(row), '셋');
  await go();
  const heads = () => c.js(`[...document.querySelectorAll('#sessions h2 span')].map((h) => h.textContent)`) as Promise<string[]>, spot = async (n: string, up: number) => { const [, y] = await p.spot(`section[data-folder$="${n}"] h2`); return [60, y + up]; };
  const was = await heads(), from = await spot('p2', 0);
  await p.mouse('Pressed', from);
  await p.mouse('Moved', [from[0], from[1] + 12]);
  await hub.close(ts[0], true);
  await wait(() => !row(ts[0]), 'p1 닫힘');
  await sleep(150);
  const to = await c.js(`(() => { const q = document.querySelector('section[data-folder$="p3"]').getBoundingClientRect(); return [60, q.bottom - 4]; })()`) as number[];
  await p.mouse('Moved', to);
  await p.mouse('Released', to);
  await wait(async () => (await heads()).join() === [...was.filter((n) => !/^p[123]$/.test(n)), 'p3', 'p2'].join(), '자리를 바꿈');
  for (const t of ts.slice(1)) await hub.close(t, true);
});

test('좁은 창에서도 단추가 잘리지 않고, 처음 여신 화면에 Claude 를 띄우는 길이 보인다', async () => {
  const deep = join(p.home, 'projects/ingstory-partners-admin-worktrees/feature-settlement-batch-refactoring-2026/packages/admin-web');
  mkdirSync(deep, { recursive: true });
  const x = await p.claude(deep);
  await p.say(x, '물어봐');
  await wait(() => card(x)?.items.length, '물음');
  await go(`/s/${x}`);
  await c.until(`!!document.querySelector('#head .asks')`);
  /** 화면 밖으로 잘려 누를 수 없는 단추 */
  const cut = () => c.js(`[...document.querySelectorAll('button')].filter((b) => b.checkVisibility()).filter((b) => { const q = b.getBoundingClientRect(); let r = innerWidth; for (let e = b.parentElement; e; e = e.parentElement) if (getComputedStyle(e).overflowX !== 'visible') r = Math.min(r, e.getBoundingClientRect().right); return q.width && q.right > r + 2; }).map((b) => b.textContent)`);
  for (const [w, h] of [[1000, 700], [520, 900], [1440, 900]]) { await p.size(w, h); await sleep(150); assert.deepEqual(await cut(), [], `폭 ${w}`); }
  for (const r of [...hub.view.rows]) await hub.close(r.term, true);
  await go();
  await c.until(`/열린 세션이 없습니다[\\s\\S]*새 Claude 세션/.test(document.body.innerText)`);
});

test('서버를 다시 켜도 보시던 터미널에 머문다', async () => {
  const { app } = await import('../src/server.ts'), { Hub } = await import('../src/hub.ts'), { Terms } = await import('../src/terms.ts'), port = Number(new URL(p.at()).port);
  s = await hub.open({ folder, claude: false });
  await wait(() => row(s), '셸');
  await go();
  const n = hub.view.rows.length;
  let h = hub, web = p.web;
  const down = () => { h.stop(); web.close(); web.server.closeAllConnections(); };
  try {
    for (let i = 0; i < 4; i++) {
      await tab(s);
      down();
      await sleep(200 + i * 350);
      h = new Hub(new Terms());
      web = app(port, h, p.token);
      await new Promise<void>((ok) => web.server.listen(port, '127.0.0.1', () => { h.start(); ok(); }));
      await c.until(`document.getElementById('alert').hidden && document.querySelectorAll('.sess').length === ${n}`);
      await sleep(200);
      assert.equal(await c.js('location.pathname'), `/s/${s}`);
    }
  } finally { down(); }
});

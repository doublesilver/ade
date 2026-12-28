// 봇 묶음을 진짜 크롬으로 눌러 본다: 만들고, 눌러 띄우고, 묻는 것이 결재함에 오르고, 오르카에서 옮겨 온다.
// BOT_SHOTS=<폴더> 를 주면 화면을 찍어 둔다
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { page, sleep } from './page.ts';

const p = await page(), { c, hub, wait, row, card, key, type, click, press, say, home } = p;
after(p.end);
const shot = async (name: string) => {
  if (!process.env.BOT_SHOTS) return;
  await sleep(300);
  writeFileSync(join(process.env.BOT_SHOTS, `${name}.png`), Buffer.from((await c.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
};
/** 왼쪽 목록을 묶음마다 [머리, 줄…] 로 */
const list = () => c.js(`[...document.querySelectorAll('#sessions section')].map((s) => [s.querySelector('h2 span').textContent, ...[...s.querySelectorAll('.sess b')].map((b) => b.textContent)])`) as Promise<string[][]>;
const has = (sel: string) => `!!document.querySelector(${JSON.stringify(sel)})`;
const click2 = (text: string, at: string) => c.js(`[...document.querySelectorAll(${JSON.stringify(at)})].find((b) => b.textContent.startsWith(${JSON.stringify(text)})).click()`);
const terminals = () => Object.keys(hub.tabs.terms).length;

test('봇 머리의 + 로 만들면 맨 위에 꺼진 줄이 생기고, 저절로 뜨지 않는다', async () => {
  const plain = await p.claude(p.folder);
  await c.until(has('#sessions .bots h2'));
  await click('#sessions .bots .plus');
  await shot('01-menu');
  await click2('새 봇 만들기', '.menu button');
  await c.until(has('dialog.newbot'));
  await click('.newbot input');
  await type('응석');
  await click('.newbot textarea');
  await type('은석님이 보내는 링크와 소식을 읽고 사실인지 확인해 알려 드리는 봇이다.');
  await shot('02-new');
  await press('만들기', 'dialog');
  await c.until(`!document.querySelector('dialog') && ${has('.sess.asleep')}`);
  assert.deepEqual(await list(), [['봇', '응석'], ['가나', row(plain)!.name]]);
  assert.equal(terminals(), 1);
  await shot('03-asleep');
  assert.deepEqual(c.errors, []);
});

test('봇 줄을 누르면 그 대화가 열리고, 봇은 폴더 묶음에 또 보이지 않는다. 물음은 결재함에 오른다', async () => {
  await click('.sess.asleep');
  const t = await wait(() => hub.view.rows.find((r) => r.bot === '응석' && r.state === 'idle')?.term, '봇이 뜸');
  await c.until(`location.pathname === '/s/${t}'`);
  assert.deepEqual((await list()).map((x) => [x[0], x.length]), [['봇', 2], ['가나', 2]]);
  await say(t, '물어봐');
  await wait(() => card(t)?.items.length === 2 && row(t)?.state === 'idle', '물음');
  await key('KeyI', 'meta');
  await c.until(`document.querySelectorAll('.bots .sess.wants').length === 1 && !!document.querySelector('#asks .entry')`);
  assert.equal(card(t)!.name, '응석');
  await shot('04-inbox');
  // 이름은 편지 주소라 바꾸지 않는다
  await click(`.sess[data-term="${t}"]`);
  await key('KeyR', 'meta');
  assert.equal(await c.js(has('dialog')), false);
  await shot('05-terminal');

  // Claude 가 꺼진 봇의 줄을 누르면 이어서 띄운다
  const sid = row(t)!.sid;
  await say(t, '/quit');
  await wait(() => ['shell', 'cut'].includes(row(t)!.state), '꺼짐');
  await click(`.sess[data-term="${t}"]`);
  await wait(() => row(t)?.state === 'idle' && row(t)!.sid === sid, '이어짐');
  assert.equal(terminals(), 2);

  // 닫으면 묻는 창에 봇의 말이 보이고, 줄은 꺼진 채로 남는다
  await key('KeyW', 'meta');
  await c.until(has('dialog'));
  assert.ok(await c.js(`document.querySelector('dialog').textContent.includes('왼쪽 「봇」에서 누르시면 이어집니다')`));
  await press('세션 닫기', 'dialog');
  await c.until(has('.sess.asleep'));
  assert.deepEqual(c.errors, []);
});

test('⌘K 에서 봇을 치면 나온다', async () => {
  await key('KeyK', 'meta');
  await c.until(has('dialog.palette input'));
  await type('봇');
  await c.until(`document.querySelectorAll('dialog .choices button').length >= 3`);
  const texts = await c.js(`[...document.querySelectorAll('dialog .choices b')].map((b) => b.textContent)`) as string[];
  for (const want of ['응석', '새 봇 만들기', '오르카에서 봇 옮겨 오기']) assert.ok(texts.includes(want), want);
  await shot('06-palette');
  await c.js(`document.querySelector('dialog').close()`);
});

test('오르카에서 옮겨 온다. 돌고 있는 봇은 까닭이 보이고 누를 수 없다', async () => {
  const make = (id: string, name: string, about: string) => {
    const d = join(home, '.orca/bots', id);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'bot.json'), JSON.stringify({ id, name, agent: 'claude' }));
    writeFileSync(join(d, 'SOUL.md'), `# ${name}\n\n${about}\n`);
    return d;
  };
  make('bot-1', 'ㅇㅅㅇ', '마무리를 챙기는 봇');
  const busy = make('bot-2', '🤖 로봇', '돌고 있는 봇'), reg = join(home, '.claude/sessions/1.json');
  writeFileSync(reg, JSON.stringify({ pid: process.pid, sessionId: 'x', cwd: busy, entrypoint: 'orca' }));
  await click('#sessions .bots .plus');
  await click2('오르카에서 봇 옮겨 오기', '.menu button');
  await c.until(`document.querySelectorAll('dialog .botline').length === 2`);
  assert.deepEqual(await c.js(`[...document.querySelectorAll('.botline button')].map((b) => b.disabled)`), [false, true]);
  assert.ok(await c.js(`document.querySelectorAll('.botline')[1].textContent.includes('지금 돌고 있습니다')`));
  await shot('07-bring');
  await click('.botline button:not(:disabled)');
  await c.until(`!document.querySelector('dialog') && document.querySelectorAll('.bots .sess').length === 2`);
  rmSync(reg);
  assert.deepEqual((await list())[0], ['봇', 'ㅇㅅㅇ', '응석']);
  await shot('08-brought');
  await p.size(1000, 700);
  await shot('09-small');
  assert.deepEqual(c.errors, []);
});

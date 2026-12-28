// 자동 처리 창. 켜시기 전에 무엇이 언제 도는지 사실대로 보인다
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { page } from './page.ts';

const p = await page(), { c, hub, wait } = p;
const make = (d: object) => hub.autos.make({ name: '', rule: '', prompt: '', check: '', args: '', folder: p.folder, ...d } as Parameters<typeof hub.autos.make>[0]);
const line = (name: string) => c.js(`[...document.querySelectorAll('#autos button')].find((x) => x.textContent.includes(${JSON.stringify(name)}))?.textContent ?? ''`) as Promise<string>;
const open = async (name: string) => {
  await c.js(`document.querySelector('dialog[open]')?.close(); [...document.querySelectorAll('#autos button')].find((x) => x.textContent.includes(${JSON.stringify(name)})).click()`);
  return await c.js(`document.querySelector('dialog[open]').innerText`) as string;
};

test('자동 처리 창: 언제 무엇이 도는지 보이고, 하지 않은 일을 했다고 하지 않는다', async () => {
  hub.autos.orca = () => true;
  const a = make({ name: '티켓 집기', rule: '*/5 * * * *', check: 'python3 next.py --ready', prompt: '티켓 하나를 집어 주세요' }), b = make({ name: '아침 확인', rule: '0 9 * * 1-5', prompt: '어제 비용을 봐 주세요' });
  delete hub.autos.all.find((x) => x.id === a.id)!.made; // 오르카에서 옮겨 온 것에는 만든 때가 없다
  await hub.autos.turn(b.id, true).catch(() => {});
  if (!hub.autos.all.find((x) => x.id === b.id)!.on) { hub.autos.orca = () => false; await hub.autos.turn(b.id, true); hub.autos.orca = () => true; }
  await hub.latest();
  await p.go();
  await wait(async () => (await line('티켓')) && (await line('아침')), '목록');
  assert.deepEqual([await line('티켓'), await line('아침')], ['티켓 집기꺼짐', '아침 확인켜짐']);

  const one = await open('티켓');
  assert.match(one, /5분마다 살피다가 할 일이 있으면 세션을 하나 띄워 맡깁니다\. 지금은 꺼져 있습니다\./);
  assert.match(one, /살피는 명령\s+python3 next\.py --ready\s+세션에 맡기는 말\s+티켓 하나를 집어 주세요/);
  assert.match(one, /켜시면 오르카에 걸린 같은 자동화를 끄고/);

  // 살피는 명령이 없고 여기서 만든 것: 살핀다고도, 이미 돌았다고도, 오르카를 끈다고도 하지 않는다
  const two = await open('아침');
  assert.match(two, /평일 09:00에 세션을 하나 띄워 맡깁니다\./);
  assert.doesNotMatch(two, /살피|마지막으로|오르카/);

  // 오르카를 지운 뒤에는 오르카 이야기를 하지 않는다
  hub.autos.orca = () => false;
  await hub.latest();
  await wait(async () => !/오르카/.test(await open('티켓')), '오르카 안내가 사라짐');
});

test('자동 처리 창: 지금 한 번 띄우면 그 세션으로 가고, 지우기는 한 번 더 여쭙는다', async () => {
  const a = hub.autos.all.find((x) => x.name === '아침 확인')!, there = () => hub.autos.all.some((x) => x.id === a.id), text = () => c.js(`document.querySelector('dialog[open]')?.innerText ?? ''`) as Promise<string>;
  await open('아침');
  await p.press('지금 한 번', 'dialog[open]');
  await wait(() => a.ran.length, '띄움');
  await c.until(`!document.querySelector('dialog[open]') && location.pathname === '/s/${a.ran[0].term}'`);
  assert.equal(hub.autos.runs(a.id)[0].trigger, 'manual');

  // 앞서 띄운 것이 일하는 동안은 까닭을 말하고 창을 그대로 둔다
  hub.autos.run = async () => { throw new Error('앞서 띄운 세션이 아직 일하고 있습니다'); };
  await open('아침');
  await p.press('지금 한 번', 'dialog[open]');
  await c.until(`document.querySelector('dialog[open]')?.innerText.includes('아직 일하고 있습니다') && [...document.querySelectorAll('dialog[open] button')].every((b) => !b.disabled)`);

  await p.press('지우기', 'dialog[open]');
  await c.until(`document.querySelector('dialog[open]')?.innerText.includes('지울까요?')`);
  assert.match(await text(), /「아침 확인」 자동 처리를 지울까요\?\s+맡기는 말과 살피는 명령이 함께 지워지고, 되살릴 수 없습니다\. 이미 띄운 세션은 그대로 남습니다\./);
  await p.key('Enter');
  await c.until(`!document.querySelector('dialog[open]')`);
  assert.ok(there(), 'Enter 는 「그대로 두기」 다');
  await open('아침');
  await p.press('지우기', 'dialog[open]');
  await c.until(`document.querySelector('dialog[open]')?.innerText.includes('지울까요?')`);
  await p.press('지우기', 'dialog[open]');
  await wait(() => !there(), '지움');
  await wait(async () => !(await line('아침')), '목록에서도 빠짐');
  assert.ok(hub.view.rows.some((r) => r.term === a.ran[0].term), '띄운 세션은 남는다');
});

test.after(() => p.end());

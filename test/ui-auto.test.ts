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

test.after(() => p.end());

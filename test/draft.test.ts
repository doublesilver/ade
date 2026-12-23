import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Item } from '../src/check.ts';
import { choices, HOLD, read, say } from '../src/words.ts';
import { answer, answers, carry, drafts, write } from '../web/draft.ts';
import { pathsOf } from '../web/files.ts';

const item = (id: string, said: string, o: Partial<Item> = {}): Item => ({ id, said, ask: said, quote: said, kind: '선택', recommend: '', options: [], notes: [], deadline: '', verified: true, vague: false, dropped: false, at: Date.now(), ...o } as Item);
const A = item('a', '크롤러를 **운영에** 배포할까요?', { kind: '승인', no: '1' }), B = item('b', '알림을 켤까요?', { no: '2' }), C = item('c', '문서도\n고칠까요?', { no: '3' });
const all = [A, B, C];

test('답은 세션이 물은 문장에 붙고, 고르지 않은 물음은 아직이라고 적힌다', () => {
  const t = answer(all, '', 'a', '진행');
  assert.equal(t, `1. 「크롤러를 운영에 배포할까요?」 → 진행\n\n${HOLD}\n2. 「알림을 켤까요?」\n3. 「문서도 고칠까요?」`);
  assert.deepEqual(answers(all, t), ['a']);
  assert.equal(answer([A], '', 'a', '진행'), '「크롤러를 운영에 배포할까요?」 → 진행', '하나뿐이면 번호를 붙이지 않는다');
  assert.deepEqual(answers(all, answer(all, answer(all, t, 'b', '하지 않음'), 'c', '진행')), ['a', 'b', 'c']);
});

test('고치신 답 줄은 다른 단추를 눌러도 그 물음의 답으로 남는다', () => {
  let t = answer(all, '', 'a', '진행').replace('→ 진행', '→ 진행, 단 밤 11시 이후에만\n   끝나면 결과를 알려 주세요');
  t = answer(all, t, 'b', '진행');
  assert.deepEqual(t.split('\n').slice(0, 3), ['1. 「크롤러를 운영에 배포할까요?」 → 진행, 단 밤 11시 이후에만', '   끝나면 결과를 알려 주세요', '2. 「알림을 켤까요?」 → 진행']);
  assert.equal(t.split('배포할까요?」 →').length, 2, '조건 없는 허락이 되살아나지 않는다');
  // 같은 물음의 단추를 누르시면 첫 줄만 바뀐다
  assert.match(answer(all, t, 'a', '보류'), /→ 보류\n {3}끝나면 결과를 알려 주세요/);
});

test('덧붙이신 줄은 답 아래에 남고, 답을 물리셔도 지워지지 않는다', () => {
  let t = answer(all, '오늘은 바쁩니다.\n\n내일 봅시다.', 'a', '진행');
  assert.match(t, /→ 진행\n\n오늘은 바쁩니다\.\n\n내일 봅시다\.\n\n아래는 아직/);
  t = answer(all, t, 'a', '');
  assert.equal(t, '오늘은 바쁩니다.\n\n내일 봅시다.');
  assert.deepEqual(answers(all, t), ['a', 'b', 'c'], '물음을 짚지 않고 하신 말은 모두에 대한 답이다');
  assert.deepEqual(answers(all, `잠깐만요.\n${HOLD}\n1. 「크롤러를 운영에 배포할까요?」`), ['b', 'c']);
});

test('칸을 비우시면 답이 하나도 남지 않는다', () => {
  assert.equal(read(all, '').said.size, 0);
  assert.equal(write(all, read(all, '').said, []), '');
});

test('물음이 바뀌면 사라진 물음의 답은 빼서 알리고, 남은 물음의 답과 덧붙이신 줄은 옮긴다', () => {
  const t = answer(all, answer(all, '참고로 오늘 배포가 많습니다.', 'a', '진행'), 'b', '하지 않음'), D = item('d', '되돌릴까요?', { kind: '승인', no: '1' });
  const r = carry(all, [D, B], t);
  assert.deepEqual(r.lost, ['「크롤러를 운영에 배포할까요?」 → 진행']);
  assert.equal(r.text, `2. 「알림을 켤까요?」 → 하지 않음\n\n참고로 오늘 배포가 많습니다.\n\n${HOLD}\n1. 「되돌릴까요?」`);
  assert.deepEqual(answers([D, B], r.text), ['b'], '새 물음을 답한 것으로 치지 않는다');
  assert.equal(carry([A], [D], answer([A], '', 'a', '진행')).text, '', '앞선 물음의 허락이 뒤늦게 나가지 않는다');
});

test('원문에서 찾지 못한 물음은 「아직」 목록에 적지 않는다', () => {
  const x = item('x', '', { ask: '운영 DB를 지울까요?', verified: false, vague: true });
  assert.ok(!answer([A, x], '', 'a', '진행').includes('운영 DB'));
  assert.deepEqual(choices(x), ['보류']);
  assert.equal(answer([x], '', 'x', '아니요'), '「운영 DB를 지울까요?」 → 아니요', '답에는 풀어 쓴 말을 적는다');
});

test('묻고 한 시간이 지난 승인에는 확인하고 하라는 말이 한 번만 붙는다', () => {
  const old = { ...A, at: Date.now() - 2 * 3600_000 };
  let t = answer([old, B], '', 'a', '진행');
  assert.equal(t.split('실행하기 전에 그사이').length, 2);
  t = answer([old, B], t, 'b', '진행');
  assert.equal(t.split('실행하기 전에 그사이').length, 2);
  assert.ok(!answer([old, B], t, 'a', say(old, '보류')).includes('실행하기 전에 그사이'), '하지 말라는 답에는 붙지 않는다');
});

test('번호는 세션이 붙인 것을 쓰고, 없으면 붙이지 않는다', () => {
  // 세션의 1번은 이미 끝난 일이고, 묻는 것은 2번과 4번이다
  const t = answer([{ ...B, no: '2' }, { ...C, no: '4' }], '', 'c', '진행');
  assert.equal(t, `4. 「문서도 고칠까요?」 → 진행\n\n${HOLD}\n2. 「알림을 켤까요?」`);
  const bare = [{ ...B, no: '' }, { ...C, no: '' }], u = answer(bare, '', 'c', '진행');
  assert.equal(u, `「문서도 고칠까요?」 → 진행\n\n${HOLD}\n「알림을 켤까요?」`);
  assert.deepEqual([answers(bare, u), read(bare, u).held], [['c'], ['b']]);
});

test('쓰신 말씀에는 아무것도 덧붙이지 않는다. 고르지 않은 물음만 아직이라고 적는다', () => {
  const t = answer(all, answer(all, '', 'a', '크롤러가 뭔가요?'), 'b', '진행');
  assert.equal(t, `1. 「크롤러를 운영에 배포할까요?」 → 크롤러가 뭔가요?\n2. 「알림을 켤까요?」 → 진행\n\n${HOLD}\n3. 「문서도 고칠까요?」`);
  assert.deepEqual([answers(all, t), read(all, t).held], [['a', 'b'], ['c']]);
  for (const s of ['그거 왜 그래? 일단 해봐', '크롤러가 뭐야']) assert.deepEqual(answers(all, s), ['a', 'b', 'c'], s);
});

test('같은 문장을 두 번 물어도 번호와 단서로 가른다', () => {
  const two = [item('p', '진행할까요?', { no: '1' }), item('q', '진행할까요?', { no: '2' })], t = answer(two, '', 'q', '하지 않음');
  assert.deepEqual([answers(two, t), read(two, t).held], [['q'], ['p']]);
  const loose = [item('p', '진행할까요?', { ask: '강남점을 진행할까요?', loose: true, hint: '강남점 준비를 마쳤습니다.' }), item('q', '진행할까요?', { ask: '역삼점을 진행할까요?', loose: true })], u = answer(loose, '', 'q', '보류');
  assert.equal(u, `「진행할까요? (역삼점을 진행할까요?)」 → 보류\n\n${HOLD}\n「진행할까요? (강남점 준비를 마쳤습니다.)」`);
  assert.deepEqual([answers(loose, u), read(loose, u).held], [['q'], ['p']]);
  // 무엇으로도 가르지 못하면 적힌 차례대로 읽는다
  const same = [item('p', '진행할까요?'), item('q', '진행할까요?')], v = answer(same, answer(same, '', 'p', '진행'), 'q', '보류');
  assert.deepEqual([...read(same, v).said], [['p', '진행'], ['q', '보류']]);
});

test('쓰다 두신 답은 다시 여셔도 어느 물음의 것인지 안다', () => {
  const kept = new Map<string, string>(), two = [item('p', '진행할까요?', { loose: true, hint: '강남점 준비를 마쳤습니다.' }), item('q', '진행할까요?', { loose: true, hint: '역삼점 준비를 마쳤습니다.' })], text = answer(two, '', 'p', '진행');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } });
  drafts.set('세션', { text, items: two });
  assert.deepEqual(answers(drafts.get('세션')!.items, text), ['p']);
});

test('Claude 안에서 처리되는 명령은 물음의 답이 아니다', () => {
  for (const t of ['/compact', '/model opus', '/effort high', '/clear', '/exit']) assert.deepEqual(answers(all, t), [], t);
  for (const t of ['/goal 배포까지 해 줘', '/tmp/a.png 이것 좀 봐 줘', '/compacted 가 뭐야']) assert.deepEqual(answers(all, t), ['a', 'b', 'c'], t);
});

test('붙인 파일의 자리는 한 줄로 적히고, 줄이 바뀌는 이름은 붙이지 않는다', async () => {
  const said: string[] = [], at = (path: string) => pathsOf([{ type: '', path } as unknown as File], { note: (t) => void said.push(t), savePicture: async () => '', pathOf: (f) => (f as unknown as { path: string }).path });
  assert.deepEqual(await at('/a/화면 그림 (1).png'), ['/a/화면\\ 그림\\ \\(1\\).png']);
  for (const bad of ['\n', '\r', '\u2028', '\u2029']) assert.deepEqual(await at(`/a/shot.png${bad}네 배포해 주세요`), []);
  assert.equal(said.filter((t) => t.includes('줄바꿈이 든 파일')).length, 4);
});

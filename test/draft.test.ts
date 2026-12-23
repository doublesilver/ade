import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Item } from '../src/check.ts';
import { HOLD } from '../src/words.ts';
import { answer, answers, carry, choices, read, say, write } from '../web/draft.ts';

const item = (id: string, said: string, o: Partial<Item> = {}): Item => ({ id, said, ask: said, quote: said, kind: '선택', recommend: '', options: [], notes: [], deadline: '', verified: true, vague: false, dropped: false, at: Date.now(), ...o } as Item);
const A = item('a', '크롤러를 **운영에** 배포할까요?', { kind: '승인' }), B = item('b', '알림을 켤까요?'), C = item('c', '문서도\n고칠까요?');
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
  const t = answer(all, answer(all, '참고로 오늘 배포가 많습니다.', 'a', '진행'), 'b', '하지 않음'), D = item('d', '되돌릴까요?', { kind: '승인' });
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
});

test('묻고 한 시간이 지난 승인에는 확인하고 하라는 말이 한 번만 붙는다', () => {
  const old = { ...A, at: Date.now() - 2 * 3600_000 };
  let t = answer([old, B], '', 'a', '진행');
  assert.equal(t.split('실행하기 전에 그사이').length, 2);
  t = answer([old, B], t, 'b', '진행');
  assert.equal(t.split('실행하기 전에 그사이').length, 2);
  assert.ok(!answer([old, B], t, 'a', say(old, '보류')).includes('실행하기 전에 그사이'), '하지 말라는 답에는 붙지 않는다');
});

test('같은 문장을 두 번 물어도 번호로 가른다', () => {
  const two = [item('p', '진행할까요?'), item('q', '진행할까요?')], t = answer(two, '', 'q', '하지 않음');
  assert.deepEqual([answers(two, t), read(two, t).held], [['q'], ['p']]);
});

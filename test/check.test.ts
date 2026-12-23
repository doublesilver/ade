import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOLD, inSource, knownOption, leftovers, missed, picked, settle, settleAll, spots } from '../src/check.ts';
import { LEAD } from '../src/words.ts';
import type { RawItem } from '../src/judge.ts';

const raw = (o: Partial<RawItem>): RawItem => ({ ask: '물음', quote: '', kind: '승인', recommend: '', options: [], notes: [], deadline: '', ...o });
const at = (...texts: string[]) => texts.map((text, i) => ({ at: i + 1, text }));

test('근거는 물음이 적힌 줄 전체라 옆에 붙은 조건이 함께 보인다', () => {
  const src = '정해 주실 것\n1. **크롤러도 배포할까요?** 23시 이후 2개 매장만 합니다.\n2. 다른 일';
  const line = (q: string, s: string) => spots(q, at(s))[0]?.line;
  assert.equal(line('크롤러도 배포할까요?', src), '**크롤러도 배포할까요?** 23시 이후 2개 매장만 합니다.');
  assert.equal(line('없는 문장입니다', src), undefined);
  assert.equal(line('콘솔을 닫을까요?', '| 1 | 콘솔을 닫을까요? | 오늘 |'), '1 · 콘솔을 닫을까요? · 오늘');
});

test('원문에 없는 근거 문장은 걸러지고, 단추 하나로 허락하지 못하게 한다', () => {
  assert.ok(inSource('운영에 배포할까요?', '**남은 결정:** `운영에` 배포할까요?'));
  assert.ok(!inSource('DB를 지워도 될까요?', '운영에 배포할까요?'));
  assert.ok(!inSource('네', '네'));
  const i = settle(raw({ quote: 'DB를 지워도 될까요?' }), at('운영에 배포할까요?'), [])!;
  assert.deepEqual([i.verified, i.vague], [false, true]);
});

test('조건이 바뀌어 다시 물었으면 가장 최근 문장을 근거로 쓴다', () => {
  const i = settle(raw({ quote: '운영에 배포할까요?' }), at('운영에 배포할까요? 오늘 23시 이후 전 매장에 냅니다.', '운영에 배포할까요? 지금 2개 매장에만 냅니다.'), [])!;
  assert.deepEqual([i.quote, i.at], ['운영에 배포할까요? 지금 2개 매장에만 냅니다.', 2]);
});

test('이미 했는지를 묻는 말을 해도 되는지로 바꾸지 못한다', () => {
  const i = settle(raw({ ask: '이머니 송금을 진행해도 될까요?', quote: '이미 송금하셨는지 알려 주십시오.', options: ['송금한다'] }), at('**이머니 639,200원:** 이미 송금하셨는지 알려 주십시오.'), [])!;
  assert.deepEqual([i.kind, i.ask, i.options], ['손', '이미 송금하셨는지 알려 주십시오.', []]);
});

test('줄임말만 남은 허락 물음에는 단추를 주지 않는다', () => {
  const i = settle(raw({ quote: '이머니 639,200원 송금 여부는 그대로 남아 있습니다.' }), at('이머니 639,200원 송금 여부는 그대로 남아 있습니다.'), [])!;
  assert.equal(i.vague, true);
});

test('앞 보고에만 있는 물음은 뒤에서 다시 말했을 때만 살아 있다', () => {
  const before = at('이머니 639,200원은 이미 송금하셨는지 알려 주십시오.'), q = raw({ quote: '이머니 639,200원은 이미 송금하셨는지 알려 주십시오.' });
  assert.equal(settle(q, at('이머니 639,200원 송금 여부는 확인을 기다립니다.'), before)?.verified, true);
  assert.equal(settle(q, at('새 화면을 만들었습니다.'), before), null);
});

test('원문에 없는 선택지·추천·조건·기한은 버린다', () => {
  const src = '1. 콘솔 DB를 닫을까요? 옛 주소를 새 콘솔로 넘긴 뒤 닫겠습니다.\n2. 14일로 할까요, 7일로 할까요? 14일을 추천합니다. 내일까지 정해 주세요.\n먼저 대표님께 알려야 합니다.';
  const a = settle(raw({ quote: '콘솔 DB를 닫을까요?', options: ['주소를 넘긴 뒤 닫기', '지금 바로 닫기'], recommend: '콘솔 DB를 닫는 것이 좋습니다', notes: ['지어낸 조건입니다'], deadline: '2026-12-24' }), at(src), [])!;
  assert.deepEqual([a.options, a.dropped, a.recommend, a.notes, a.deadline], [['주소를 넘긴 뒤 닫기'], true, '', [], ''], '2번에 적힌 기한을 1번에 붙이지 않는다');
  const b = settle(raw({ quote: '14일로 할까요, 7일로 할까요?', kind: '선택', options: ['14일', '7일'], recommend: '14일을 추천합니다.', notes: ['먼저 대표님께 알려야 합니다.'], deadline: '2026-12-24' }), at(src), [])!;
  assert.deepEqual([b.options, b.recommend, b.notes, b.deadline], [['14일', '7일'], '14일을 추천합니다.', ['먼저 대표님께 알려야 합니다.'], '2026-12-24']);
});

test('선택지는 활용이 달라도 같은 말로 본다', () => {
  for (const [o, src] of [['켠다', '지금 켤까요?'], ['주소를 넘긴 뒤 닫기', '옛 주소를 넘긴 뒤 닫겠습니다'], ['둘 다 지우기', '둘 다 지울까요?']]) assert.ok(knownOption(o, src), o);
  assert.ok(!knownOption('송금한다', '이미 보내셨는지 알려 주세요'));
  assert.ok(!knownOption('7일', '17일로 할까요?') && !knownOption('4시', '23시와 14시') && knownOption('7일', '14일, 7일 가운데'), '숫자는 통째로 맞아야 한다');
  assert.equal(spots('가를 정말 할까요?', at('제목\n1. 가를 정말 할까요?\n   딸린 줄\n2. 나'))[0].block, '제목\n1. 가를 정말 할까요?\n   딸린 줄');
});

test('한 줄에 물음이 둘이면 답에 붙는 문장이 서로 다르다', () => {
  const src = '크롤러를 운영에 배포할까요? 옛 고객 사진도 지금 삭제할까요?';
  const [a, b] = settleAll([raw({ quote: '크롤러를 운영에 배포할까요?' }), raw({ quote: '옛 고객 사진도 지금 삭제할까요?' })], at(src), []);
  assert.deepEqual([a.quote, b.quote], [src, src], '근거로는 줄 전체를 보인다');
  assert.deepEqual([a.said, b.said, a.vague, b.vague], ['크롤러를 운영에 배포할까요?', '옛 고객 사진도 지금 삭제할까요?', false, false]);
  assert.notEqual(a.id, b.id);
});

test('문장까지 같아 가를 수 없는 물음은 단추로 허락하지 못한다', () => {
  const two = settleAll([raw({ quote: '진행해도 될까요?', ask: '배포할까요?' }), raw({ quote: '진행해도 될까요?', ask: '지울까요?' })], at('둘 다 준비됐습니다. 진행해도 될까요?'), []);
  assert.deepEqual(two.map((i) => i.vague), [true, true]);
  assert.notEqual(two[0].id, two[1].id);
});

test('같은 말로 끝난 두 보고 가운데 묻는 일이 적힌 쪽을 고르고, 모르겠으면 허락 단추를 뺀다', () => {
  const rs = at('크롤러 준비가 끝났습니다. 진행할까요?', '옛 DB 정리 준비가 끝났습니다. 진행할까요?');
  const a = settle(raw({ quote: '진행할까요?', ask: '크롤러를 배포할까요?' }), rs, [])!;
  assert.deepEqual([a.quote, a.at, a.vague], ['크롤러 준비가 끝났습니다. 진행할까요?', 1, false]);
  assert.equal(settle(raw({ quote: '진행할까요?', ask: '그것을 진행할까요?' }), rs, [])!.vague, true);
});

test('「했는지」가 들어 있어도 허락을 묻는 말이면 그대로 둔다', () => {
  for (const q of ['왜 실패했는지 더 파 볼까요?', '금액이 맞는지 제가 한 번 더 대조할까요?', '이미 보냈는지 확인해 볼까요?']) assert.equal(settle(raw({ quote: q }), at(q), [])!.kind, '승인', q);
  for (const q of ['이미 송금하셨는지 알려 주십시오.', '주소가 맞는지 확인해 주세요.']) assert.equal(settle(raw({ quote: q }), at(q), [])!.kind, '손', q);
});

test('뒤 보고에서 같은 말로 다시 물으면 다른 물음이다', () => {
  const q = raw({ quote: '운영에 배포할까요?' });
  assert.notEqual(settleAll([q], at('운영에 배포할까요?'), [])[0].id, settleAll([q], at('1차를 마쳤습니다.', '운영에 배포할까요?'), [])[0].id);
});

test('일부에만 답하셨으면 남은 물음을 잃지 않는다', () => {
  const asked = at('1. 크롤러를 운영에 배포할까요?\n2. 문구를 바꿀까요?');
  const mine = `2. 「문구를 바꿀까요?」 → 진행\n\n${HOLD}\n1. 「크롤러를 운영에 배포할까요?」`;
  const said = (...h: string[]) => leftovers(at(...h), asked).map((i) => i.said);
  assert.deepEqual(said(mine), ['크롤러를 운영에 배포할까요?']);
  assert.deepEqual(said(mine, '고마워'), ['크롤러를 운영에 배포할까요?'], '다른 말을 하셔도 남는다');
  assert.deepEqual(said(mine, '「크롤러를 운영에 배포할까요?」 → 진행'), [], '답하시면 사라진다');
  assert.deepEqual(said('2번은 바꿔'), ['크롤러를 운영에 배포할까요?']);
  for (const h of ['ㄱㄱ', '2번만 해', '1번은 하고 나머지는 됐어', '1번 2번 다 해']) assert.deepEqual(said(h), [], h);
});

test('「1, 2번」처럼 묶어 답하신 번호를 낱낱이 센다', () => {
  const of = (s: string) => [...picked(s)].join();
  assert.deepEqual(['1, 2번 진행해 주세요', '1,2,3번 진행', '1·2·3번', '1~3번', '1번부터 3번까지', '1번에서 3번까지', '3번까지', '1번과 3번', '2번은 바꿔', '1번이랑 2번이랑 4번'].map(of), ['1,2', '1,2,3', '1,2,3', '1,2,3', '1,2,3', '1,2,3', '3,1,2', '1,3', '2', '1,2,4']);
  assert.deepEqual(['참고로 2번 매장은 휴무입니다', '3번째 줄', '오늘 2시에 합시다', '2026-12-23 에'].map(of), ['', '', '', '']);
  const asked = at('1. 크롤러를 운영에 배포할까요?\n2. 문구를 바꿀까요?\n3. 알림을 켤까요?');
  for (const h of ['1, 2, 3번 진행해 주세요', '1~3번 진행', '3번까지 진행해 주세요', '참고로 2번 매장은 휴무입니다']) assert.deepEqual(leftovers(at(h), asked).map((i) => i.said), [], h);
  assert.deepEqual(leftovers(at('1, 3번 진행'), asked).map((i) => i.said), ['문구를 바꿀까요?']);
});

test('물음의 번호는 세션이 마지막 보고에서 붙인 것이다', () => {
  const nos = (src: string[], ...qs: string[]) => settleAll(qs.map((quote) => raw({ quote })), at(...src), []).map((i) => i.no);
  const two = ['수집기를 운영에 배포할까요?', '오래된 기록을 지울까요?'];
  assert.deepEqual(nos([`1. 로그 정리는 끝났습니다\n2. **${two[0]}**\n   새벽이 좋습니다\n3. ${two[1]}`], ...two), ['2', '3']);
  assert.deepEqual(nos([`### 1) 수집기\n${two[0]}\n\n### 2) 기록\n${two[1]}`], ...two), ['1', '2'], '번호가 제목에 붙은 보고');
  assert.deepEqual(nos([`| 1 | 수집기 | ${two[0]} |\n| 2 | 기록 | ${two[1]} |`], ...two), ['1', '2'], '표');
  assert.deepEqual(nos([`${two[0]}\n\n${two[1]}`], ...two), ['', '']);
  // 앞 보고의 번호와, 두 목록에 겹친 번호로는 가리킬 수 없다
  assert.deepEqual(nos([`1. ${two[0]}`, `다 했습니다.\n1. ${two[1]}`], ...two), ['', '1']);
  assert.deepEqual(nos([`1. ${two[0]}\n\n## 기록\n1. ${two[1]}`], ...two), ['', '']);
  assert.deepEqual(nos(['가 매장: 진행할까요?\n나 매장도 봤습니다.\n진행할까요?'], '진행할까요?', '진행할까요?').length, 2);
});

test('짧은 물음은 원문의 한 문장과 통째로 같을 때만 찾은 것으로 본다', () => {
  for (const q of ['지울까요?', '올릴까요?', '켤까요?']) assert.equal(settle(raw({ quote: q }), at(`옛 로그 106개를 찾았습니다.\n\n**${q}**`), [])!.verified, true, q);
  assert.ok(inSource('지울까요?', '1. 준비가 끝났습니다. 지울까요? 27GB입니다.'));
  assert.ok(!inSource('지울까요?', '옛 로그를 지울까요?') && !inSource('네.', '네.'));
});

test('추천은 이 물음에 대한 것만 받는다', () => {
  const of = (src: string, quote: string, recommend: string) => settle(raw({ quote, recommend }), at(src), [])!.recommend;
  const two = '1. 콘솔 DB를 지금 닫을까요?\n2. 보관 기간은 14일로 할까요? 14일을 추천합니다.';
  assert.deepEqual([of(two, '콘솔 DB를 지금 닫을까요?', '14일을 추천합니다.'), of(two, '보관 기간은 14일로 할까요?', '14일을 추천합니다.')], ['', '14일을 추천합니다.']);
  assert.equal(of('1. 문구는 그대로 둘까요? 그대로 두기를 권합니다.\n\n마지막으로 운영에 배포할까요?', '마지막으로 운영에 배포할까요?', '그대로 두기를 권합니다.'), '');
  assert.equal(of('1. 바로 켜기\n2. 내일 켜기(추천합니다)\n\n어느 쪽으로 할까요?', '어느 쪽으로 할까요?', '내일 켜기(추천합니다)'), '내일 켜기(추천합니다)', '번호로 늘어놓은 선택지');
  assert.equal(of('1. 가 매장을 켤까요?\n2. 나 매장을 켤까요?\n\n둘 다 켜는 쪽을 추천합니다.', '가 매장을 켤까요?', '둘 다 켜는 쪽을 추천합니다.'), '둘 다 켜는 쪽을 추천합니다.', '목록이 끝난 뒤의 말');
  assert.equal(of('### 1. 콘솔\n\n콘솔 DB를 닫을까요?\n\n닫는 것을 추천합니다.\n\n### 2. 기간', '콘솔 DB를 닫을까요?', '닫는 것을 추천합니다.'), '닫는 것을 추천합니다.');
  assert.equal(settle(raw({ quote: '운영에 배포할까요?', recommend: '배포를 권합니다.' }), at('배포를 권합니다.', '운영에 배포할까요?'), [])!.recommend, '', '다른 보고의 추천');
});

test('물음 속의 「」와 여러 줄 답이 있어도 미룬 물음을 통째로 읽는다', () => {
  const q = '「크롤러」 스위치를 운영에 켤까요?', arrow = '「초록」 → 「파랑」으로 바꿀까요?', src = at(`1. ${q}\n2. 문구를 바꿀까요?\n3. ${arrow}`);
  const first = `2. 「문구를 바꿀까요?」 → 이렇게 해 주세요\n첫 줄은 그대로\n둘째 줄은 「새 글」로\n\n그리고 표도 고쳐 줘\n\n${HOLD}\n1. 「${q}」\n3. 「${arrow}」`;
  const said = (...h: string[]) => leftovers(at(...h), src).map((i) => [i.said, i.verified, i.vague]);
  assert.deepEqual(said(first), [[q, true, false], [arrow, true, false]]);
  assert.deepEqual(said(`${LEAD}<pasted_content id="3">\n${first}\n</pasted_content id="3">`), [[q, true, false], [arrow, true, false]]);
  assert.deepEqual(said(first, `1. 「${q}」 → 진행\n2. 「${arrow}」 → 하지 않음`), []);
  assert.deepEqual(said(first, `「${q}」 → 진행`), [[arrow, true, false]]);
});

test('앞 보고에 없는 문장은 미뤄 두셔도 단추로 허락하지 못한다', () => {
  const hold = `1. 「문구를 바꿀까요?」 → 진행\n\n${HOLD}\n2. 「운영 DB를 지울까요?」`;
  const [i] = leftovers(at(hold), at('옛 로그 정리를 마쳤습니다.\n문구를 바꿀까요?'));
  assert.deepEqual([i.said, i.verified, i.vague], ['운영 DB를 지울까요?', false, true]);
  assert.equal(leftovers(at(hold), [], at('운영 DB를 지울까요?'))[0].verified, true, '오래전 보고라도 남겨 둔 것에 있으면 찾은 것이다');
});

test('모델이 놓친 물음을 마지막 보고의 끝에서 찾는다', () => {
  const of = (text: string) => missed({ at: 7, text }).map((i) => i.said);
  assert.deepEqual(of('정리를 마쳤습니다.\n\n**운영에 배포할까요?**'), ['**운영에 배포할까요?**']);
  assert.deepEqual(of('**남은 결정: 크롤러도 배포할까요?** 배포를 권합니다.\n"크롤러도 해"라고 답해 주시면 시작하겠습니다.'), ['**남은 결정: 크롤러도 배포할까요?** 배포를 권합니다.']);
  assert.deepEqual(missed({ at: 7, text: '지울까요?' }).map((i) => [i.verified, i.vague, i.at]), [[true, false, 7]]);
  for (const t of ['더 필요하신 것이 있을까요?', '다른 궁금한 점 있으신가요?', '도와드릴까요?', '운영에 배포할까요?\n\n네, 배포했습니다.\n시험도 통과했습니다.\n기록을 남겼습니다.', '「운영에 배포할까요?」라는 물음에 답하셨습니다.', '보낼 답장\n> 언제 가능하실까요?', '팀장님, 번호는 접수됐나요?', '화면을 캡처해 이 상담창에 올려 주시겠어요?', '| 배포할까요? | 네 |'])
    assert.deepEqual(of(t), [], t);
});

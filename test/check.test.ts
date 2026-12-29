import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apart, inSource, knownOption, missed, posed, retold, sameAsk, settle, settleAll, sift, spots, type Item } from '../src/check.ts';
import { asked, HOLD, LEAD } from '../src/words.ts';
import { answer } from '../web/draft.ts';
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
  const i = settle(raw({ ask: '이머니 송금을 진행해도 될까요?', quote: '이미 송금하셨는지 알려 주십시오.', options: ['송금한다'] }), at('**이머니 123,400원:** 이미 송금하셨는지 알려 주십시오.'), [])!;
  assert.deepEqual([i.kind, i.ask, i.options], ['손', '이미 송금하셨는지 알려 주십시오.', []]);
});

test('줄임말만 남은 허락 물음에는 단추를 주지 않는다', () => {
  const i = settle(raw({ quote: '이머니 123,400원 송금 여부는 그대로 남아 있습니다.' }), at('이머니 123,400원 송금 여부는 그대로 남아 있습니다.'), [])!;
  assert.equal(i.vague, true);
});

test('앞 보고에만 있는 물음은 뒤에서 다시 말했을 때만 살아 있다', () => {
  const before = at('이머니 123,400원은 이미 송금하셨는지 알려 주십시오.'), q = raw({ quote: '이머니 123,400원은 이미 송금하셨는지 알려 주십시오.' });
  assert.equal(settle(q, at('이머니 123,400원 송금 여부는 확인을 기다립니다.'), before)?.verified, true);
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

/** 물음마다 어떻게 됐는지: 정하심(shut), 정하지 않으심(held), 읽어 보아야 앎(ask) */
const fate = (items: ReturnType<typeof settleAll>, ...texts: string[]) => { const { held, ask } = sift(items, texts); return items.map((i) => (held.includes(i) ? 'held' : ask.includes(i) ? 'ask' : 'shut')).join(); };
const three = settleAll(['크롤러를 운영에 배포할까요?', '문구를 바꿀까요?', '알림을 켤까요?'].map((quote) => raw({ quote })), at('1. 크롤러를 운영에 배포할까요?\n2. 문구를 바꿀까요?\n3. 알림을 켤까요?'), []);

test('단추로 고르신 것은 정하신 것이고, 아직이라고 적힌 것은 아니며, 말로 하신 것은 읽어 보아야 안다', () => {
  const mine = `2. 「문구를 바꿀까요?」 → 진행\n\n${HOLD}\n1. 「크롤러를 운영에 배포할까요?」\n3. 「알림을 켤까요?」`;
  assert.equal(fate(three, mine), 'held,shut,held');
  assert.equal(fate(three, `${LEAD}<pasted_content id="3">\n${mine}\n</pasted_content id="3">`), 'held,shut,held', '붙여 넣은 표시가 있어도 같다');
  assert.equal(fate(three, `${LEAD}[Image #1] [Image #2] ${mine}`), 'held,shut,held', '그림은 맨 앞으로 옮겨 적힌다');
  assert.equal(fate(three, mine, '1번도 해 줘'), 'ask,shut,ask', '뒤에 하신 말씀으로 정하셨을 수 있다');
  assert.equal(fate(three, '1번도 해 줘', mine), 'held,shut,held');
  assert.equal(fate(three, mine.replace(HOLD, `나머지도 알아서 해 줘\n\n${HOLD}`)), 'ask,shut,ask', '덧붙이신 말로 정하셨을 수 있다');
  for (const t of ['ㄱㄱ', '크롤러가 뭐야', '2번 서버 재시작은 하지 마']) assert.equal(fate(three, t), 'ask,ask,ask', t);
  // 직접 쓰신 답은 되물으신 것일 수 있다
  assert.equal(fate(three, mine.replace('→ 진행', '→ 어떤 문구요?')), 'held,ask,held');
  assert.equal(fate(three, mine.replace('→ 진행', '→ 진행\n   단, 밤 11시 이후에만')), 'held,ask,held');
  assert.equal(fate(three, mine.replace('→ 진행', '→ 보류. 진행하지 말고 기다려 주세요.')), 'held,shut,held');
});

test('앞 보고의 물음으로 보고 앞말을 붙여 답하셨어도, 그 물음의 답인 줄 안다', () => {
  const [i] = settleAll([raw({ ask: '크롤러 알림을 5분 간격으로 켤까요?', quote: '이대로 진행할까요?' })], at('크롤러 알림을 5분 간격으로 켜려고 합니다.\n이대로 진행할까요?'), []), sent = answer([{ ...i, loose: true }], '', i.id, '진행');
  assert.match(sent, /이대로 진행할까요\? \(크롤러 알림을/);
  assert.equal(fate([i], sent), 'shut');
});

test('물음 속의 「」와 → 가 있어도 어느 물음에 답하셨는지 안다', () => {
  const q = '「크롤러」 스위치를 운영에 켤까요?', arrow = '「초록」 → 「파랑」으로 바꿀까요?', two = settleAll([raw({ quote: q }), raw({ quote: arrow })], at(`1. ${q}\n2. ${arrow}`), []);
  assert.equal(fate(two, `2. 「${arrow}」 → 하지 않음\n\n${HOLD}\n1. 「${q}」`), 'held,shut');
  assert.equal(fate(two, `1. 「${q}」 → 진행\n2. 「${arrow}」 → 진행`), 'shut,shut');
});

test('답에 덧붙이는 단서는 모델의 말이 아니라 세션이 쓴 문장이다', () => {
  const go = '이대로 진행할까요?', of = (ask: string, src: string) => settleAll([raw({ ask, quote: go })], at(src), [])[0].hint, ready = '강남점 키오스크 교체 준비를 마쳤습니다.', q = '강남점 키오스크를 교체할까요?';
  assert.equal(of(q, `${ready}\n두 대입니다.\n${go}`), ready);
  assert.equal(of(q, `## 한 일\n${ready}\n\n## 여쭙니다\n${go}`), ready, '앞말에 없으면 그 보고에서 찾는다');
  assert.equal(of(q, `## 한 일\n강남점 문을 고쳤습니다.\n\n## 여쭙니다\n${go}`), '', '낱말 하나만 같은 먼 문장은 딴 이야기다');
  assert.equal(of('운영 배포를 진행할까요?', `스테이징 반영을 마쳤습니다.\n${go}`), '');
  assert.equal(of(q, `강남점 키오스크 교체를 승인해 주세요.\n강남점 키오스크를 바꿀까요?\n${go}`), '', '묻는 문장을 옮기면 그것까지 허락하신 글이 된다');
  assert.equal(of(q, `**강남점** 키오스크 [교체 준비](https://a.b/c)를 마쳤습니다.\n${go}`), '강남점 키오스크 교체 준비를 마쳤습니다.');
  assert.equal(of(q, `강남점 키오스크 교체는 ${'아주 '.repeat(40)}쉽습니다.\n${go}`)!.length, 91);
});

test('모델이 「운영」을 보탠 물음은 한 번에 허락하지 못한다', () => {
  const of = (src: string, order = '') => settleAll([raw({ ask: '크롤러를 운영에 배포할까요?', quote: '배포할까요?' })], at(src), [], order)[0].vague;
  assert.deepEqual([of('개발 서버에서 시험했습니다.\n배포할까요?'), of('운영에 낼 준비를 마쳤습니다.\n배포할까요?'), of('준비를 마쳤습니다.\n배포할까요?', '크롤러 운영 배포 준비해 줘')], [true, false, false]);
});

/** 답 줄에 적히는 번호와 문장, 단추를 줄 수 있는지 */
const shown = (src: string[], ...asks: [string, string][]) => settleAll(asks.map(([ask, quote]) => raw({ ask, quote })), at(...src), []).map((i) => [i.no, asked(i), i.vague]);
test('여러 항목이 같은 문장으로 물어도 저마다의 번호를 붙인다', () => {
  const go = '이대로 진행할까요?', a: [string, string] = ['강남점을 이대로 진행할까요?', go], b: [string, string] = ['역삼점을 이대로 진행할까요?', go], [A, B] = ['강남점', '역삼점'].map((n) => `${go} (${n} 준비를 마쳤습니다.)`);
  const long = (n: string) => `${n} 준비를 마쳤습니다.\n기기 두 대를 바꿉니다.\n걸리는 시간은 10분입니다.\n${go}`;
  assert.deepEqual(shown([`### 1. ${long('강남점')}\n\n### 2. ${long('역삼점')}`], b, a), [['2', B, false], ['1', A, false]]);
  assert.deepEqual(shown([`1. ${long('강남점')}\n2. ${long('역삼점')}`], a, b).map((x) => x[0]), ['1', '2']);
  // 번호 없이 이어 물었거나, 앞 보고에서 물은 것이면 그 앞말로만 가른다
  assert.deepEqual(shown([`${long('강남점')}\n\n${long('역삼점')}`], a, b), [['', A, false], ['', B, false]]);
  assert.deepEqual(shown([`1. ${long('강남점')}`, `1. ${long('역삼점')}`], a, b), [['', A, false], ['1', B, false]]);
  // 모델이 하나만 골랐어도 남의 번호를 붙이지 않는다
  assert.deepEqual(shown([`1. ${long('강남점')}\n2. ${long('역삼점')}`], a), [['1', go, false]]);
  assert.deepEqual(shown([`1. ${long('강남점')}\n2. ${long('역삼점')}`], ['그대로 갈까요?', go]), [['', go, true]]);
  // 같은 물음을 뒤 보고에서 되풀이했으면 가장 최근 것이다
  assert.deepEqual(shown([`1. ${long('강남점')}`, `다시 여쭙니다.\n3. ${go}`], a), [['3', go, false]]);
});

test('줄이 달라도 한 보고 안에서 가르지 못하면 단추로 허락하지 못한다', () => {
  const src = '이대로 할까요? 먼저 볼 것입니다.\n\n이대로 할까요? 다음에 볼 것입니다.', [x] = settleAll([raw({ ask: '강남점 키오스크를 이대로 할까요?', quote: '이대로 할까요?' })], at(`강남점 키오스크를 봤습니다.\n\n## 할 것\n${src}`), []);
  assert.deepEqual([x.vague, x.no], [true, '']);
  const [y] = settleAll([raw({ ask: '강남점 키오스크를 이대로 할까요?', quote: '이대로 할까요?' })], at(`1. 강남점 키오스크를 봤습니다. 이대로 할까요?\n2. 역삼점 공유기를 봤습니다. 이대로 할까요? 밤에 합니다.`), []);
  assert.deepEqual([y.vague, y.no], [false, '1']);
});

test('추천과 선택지도 그 물음이 적힌 항목의 것만 받는다', () => {
  const go = '어느 쪽으로 할까요?', src = `### 1. 강남점\n바로 켜기, 내일 켜기 가운데\n${go}\n바로 켜기를 추천합니다.\n\n### 2. 역삼점\n끄기, 그대로 두기 가운데\n${go}\n끄기를 추천합니다.`;
  const [a, b] = settleAll([raw({ ask: '강남점은 어느 쪽으로 할까요?', quote: go, options: ['바로 켜기', '내일 켜기'], recommend: '바로 켜기를 추천합니다.' }), raw({ ask: '역삼점은 어느 쪽으로 할까요?', quote: go, options: ['끄기', '그대로 두기'], recommend: '바로 켜기를 추천합니다.' })], at(src), []);
  assert.deepEqual([a.no, a.options, a.recommend, a.dropped], ['1', ['바로 켜기', '내일 켜기'], '바로 켜기를 추천합니다.', false]);
  assert.deepEqual([b.no, b.options, b.recommend, b.dropped], ['2', ['끄기', '그대로 두기'], '', false]);
});

test('뒤 보고에서 다시 물은 것은 한 번만 보이되, 문장만 같은 딴 물음은 남긴다', () => {
  const of = (ask: string, quote: string, line = quote) => settleAll([raw({ ask, quote })], at(line), [])[0], go = '이대로 진행할까요?', was = of('역삼점을 이대로 진행할까요?', go);
  assert.ok(sameAsk(was, of('역삼점을 이대로 진행할까요?', go)) && sameAsk(was, of('이대로 진행할까요?', go, `역삼점 준비가 끝났습니다. ${go}`)));
  assert.ok(!sameAsk(was, of('서초점을 이대로 진행할까요?', go)));
  assert.ok(!sameAsk(of('강남점 키오스크를 교체할까요?', go), of('역삼점 키오스크를 교체할까요?', go)), '한 낱말만 달라도 딴 물음이다');
  const [q, long] = ['크롤러를 운영에 배포할까요?', '크롤러를 운영에 배포할까요? 23시 이후에 하겠습니다.'];
  assert.ok(sameAsk(of('크롤러를 배포할까요?', q, long), of('크롤러를 배포할까요?', q)), '뒤에 덧붙인 말이 빠져도 같은 물음이다');
  assert.ok(sameAsk(of('크롤러를 배포할까요?', '크롤러를 운영에 배포할까요?'), of('새 크롤러를 올릴까요?', '크롤러를 운영에 배포할까요?', '2. 크롤러를 운영에 배포할까요? 답을 기다립니다.')));
  assert.deepEqual(apart([was, of('서초점을 이대로 진행할까요?', go)]).map((i) => [asked(i), i.vague]), [[`${go} (역삼점을 이대로 진행할까요?)`, true], [`${go} (서초점을 이대로 진행할까요?)`, true]], '보고의 말로 가르지 못하면 단추로 허락하지 못한다');
  const live = '운영에 배포할까요?', admin = of('어드민을 운영에 배포할까요?', `어드민을 ${live}`);
  assert.ok(!sameAsk(admin, of('크롤러를 운영에 배포할까요?', live)), '짧게 물은 것은 딴 것의 이야기일 수 있다');
  assert.ok(sameAsk(admin, of('어드민을 운영에 배포할까요?', live)));
  assert.ok(sameAsk(of('크롤러를 운영에 배포해도 될까요?', `크롤러를 ${live}`), of('크롤러를 운영에 배포할까요?', `크롤러를 ${live}`)), '말끝만 다르면 같은 물음이다');
});

test('물음의 번호는 세션이 마지막 보고에서 붙인 것이다', () => {
  const nos = (src: string[], ...qs: string[]) => settleAll(qs.map((quote) => raw({ quote })), at(...src), []).map((i) => i.no);
  const two = ['수집기를 운영에 배포할까요?', '오래된 기록을 지울까요?'];
  assert.deepEqual(nos([`1. 로그 정리는 끝났습니다\n2. **${two[0]}**\n   새벽이 좋습니다\n3. ${two[1]}`], ...two), ['2', '3']);
  assert.deepEqual(nos([`### 1) 수집기\n${two[0]}\n\n### 2) 기록\n${two[1]}`], ...two), ['1', '2'], '번호가 제목에 붙은 보고');
  assert.deepEqual(nos([`| 1 | 수집기 | ${two[0]} |\n| 2 | 기록 | ${two[1]} |`], ...two), ['1', '2'], '표');
  assert.deepEqual(nos([`${two[0]}\n\n${two[1]}`], ...two), ['', '']);
  assert.deepEqual(nos([`1. 로그를 정리했습니다\n2. 기록을 옮겼습니다\n\n**${two[0]}**`], two[0]), [''], '목록이 끝난 뒤에 굵게 적은 물음');
  // 앞 보고의 번호와, 두 목록에 겹친 번호로는 가리킬 수 없다
  assert.deepEqual(nos([`1. ${two[0]}`, `다 했습니다.\n1. ${two[1]}`], ...two), ['', '1']);
  assert.deepEqual(nos([`1. ${two[0]}\n\n## 기록\n1. ${two[1]}`], ...two), ['', '']);
  assert.deepEqual(nos(['가 매장: 진행할까요?\n나 매장도 봤습니다.\n진행할까요?'], '진행할까요?', '진행할까요?').length, 2);
});

test('짧은 물음은 원문의 한 문장과 통째로 같을 때만 찾은 것으로 본다', () => {
  for (const q of ['지울까요?', '올릴까요?', '켤까요?']) assert.equal(settle(raw({ quote: q }), at(`옛 로그 12개를 찾았습니다.\n\n**${q}**`), [])!.verified, true, q);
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

test('판정 없이 글만 훑어, 정말로 묻거나 부탁하는 문장을 뒤에서부터 짚는다', () => {
  for (const [text, ...want] of [
    ['준비를 마쳤습니다.\n1. 크롤러를 운영에 배포할까요?\n2. 알림을 켤까요?', '알림을 켤까요?', '크롤러를 운영에 배포할까요?'], ['승인해 주시면 배포하겠습니다.\n\n기록은 남겨 두었습니다.', '승인해 주시면 배포하겠습니다.'],
    ['어느 쪽으로 할지 골라 주세요. 저는 1번을 권합니다.', '어느 쪽으로 할지 골라 주세요.'], ['운영에 배포할까요?\n\n**결정해 주셔야 할 것:**\n없습니다.', '운영에 배포할까요?'],
    ...['배포 전에 결정이 필요합니다.', '확인 부탁드립니다', '승인하시면 배포하겠습니다.', '어느 쪽인지 말씀해 주시는 대로 하겠습니다.', '배포는 은석님 승인을 기다리고 있습니다.', '배포 승인 요청드립니다.', '언제 배포할지 결정이 필요해요.', '배포는 은석님 결정 대기 중입니다.', '다음 가운데 골라 주세요:',
      '크롤러 운영 배포를 승인해 주셨으면 합니다.', '운영 배포는 은석님 승인만 남았습니다.', '배포는 지시를 기다립니다.', '**크롤러 운영 배포: 은석님 승인 필요**', '배포는 아직 답이 없어 멈춰 두었습니다.'].map((l) => [l, l]),
    // 이미 하신 일과 제목은 짚지 않는다
    ...['정리를 마쳤습니다. 시험 12건이 통과했습니다.', '결정하신 대로 7일로 맞췄습니다.', '승인은 받았습니다.', '말씀대로 배포했습니다.', '승인해 주신 대로 켰습니다.', '**정해 주실 것:**', '### 승인이 필요한 것', '결정 사항:', '다 했습니다. 더 필요하신 것이 있을까요?', ''].map((l) => [l]),
  ]) assert.deepEqual(posed(text), want, text);
  // 끝에서 이미 잡은 물음은 빼고 찾되, 같은 문장이 앞에 또 있으면 그것은 따로다
  const twice = { at: 1, text: '### 크롤러\n이대로 진행할까요?\n- 하나\n- 둘\n- 셋\n\n### 알림\n이대로 진행할까요?' }, end = missed(twice);
  assert.deepEqual([end.length, posed(twice.text, end), posed('이대로 진행할까요?', end), posed('승인은 받았습니다.\n이대로 진행할까요?', end)], [1, ['이대로 진행할까요?'], [], []]);
});

test('앞에서 물은 것을 뒤 보고가 줄여서 다시 기다린다고 하면 다시 물은 것이고, 이야기만 한 것은 아니다', () => {
  const of = (said: string, ask = said): Item => settleAll([{ quote: said, ask, kind: '승인', recommend: '', options: [], notes: [], deadline: '' }], [{ at: 1, text: said }], [])[0];
  const q = of('크롤러를 운영에 배포할까요?'), again = (i: Item, text: string, ...others: Item[]) => retold(i, [{ at: 1, text: i.said }, { at: 2, text }, { at: 3, text: '정리를 마쳤습니다.' }], others) === 2;
  for (const t of ['로그를 봤습니다. 크롤러 운영 배포는 그대로 은석님 확인을 기다리고 있습니다.', '크롤러 운영 배포는 그대로 기다립니다.', '크롤러 운영 배포 건을 봤습니다. 그대로 은석님 확인을 기다립니다.', '### 크롤러 운영 배포\n\n은석님 확인을 기다립니다.', '- 로그 정리\n- 크롤러 배포\n  승인만 남았습니다.', '- 크롤러 운영 배포\n  - 승인 대기', '| 크롤러 배포 | 승인 대기 |', '남은 것: 크롤러 운영 배포(승인 필요)', '앞서 여쭌 크롤러 배포는 그대로입니다.',
    '배포는 은석님 승인을 기다리고 있습니다.', '크롤러 운영 배포는 말씀 주신 뒤에 하겠습니다.', '크롤러 배포는 승인하시면 시작하겠습니다.', '크롤러 운영 배포는 다음 작업으로 은석님 승인을 기다립니다.', '크롤러 운영 배포는 은석님 확인이 더 필요합니다.', '1. 크롤러 운영 배포\n\n   은석님 승인을 기다립니다.', '## 크롤러 운영 배포\n### 지금\n은석님 승인을 기다립니다.',
    '크롤러 운영 배포는 이렇습니다.\n- 준비: 끝남\n- 은석님 승인을 기다립니다', '크롤러 운영 배포 현황입니다:\n\n- 준비: 끝남\n\n- 은석님 승인을 기다립니다']) assert.ok(again(q, t), t);
  for (const t of ['크롤러를 운영에 올린 기록을 정리했습니다.', '크롤러 운영 배포가 끝나기를 기다립니다.', '크롤러 운영 배포 완료를 기다립니다.', '크롤러 로그를 정리했습니다.\n\n운영 문구는 확인을 기다립니다.', '- 크롤러 로그 정리\n- 운영 문구는 확인을 기다립니다.', '크롤러 로그 문구를 바꿀까요?',
    '크롤러 운영 로그를 정리했습니다. 더 필요하신 것이 있으면 말씀해 주세요.', '크롤러 운영 로그를 정리했습니다. 확인 부탁드립니다.', '크롤러 운영 로그를 정리했습니다. 은석님의 다음 지시를 기다립니다.', '크롤러 운영 기록은 대시보드에서 확인하시면 됩니다.', '크롤러 운영 서버에 디스크 여유 10GB 가 필요합니다. 지금은 넉넉합니다.',
    '크롤러 운영 배포를 확인했고 문제가 없습니다.', '크롤러는 은석님이 승인하신 뒤에 운영에 배포했습니다.', '크롤러 운영 로그입니다.\n\n- 문구는 확인을 기다립니다.', '크롤러 운영 로그를 봤습니다.\n\n   은석님 확인을 기다립니다.\n'.replace('   ', '')]) assert.ok(!again(q, t), t);
  // 판정문이 보기로 든 말. 기다리는 문장에 그 일의 낱말이 하나만 있다
  assert.ok(again(of('강남점 보증금을 이미 송금하셨는지 알려 주십시오.'), '로그를 봤습니다. 송금 여부 확인을 기다립니다.'));
  // 뒤에서 새로 물은 다른 물음의 문장은 그 물음의 것이다
  const other = of('크롤러 운영 문구를 바꿀까요?');
  assert.deepEqual([again(q, other.said), again(q, other.said, other), again(q, `${other.said}\n확인 부탁드립니다.`, other)], [true, false, false]);
  // 문장만으로는 무엇인지 모르는 물음은 풀어 쓴 말로 찾는다
  const plain = of('이대로 진행할까요?', '크롤러를 운영에 배포할까요?');
  assert.deepEqual([again(plain, '크롤러 배포는 답을 기다립니다.'), again(plain, '알림은 이대로 진행하겠습니다. 확인 부탁드립니다.'), again(of('이대로 진행할까요?', '크롤러를 켤까요?'), '알림은 이대로 두고 답을 기다립니다.')], [true, false, false]);
  // 물음에 붙은 까닭의 낱말로는 찾지 않는다
  assert.ok(!again(of('로그 정리를 마쳤습니다. 크롤러를 운영에 배포할까요?', '크롤러를 운영에 배포할까요?'), '로그 정리 결과는 은석님 확인을 기다립니다.'));
  assert.ok(again(of('이대로 진행할까요?', '크롤러를 켤까요?'), '크롤러는 답을 기다립니다.'));
  assert.ok(!again(of('2026-12-30에 정산을 돌릴까요?'), '2026-12-29 기준 문구는 확인 부탁드립니다.'), '해는 어느 글에나 있다');
  for (const x of [of('1297 매장을 켤까요?'), of('이대로 켤까요?', '1297 매장을 켤까요?')]) assert.deepEqual([again(x, '1297 은 그대로 기다립니다.'), again(x, '2491 매장은 그대로 기다립니다.')], [true, false]);
  assert.ok(!again(of('1297 키오스크를 켤까요?'), '2491 키오스크는 은석님 답을 기다립니다.'), '번호가 있는 물음은 번호나 두 낱말이 같아야 한다');
});

test('앞 차례에 「이대로 진행할까요?」로 물은 것도, 뒤에서 무엇을 기다리는지 말하면 살아 있다', () => {
  const X = '이대로 진행할까요?', before = [{ at: 1, text: `크롤러를 운영에 배포하려고 합니다.\n${X}` }], of = (text: string) => settleAll([{ quote: X, ask: '크롤러를 운영에 배포할까요?', kind: '선택', recommend: '', options: [], notes: [], deadline: '' }], [{ at: 2, text }], before).map((i) => i.at);
  assert.deepEqual([of('크롤러 운영 배포는 그대로 답을 기다립니다.'), of('크롤러를 운영에 배포했습니다.'), of('로그를 정리했습니다. 확인 부탁드립니다.')], [[1], [], []]);
});

test('다른 보고에서 같은 문장으로 또 물어도 앞 물음의 이름은 그대로다', () => {
  const X = '이대로 진행할까요?', item = (ask: string, quote = X) => ({ quote, ask, kind: '선택' as const, recommend: '', options: [], notes: [], deadline: '' }), one = { at: 1, text: `크롤러를 운영에 배포하려고 합니다.\n${X}` }, two = { at: 2, text: `알림 간격을 5분으로 줄이려고 합니다.\n${X}` };
  const a = item('크롤러를 운영에 배포할까요?'), [was] = settleAll([a], [one], []), now = settleAll([a, item('알림 간격을 5분으로 줄일까요?')], [one, two], []);
  assert.deepEqual([now.length, now[0].id, now[0].place, now[1].id === was.id], [2, was.id, was.place, false]);
  // 한 줄의 두 물음은 하나로 묶였다가 갈리기도 한다. 줄은 같다
  const line = { at: 3, text: '크롤러를 배포할까요? 알림도 켤까요?' }, whole = settleAll([item('크롤러를 배포할까요?', '크롤러를 배포할까요?')], [line], []), split = settleAll(['크롤러를 배포할까요?', '알림도 켤까요?'].map((x) => item(x, x)), [line], []);
  assert.deepEqual([split.length, new Set([...whole, ...split].map((i) => i.place)).size, whole[0].id === split[0].id], [2, 1, false]);
});

test('「3번」과 「13번」, 「앱」과 「웹」, 「크롤러」와 「크롤러 알림」은 서로 다른 물음이다', () => {
  const X = '이대로 진행할까요?', item = (ask: string, quote = ask) => ({ quote, ask, kind: '선택' as const, recommend: '', options: [], notes: [], deadline: '' }), pairs = [['3번 키오스크를', '13번 키오스크를'], ['앱을', '웹을'], ['크롤러를', '크롤러 알림을']];
  assert.deepEqual([inSource('3번을 재시작할까요?', '13번을 재시작할까요?'), inSource('3번을 재시작할까요?', '| 1 | 3번을 재시작할까요? |'), inSource('기간을 1', '기간을 14일로'), inSource('재시작 대상은 3', '재시작 대상은 3')], [false, true, false, true]);
  // 「장애」 속의 「애」는 앱이 아니다
  assert.deepEqual([knownOption('앱', '장애 알림을 켤까요?'), knownOption('앱만', '앱만 먼저 켤까요?')], [false, true]);
  for (const [a, b] of pairs) {
    const A = `${a} 배포할까요?`, B = `${b} 배포할까요?`, one = { at: 1, text: `${a} 배포하려고 합니다.\n${X}` }, two = { at: 2, text: `${b} 배포하려고 합니다.\n${X}` };
    // 같은 문장으로 물었어도 저마다 물은 보고에 놓이고, 뒤의 것이 앞의 것을 삼키지 않는다
    const [x, y] = settleAll([item(A, X), item(B, X)], [one, two], []);
    assert.deepEqual([x.at, y.at, sameAsk(x, y), sameAsk(x, settleAll([item(A, X)], [{ ...one, at: 3 }], [])[0])], [1, 2, false, true], `${a} ${b}`);
  }
  // 한 문장이 다른 문장 속에 통째로 들어 있어도 저마다의 줄을 찾는다
  for (const [a, b] of [['3번 키오스크를 켤까요?', '13번 키오스크를 켤까요?'], ['크롤러를 켤까요?', '예약 크롤러를 켤까요?']])
    assert.deepEqual(settleAll([item(a), item(b)], [{ at: 1, text: `점검한 목록입니다.\n1. ${a}\n2. ${b}` }], []).map((i) => [i.quote, i.no, i.vague]), [[a, '1', false], [b, '2', false]]);
});

test('모델이 놓친 물음을 마지막 보고의 끝에서 찾는다', () => {
  const of = (text: string) => missed({ at: 7, text }).map((i) => i.said);
  assert.deepEqual(of('정리를 마쳤습니다.\n\n**운영에 배포할까요?**'), ['**운영에 배포할까요?**']);
  assert.deepEqual(of('**남은 결정: 크롤러도 배포할까요?** 배포를 권합니다.\n"크롤러도 해"라고 답해 주시면 시작하겠습니다.'), ['**남은 결정: 크롤러도 배포할까요?** 배포를 권합니다.']);
  assert.deepEqual(missed({ at: 7, text: '지울까요?' }).map((i) => [i.verified, i.vague, i.at]), [[true, false, 7]]);
  // 무엇인지 말해 주지 않는 물음에는 바로 앞말을 붙인다. 같은 문장이 둘이면 저마다의 앞말이다
  const asks = (text: string) => missed({ at: 7, text }).map((i) => i.ask);
  assert.deepEqual(asks('로그를 봤습니다.\n크롤러 배포를 준비했습니다.\n이대로 진행할까요?'), ['크롤러 배포를 준비했습니다. 이대로 진행할까요?']);
  assert.deepEqual(asks('### 크롤러\n이대로 할까요?\n### 알림\n이대로 할까요?'), ['크롤러 이대로 할까요?', '알림 이대로 할까요?']);
  assert.deepEqual(asks('크롤러 준비를 마쳤습니다. 이대로 할까요?\n알림 준비를 마쳤습니다. 이대로 할까요?'), ['크롤러 준비를 마쳤습니다. 이대로 할까요?', '알림 준비를 마쳤습니다. 이대로 할까요?']);
  assert.deepEqual(asks('로그를 봤습니다.\n크롤러를 운영에 배포할까요?'), ['크롤러를 운영에 배포할까요?'], '문장만으로 아는 물음에는 붙이지 않는다');
  assert.deepEqual(asks('문구를 바꿀까요?\n이대로 진행할까요?'), ['문구를 바꿀까요?', '이대로 진행할까요?'], '다른 물음은 앞말이 아니다');
  for (const t of ['더 필요하신 것이 있을까요?', '다른 궁금한 점 있으신가요?', '도와드릴까요?', '운영에 배포할까요?\n\n네, 배포했습니다.\n시험도 통과했습니다.\n기록을 남겼습니다.', '「운영에 배포할까요?」라는 물음에 답하셨습니다.', '보낼 답장\n> 언제 가능하실까요?', '팀장님, 번호는 접수됐나요?', '화면을 캡처해 이 상담창에 올려 주시겠어요?', '| 배포할까요? | 네 |'])
    assert.deepEqual(of(t), [], t);
});

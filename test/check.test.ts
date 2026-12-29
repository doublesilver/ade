import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apart, inSource, knownOption, missed, posed, raised, sameAsk, settle, settleAll, sift, spots } from '../src/check.ts';
import { asked, HOLD, LEAD } from '../src/words.ts';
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

test('판정 없이 글만 훑어, 묻거나 부탁하는 마지막 문장을 찾는다. 놓치기보다 헛잡는다', () => {
  for (const [text, want] of [
    ['준비를 마쳤습니다.\n1. 크롤러를 운영에 배포할까요?\n2. 알림을 켤까요?', '알림을 켤까요?'], ['승인해 주시면 배포하겠습니다.\n\n기록은 남겨 두었습니다.', '승인해 주시면 배포하겠습니다.'],
    ['어느 쪽으로 할지 골라 주세요. 저는 1번을 권합니다.', '어느 쪽으로 할지 골라 주세요.'], ['배포 전에 결정이 필요합니다.', '배포 전에 결정이 필요합니다.'], ['확인 부탁드립니다', '확인 부탁드립니다'],
    ['정리를 마쳤습니다. 시험 12건이 통과했습니다.', ''], ['승인하시면 배포하겠습니다.', '승인하시면 배포하겠습니다.'], ['어느 쪽인지 말씀해 주시는 대로 하겠습니다.', '어느 쪽인지 말씀해 주시는 대로 하겠습니다.'],
    ['결정하신 대로 7일로 맞췄습니다.', '결정하신 대로 7일로 맞췄습니다.'], ['다 했습니다. 더 필요하신 것이 있을까요?', ''], ['', ''],
  ]) assert.equal(posed(text), want, text);
  // 끝에서 이미 잡은 물음은 빼고 찾되, 같은 문장이 앞에 또 있으면 그것은 따로다
  const twice = { at: 1, text: '### 크롤러\n이대로 진행할까요?\n- 하나\n- 둘\n- 셋\n\n### 알림\n이대로 진행할까요?' }, end = missed(twice);
  assert.deepEqual([end.length, posed(twice.text, end), posed('이대로 진행할까요?', end)], [1, '이대로 진행할까요?', '']);
  // 뒤에서 같은 문장으로 여쭌 것이라도, 풀어 써야 아는 물음이면 다른 일일 수 있다
  const item = (ask: string, quote: string) => settleAll([{ ask, quote, kind: '선택', recommend: '', options: [], notes: [], deadline: '' }], [{ at: 2, text: quote }], []);
  assert.deepEqual([raised('운영에 배포할까요?', item('운영에 배포할까요?', '다 됐습니다. 운영에 배포할까요?')), raised('이대로 진행할까요?', item('알림을 켤까요?', '이대로 진행할까요?')), raised('', end)], [true, false, false]);
});

test('모델이 놓친 물음을 마지막 보고의 끝에서 찾는다', () => {
  const of = (text: string) => missed({ at: 7, text }).map((i) => i.said);
  assert.deepEqual(of('정리를 마쳤습니다.\n\n**운영에 배포할까요?**'), ['**운영에 배포할까요?**']);
  assert.deepEqual(of('**남은 결정: 크롤러도 배포할까요?** 배포를 권합니다.\n"크롤러도 해"라고 답해 주시면 시작하겠습니다.'), ['**남은 결정: 크롤러도 배포할까요?** 배포를 권합니다.']);
  assert.deepEqual(missed({ at: 7, text: '지울까요?' }).map((i) => [i.verified, i.vague, i.at]), [[true, false, 7]]);
  for (const t of ['더 필요하신 것이 있을까요?', '다른 궁금한 점 있으신가요?', '도와드릴까요?', '운영에 배포할까요?\n\n네, 배포했습니다.\n시험도 통과했습니다.\n기록을 남겼습니다.', '「운영에 배포할까요?」라는 물음에 답하셨습니다.', '보낼 답장\n> 언제 가능하실까요?', '팀장님, 번호는 접수됐나요?', '화면을 캡처해 이 상담창에 올려 주시겠어요?', '| 배포할까요? | 네 |'])
    assert.deepEqual(of(t), [], t);
});

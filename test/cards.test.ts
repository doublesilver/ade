import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { RawItem, Verdict } from '../src/judge.ts';
import type { Session } from '../src/sources.ts';
import { empty, type Digest } from '../src/transcript.ts';

process.env.GYEOLJAE_STATE = mkdtempSync(join(tmpdir(), 'gj-'));
const { deps, judgeInput, order, toCard } = await import('../src/cards.ts');
const { settleAll } = await import('../src/check.ts');
const { put } = await import('../src/state.ts');
const dismiss = (key: string, why: '이미 처리함' | '물음이 아님') => put.set([key], { why, t: Date.now() });

const T = Date.now() - 60_000;
const s = (state: Session['state']): Session => ({ sid: 'a', name: '세션', folder: '', terminal: 't', path: 'p', state, pid: 1, waitingFor: '', since: 0 });
const d = (...texts: string[]): Digest => ({ ...empty(), human: { at: T - 1, text: '해줘' }, reports: texts.map((text, i) => ({ at: T + i, text })) });
const raw = { quote: '운영에 배포할까요?', ask: '크롤러를 배포할까요?', kind: '선택' as const, recommend: '', options: [], notes: [], deadline: '' };
const verdict = (...items: RawItem[]): Verdict => ({ title: '크롤러', items, plans: [], done: '', running: '' });
const settle = () => new Promise((r) => setTimeout(r, 20));

test('못 읽은 세션은 끝난 것으로 세지 않는다', () => {
  const c = toCard(s('idle'), null);
  assert.deepEqual([c.lane, c.by], ['답할 것', 'failed']);
  // 막 띄워 아직 말을 나누지 않은 세션은 기록 파일이 없을 뿐이다
  assert.deepEqual([toCard({ ...s('idle'), path: null }, null)].map((x) => [x.lane, x.by]), [['끝남', 'none']]);
});

test('선택지 창은 모델 없이 기록의 질문을 그대로 쓴다', () => {
  deps.ask = () => { throw new Error('부르면 안 됨'); };
  const c = toCard(s('window'), { ...empty(), ask: { id: '1', at: 5, questions: [{ header: '알림 보류', question: '이대로 켤까요?', options: [{ label: '5분으로 켜기', description: '운영 릴레이를 다시 배포합니다' }, { label: '끄기' }] }] } });
  assert.deepEqual([c.lane, c.by, c.items[0].ask, c.items[0].options, c.items[0].notes], ['답할 것', 'window', '알림 보류: 이대로 켤까요?', ['5분으로 켜기', '끄기'], ['5분으로 켜기: 운영 릴레이를 다시 배포합니다']]);
  assert.equal(c.items[0].kind, '승인', '선택지 설명에 운영 배포가 있으면 승인이다');
  assert.equal(toCard(s('window'), empty()).lane, '손이 필요한 것');
});

test('물음은 뒤에 다른 보고가 와도 남고, 운영 배포는 승인으로 올린다', async () => {
  deps.ask = async () => verdict(raw);
  const g = d('운영에 배포할까요?', '알림을 확인했습니다.');
  assert.equal(toCard(s('idle'), g).lane, '읽는 중');
  await settle();
  const c = toCard(s('idle'), g);
  assert.deepEqual([c.lane, c.items[0].kind, c.after, c.report], ['답할 것', '승인', 1, '운영에 배포할까요?']);
});

test('치운 카드는 「끝남」으로 가고, 새 보고가 오면 다시 올라온다', async () => {
  deps.ask = async () => verdict(raw);
  const g = d('치울 보고입니다. 배포할까요?');
  toCard(s('idle'), g);
  await settle();
  dismiss(toCard(s('idle'), g).key, '이미 처리함');
  assert.deepEqual([toCard(s('idle'), g).lane, toCard(s('idle'), g).put], ['끝남', '이미 처리함']);
  g.reports.push({ at: T + 50, text: '새 보고입니다' });
  toCard(s('idle'), g);
  await settle();
  assert.equal(toCard(s('idle'), g).lane, '답할 것');
});

test('판정이 실패하면 원문을 보시도록 드러낸다', async () => {
  deps.ask = async () => { throw new Error('한도'); };
  toCard(s('idle'), d('다른 보고'));
  await settle();
  const c = toCard(s('idle'), d('다른 보고'));
  assert.deepEqual([c.lane, c.by, c.report], ['답할 것', 'failed', '다른 보고']);
});

test('되풀이된 보고는 한 번만 넘기고 비밀값은 가린 뒤 넘긴다', () => {
  const { text } = judgeInput(d('목표는 아직입니다', '목표는 아직입니다', '비밀번호는 Zebra7788 입니다'));
  assert.equal(text.match(/목표는 아직입니다/g)?.length, 1);
  assert.ok(!text.includes('Zebra7788'));
});

test('묻고 끝난 뒤 다시 일하기 시작해도 물음은 남는다', async () => {
  deps.ask = async () => verdict(raw);
  const g = d('운영에 배포할까요? 알림을 기다립니다');
  g.now = { at: T + 9, text: '알림을 확인하는 중입니다' };
  toCard(s('working'), g);
  await settle();
  const c = toCard(s('working'), g);
  assert.deepEqual([c.lane, c.working], ['답할 것', true]);
  assert.equal(toCard(s('working'), { ...empty(), now: { at: T, text: '보는 중' } }).lane, '도는 중');
});

test('기한이 오늘까지인 것이 맨 위에 오고, 오래전에 지난 기한은 앞세우지 않는다', () => {
  const now = Date.parse('2026-12-23T03:00:00Z');
  const base = { ...toCard(s('window'), empty()), lane: '답할 것' as const }, one = settleAll([raw], d('운영에 배포할까요?').reports, [])[0];
  const a = { ...base, sid: 'new', at: 10, items: [one] }, b = { ...base, sid: 'due', at: 1, items: [{ ...one, deadline: '2026-12-23' }] };
  const old = { ...b, sid: 'old', at: 0, items: [{ ...one, deadline: '2026-12-03' }] };
  assert.deepEqual([old, a, b].sort((x, y) => order(x, y, now)).map((c) => c.sid), ['due', 'new', 'old']);
});

test('물음 뒤에 보고가 아무리 쌓여도 물음은 판정에 들어가고, 못 넣은 것은 수를 센다', () => {
  const many = Array.from({ length: 60 }, (_, i) => `워커 ${i}의 결과를 확인했습니다.`);
  const { text, unread } = judgeInput(d('**정해 주실 것:**\n1. 23시 이후 배포\n2. 문구 변경', '크롤러를 운영에 배포할까요?', ...many));
  assert.ok(text.includes('크롤러를 운영에 배포할까요?') && text.includes('1. 23시 이후 배포'), '묻는 줄과 그 아래 목록');
  assert.ok(!text.includes('워커 3의') && text.includes('워커 59의'), '묻는 줄이 없는 옛 보고는 뺀다');
  assert.equal(unread, 0);
  assert.equal(judgeInput(d(...Array.from({ length: 30 }, (_, i) => `${i}번 ${'가'.repeat(900)} 할까요?`))).unread, 13);
});

test('앞 보고의 줄임말은 참고 칸으로 넘긴다', () => {
  const g = { ...d('이머니 송금 여부는 그대로 은석님 확인을 기다리고 있습니다.'), before: [{ at: T - 9, text: '이머니 639,200원은 이미 송금하셨는지 알려 주십시오.' }] };
  assert.match(judgeInput(g).text, /^\[참고[^\n]*\]\n이머니 639,200원은 이미 송금하셨는지/);
});

test('카드의 어느 칸으로도 비밀값이 나가지 않는다', async () => {
  const leak = '비밀번호는 Zebra7788 입니다. 배포할까요?';
  deps.ask = async (text) => { assert.ok(!text.includes('Zebra7788')); return { ...verdict({ ...raw, quote: '비밀번호는 〔가림〕 입니다. 배포할까요?' }), title: 'pw=Zebra7788' }; };
  const g: Digest = { ...d(leak), human: { at: T, text: leak }, before: [{ at: T, text: leak }], link: 'https://example.com/?token=Zebra7788', now: { at: T, text: leak } };
  const me = { ...s('idle'), name: leak };
  toCard(me, g);
  await settle();
  const cards = [toCard(me, g), toCard(me, null), toCard(me, { ...g, stuck: { at: T, text: leak } }), toCard({ ...me, state: 'window' }, { ...g, ask: { id: 'x', at: T, questions: [{ header: leak, question: leak, options: [{ label: leak, description: leak }] }] } })];
  assert.equal(cards[0].by, 'model');
  for (const c of cards) assert.ok(!JSON.stringify(c).includes('Zebra7788'), JSON.stringify(c));
});

test('멈춘 세션을 「끝남」으로 보이지 않는다', () => {
  assert.deepEqual([toCard(s('idle'), { ...empty(), stuck: { at: T, text: '사용량 한도' } })].map((c) => [c.lane, c.stuck]), [['손이 필요한 것', '사용량 한도']]);
  assert.deepEqual([toCard(s('idle'), { ...empty(), human: { at: T, text: '해줘' } })].map((c) => [c.lane, c.stuck]), [['손이 필요한 것', '지시를 받은 뒤 답 없이 멈췄습니다']]);
  assert.equal(toCard(s('idle'), empty()).lane, '끝남', '아직 아무 지시도 없는 새 세션');
});

test('일하던 중에 끊긴 세션은 멈췄다고 알리고, 막 바뀌는 순간에는 알리지 않는다', async () => {
  deps.ask = () => { throw new Error('부르면 안 됨'); };
  const cut: Digest = { ...empty(), human: { at: T, text: '해줘' }, now: { at: T + 1, text: '파일을 고치는 중입니다.' } };
  const c = toCard(s('idle'), cut);
  assert.deepEqual([c.lane, c.by, c.at], ['손이 필요한 것', 'none', T + 1]);
  assert.match(c.stuck, /끝맺지 못하고/);
  // 상태는 「쉬는 중」인데 기록이 아직 덜 적혔거나, 지시가 막 적혔는데 상태가 아직 안 바뀐 순간
  assert.equal(toCard({ ...s('idle'), since: T + 100 }, cut, T + 200).lane, '도는 중');
  assert.equal(toCard(s('idle'), { ...empty(), human: { at: T, text: '해줘' } }, T + 200).lane, '도는 중');
  deps.ask = async () => verdict(raw);
  const both = await done({ ...d('운영에 배포할까요?'), now: { at: T + 9, text: '알림을 받고 확인하는 중' } });
  assert.deepEqual([both.lane, both.items.length, !!both.stuck], ['답할 것', 1, true], '남은 물음은 그대로 두고 멈춘 것도 보인다');
});

test('사흘 넘은 물음은 따로 모으고, 기한이 오늘이면 앞에 둔다', async () => {
  const g = d('옛 물음입니다. 운영에 배포할까요?'), later = T + 4 * 86400_000, today = new Date(later + 9 * 3600_000).toISOString().slice(0, 10);
  deps.ask = async () => verdict(raw);
  toCard(s('idle'), g, later);
  await settle();
  assert.equal(toCard(s('idle'), g, later).lane, '묵은 물음');
  const due = d('오늘까지 정해 주세요. 운영에 배포할까요?');
  deps.ask = async () => verdict({ ...raw, deadline: today });
  toCard(s('idle'), due, later);
  await settle();
  assert.equal(toCard(s('idle'), due, later).lane, '답할 것');
});

for (const q of ['운영에 배포를 진행할까요?', '지금 배포해도 될까요?', '고객에게 메일을 보낼까요?', '테이블을 DROP 할까요?', 'main 에 머지할까요?', 'force push 할까요?', '서버를 재시작할까요?', '메일을 보내 드릴까요?', '스토어에 출시할까요?', '심사에 제출할까요?', '이 답변으로 회신할까요?', '스위치를 운영에 켤까요?', '마이그레이션을 실행할까요?'])
  test(`모델이 가볍게 봐도 승인으로 올린다: ${q}`, async () => {
    deps.ask = async () => verdict({ ...raw, ask: q, quote: q });
    toCard(s('idle'), d(q));
    await settle();
    assert.equal(toCard(s('idle'), d(q)).items[0].kind, '승인');
  });

/** 판정이 끝난 카드를 돌려준다 */
async function done(g: Digest, state: Session['state'] = 'idle') { toCard(s(state), g); await settle(); return toCard(s(state), g); }

test('물음을 남긴 채 오류로 멈춰도 물음은 보인다', async () => {
  deps.ask = async () => verdict(raw);
  const c = await done({ ...d('한도 전 보고. 운영에 배포할까요?'), stuck: { at: T + 5, text: '사용량 한도' } });
  assert.deepEqual([c.lane, c.items.length, c.stuck], ['답할 것', 1, '사용량 한도']);
  deps.ask = async () => verdict();
  assert.equal((await done({ ...d('물음 없는 보고'), stuck: { at: T + 5, text: '사용량 한도' } })).lane, '손이 필요한 것');
});

test('근거는 가장 최근 보고이고, 원문에 없는 예고는 버린다', async () => {
  deps.ask = async () => ({ ...verdict(raw), plans: ['오늘 밤 운영에 배포하겠습니다.', '지어낸 삭제 예고입니다.'] });
  const c = await done(d('크롤러를 운영에 배포할까요? 전 매장입니다.', '중간 보고', '크롤러를 운영에 배포할까요? 두 매장만입니다.\n오늘 밤 운영에 배포하겠습니다.'));
  assert.match(c.report, /두 매장만/);
  assert.deepEqual([c.plans, c.after, c.terminal], [['오늘 밤 운영에 배포하겠습니다.'], 0, 't']);
});

for (const q of ['운영에 배포해도 됩니까?', '어느 쪽으로 가겠습니까?', 'USB로 연결해 주셔야 합니다', '로그인은 직접 하셔야 합니다', '어떻게 하시겠어요?'])
  test(`보고가 많이 쌓여도 묻는 줄은 넘긴다: ${q}`, () => {
    assert.ok(judgeInput(d(`정리했습니다.\n${q}`, ...Array.from({ length: 12 }, (_, i) => `${i}번 확인`))).text.includes(q));
  });

test('긴 보고의 가운데에 있는 물음도 넘기고, 못 넣으면 카드에 수를 적는다', async () => {
  const long = (mid: string) => `${'앞 내용입니다.\n'.repeat(300)}${mid}\n${'뒤 내용입니다.\n'.repeat(900)}`;
  assert.ok(judgeInput(d(long('가운데에서 배포할까요?'))).text.includes('가운데에서 배포할까요?'));
  deps.ask = async () => verdict();
  assert.equal((await done(d(long('이것도 할까요?\n'.repeat(400))))).unread, 1);
});

test('한꺼번에 부르는 판정은 다섯까지고, 실패하면 1분은 쉰다', async () => {
  let now = 0, most = 0, n = 0;
  deps.ask = async () => { n++; most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 5)); now--; throw new Error('한도'); };
  const gs = Array.from({ length: 12 }, (_, i) => d(`동시 보고 ${i}`));
  for (const g of gs) toCard(s('idle'), g);
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual([most, n], [5, 12]);
  for (const g of gs) toCard(s('idle'), g);
  await settle();
  assert.equal(n, 12);
});

test('판정이 바로 오류를 내도, 저장을 못 해도 다음 판정이 이어진다', async () => {
  deps.ask = () => { throw new Error('바로 오류'); };
  for (let i = 0; i < 7; i++) await done(d(`바로 오류 ${i}`));
  chmodSync(process.env.GYEOLJAE_STATE!, 0o500);
  deps.ask = async () => verdict(raw);
  try { assert.equal((await done(d('저장이 안 되는 때. 운영에 배포할까요?'))).by, 'model'); } finally { chmodSync(process.env.GYEOLJAE_STATE!, 0o700); }
});

test('일부만 답하신 뒤에도 남은 물음은 「답할 것」에 있고, 치우면 사라진다', async () => {
  deps.ask = async () => verdict();
  const g: Digest = { ...d('문구를 바꿨습니다.'), before: [{ at: T - 9, text: '1. 크롤러를 운영에 배포할까요?\n2. 문구를 바꿀까요?' }], humans: [{ at: T - 1, text: '2번은 바꿔' }] };
  const c = await done(g);
  assert.deepEqual([c.lane, c.items.map((i) => [i.said, i.left, i.kind])], ['답할 것', [['크롤러를 운영에 배포할까요?', true, '승인']]]);
  dismiss(`a|${c.items[0].id}`, '이미 처리함');
  assert.equal(toCard(s('idle'), g).lane, '끝남');
});

test('남기는 기록은 본인만 읽을 수 있고, 치운 것은 파일에 남는다', () => {
  const at = (n: string) => join(process.env.GYEOLJAE_STATE!, n);
  dismiss('남는 열쇠', '물음이 아님');
  for (const n of ['verdicts.json', 'dismissed.json']) assert.equal(statSync(at(n)).mode & 0o777, 0o600, n);
  assert.equal(JSON.parse(readFileSync(at('dismissed.json'), 'utf8'))['남는 열쇠'].why, '물음이 아님');
});

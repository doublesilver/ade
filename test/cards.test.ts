import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { RawItem, Verdict } from '../src/judge.ts';
import type { Session } from '../src/sources.ts';
import { digest, empty, type Digest } from '../src/transcript.ts';

process.env.GYEOLJAE_STATE = mkdtempSync(join(tmpdir(), 'gj-'));
const { board, deps, judgeInput, order, toCard } = await import('../src/cards.ts');
const { settleAll } = await import('../src/check.ts');
const { sys } = await import('../src/live.ts');
const { answered, put } = await import('../src/state.ts');
const { HOLD } = await import('../src/words.ts');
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
  assert.deepEqual([toCard(s('idle'), { ...empty(), stuck: { at: T, text: '사용량 한도' } })].map((c) => [c.lane, c.stuck]), [['손이 필요한 것', '사용량 한도에 걸려 멈췄습니다. 넘어갈 계정이 없는 것으로 보입니다. (사용량 한도)']]);
  assert.deepEqual([toCard(s('idle'), { ...empty(), human: { at: T, text: '해줘' } })].map((c) => [c.lane, c.stuck]), [['손이 필요한 것', '지시를 받은 뒤 답 없이 멈췄습니다']]);
  assert.equal(toCard(s('idle'), empty()).lane, '끝남', '아직 아무 지시도 없는 새 세션');
});

test('일하던 중에 끊긴 세션은 멈췄다고 알리고, 막 바뀌는 순간에는 알리지 않는다', async () => {
  deps.ask = () => { throw new Error('부르면 안 됨'); };
  const cut: Digest = { ...empty(), human: { at: T, text: '해줘' }, now: { at: T + 1, text: '파일을 고치는 중입니다.' }, open: true };
  const c = toCard(s('idle'), cut);
  assert.deepEqual([c.lane, c.by, c.at], ['손이 필요한 것', 'none', T + 1]);
  assert.match(c.stuck, /끝맺지 못하고/);
  // 상태는 「쉬는 중」인데 기록이 아직 덜 적혔거나, 지시가 막 적혔는데 상태가 아직 안 바뀐 순간
  assert.equal(toCard({ ...s('idle'), since: T + 100 }, cut, T + 200).lane, '도는 중');
  assert.equal(toCard(s('idle'), { ...empty(), human: { at: T, text: '해줘' } }, T + 200).lane, '도는 중');
  deps.ask = async () => verdict(raw);
  const both = await done({ ...d('운영에 배포할까요?'), now: { at: T + 9, text: '알림을 받고 확인하는 중' }, open: true });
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
  assert.deepEqual([c.lane, c.items.length, c.stuck], ['답할 것', 1, '사용량 한도에 걸려 멈췄습니다. 넘어갈 계정이 없는 것으로 보입니다. (사용량 한도)']);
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

test('알림에 깨어나 도구만 돌리다 끊긴 세션도 멈췄다고 알린다', async () => {
  deps.ask = async () => verdict();
  const c = await done({ ...d('워커 셋을 띄웠습니다. 끝나면 이어서 하겠습니다.'), open: true });
  assert.deepEqual([c.lane, c.stuck], ['손이 필요한 것', '하던 일을 끝맺지 못하고 멈췄습니다']);
  assert.equal((await done(d('제대로 끝맺은 보고입니다.'))).lane, '끝남');
});

test('물음 창이 떠 있던 채로 꺼진 세션은 그 물음을 글로 답하실 수 있게 보인다', async () => {
  deps.ask = async () => verdict();
  const ask = { id: 'q1', at: T + 20, questions: [{ question: '운영에 배포할까요?', options: [{ label: '배포' }, { label: '내일' }] }] };
  for (const g of [{ ...d('조사를 시작했습니다.'), ask, open: true }, { ...d(), ask, open: true }]) {
    const c = await done(g);
    assert.deepEqual([c.lane, c.items.map((i) => [i.said, i.options, i.kind])], ['답할 것', [['운영에 배포할까요?', ['배포', '내일'], '승인']]]);
    assert.notEqual(c.by, 'window', '창은 이미 없다');
    assert.ok(c.key && c.stuck, '치울 수 있고, 멈춘 것도 보인다');
    dismiss(c.key, '이미 처리함');
    assert.equal(toCard(s('idle'), g).lane, '끝남');
  }
  const other = { ...d(), ask: { ...ask, id: 'q2' }, open: true };
  answered.set(['a|q2|0'], { how: 'unknown', why: '모름', t: Date.now() });
  const c = toCard(s('idle'), other);
  assert.deepEqual([c.lane, c.items.length, c.sent?.how], ['손이 필요한 것', 0, 'unknown'], '답을 보냈으면 다시 묻지 않는다');
});

test('은석님이 직접 멈추신 세션은 손이 필요한 것이 아니다', async () => {
  deps.ask = () => { throw new Error('부르면 안 됨'); };
  const g: Digest = { ...d(), now: { at: T, text: '파일을 고치는 중입니다.' }, halted: true };
  const c = toCard(s('idle'), g);
  assert.deepEqual([c.lane, c.stuck, c.halted], ['끝남', '', true]);
  assert.equal(toCard(s('working'), g).halted, false);
  deps.ask = async () => verdict(raw);
  const both = await done({ ...d('멈추기 전 보고. 운영에 배포할까요?'), halted: true });
  assert.deepEqual([both.lane, both.halted], ['답할 것', true], '남은 물음은 그대로다');
});

test('한도에 걸려도 20초는 다른 계정으로 넘어가는지 지켜본다', async () => {
  const now = Date.now(), at = (ago: number, text = "You've hit your weekly limit · resets 3am"): Digest => ({ ...d(), stuck: { at: now - ago, text } });
  const of = (x: Session, g: Digest) => { const c = toCard(x, g, now); return [c.lane, c.stuck]; };
  assert.deepEqual(of(s('idle'), at(15_000)), ['도는 중', '']);
  assert.deepEqual(of(s('idle'), at(21_000)), ['손이 필요한 것', "사용량 한도에 걸려 멈췄습니다. 넘어갈 계정이 없는 것으로 보입니다. (You've hit your weekly limit · resets 3am)"]);
  assert.deepEqual(of(s('idle'), at(21_000, 'Login reached its time limit · Please run /login')), ['손이 필요한 것', 'API 오류로 멈췄습니다. (Login reached its time limit · Please run /login)']);
  deps.ask = async () => verdict();
  const g = { ...d('물음 없는 보고입니다.'), stuck: { at: now - 15_000, text: '한도' } };
  toCard(s('idle'), g, now);
  await settle();
  assert.equal(toCard(s('idle'), g, now).lane, '도는 중');
  assert.equal(toCard(s('idle'), g, now + 10_000).lane, '손이 필요한 것');
  const w = (ago: number, waitingFor = 'input needed') => toCard({ ...s('window'), since: now - ago, waitingFor }, empty(), now).lane;
  assert.deepEqual([w(5000), w(21_000), w(5000, 'permission prompt')], ['도는 중', '손이 필요한 것', '손이 필요한 것']);
});

test('칸이 빠진 판정은 저장하지 않고, 한 세션의 오류가 다른 세션을 멈추지 않는다', async () => {
  for (const bad of [{}, { ...verdict(), title: undefined }, { ...verdict(), plans: undefined }, verdict({ ...raw, notes: undefined as never }), verdict({ ...raw, kind: '기타' as never })]) {
    deps.ask = async () => bad as Verdict;
    const c = await done(d(`깨질 보고 ${JSON.stringify(bad)}`));
    assert.deepEqual([c.lane, c.by], ['답할 것', 'failed']);
  }
  // 선택지 칸이 빠진 물음 창: 카드를 만들다 오류가 난다
  const file = (l: object) => { const p = join(mkdtempSync(join(tmpdir(), 'gj-')), 's.jsonl'); writeFileSync(p, `${JSON.stringify({ timestamp: new Date(T).toISOString(), ...l })}\n`); return p; };
  const broken = file({ type: 'assistant', message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'x', name: 'AskUserQuestion', input: { questions: [{ question: '?' }] } }] } }), good = file({ type: 'user', promptSource: 'typed', message: { content: '해줘' } });
  const cards = await board([{ ...s('window'), sid: 'broken', path: broken }, { ...s('working'), sid: 'good', path: good }]);
  assert.deepEqual(cards.map((c) => [c.sid, c.lane, c.by]), [['broken', '손이 필요한 것', 'failed'], ['good', '도는 중', 'none']]);
});

test('모델이 물음을 놓쳐도 마지막 줄의 물음은 올린다', async () => {
  deps.ask = async () => verdict();
  const c = await done(d('정리를 마쳤습니다.\n\n크롤러도 운영에 배포할까요?'));
  assert.deepEqual([c.lane, c.items.map((i) => [i.ask, i.kind, i.verified])], ['답할 것', [['크롤러도 운영에 배포할까요?', '승인', true]]]);
  assert.equal((await done(d('정리를 마쳤습니다. 더 필요하신 것이 있을까요?'))).lane, '끝남');
});

test('미루신 물음은 새 보고 없이 멈춰도 남고, 세션이 물은 적 없는 문장이면 단추를 주지 않는다', () => {
  const human = { at: T - 1, text: `2. 「문구를 바꿀까요?」 → 진행\n\n${HOLD}\n1. 「크롤러를 운영에 배포할까요?」\n3. 「운영 DB를 지울까요?」` };
  const c = toCard(s('idle'), { ...empty(), human, humans: [human], held: [{ at: T - 9, text: '1. 크롤러를 운영에 배포할까요?' }], open: true });
  assert.deepEqual([c.lane, c.items.map((i) => [i.said, i.vague])], ['답할 것', [['크롤러를 운영에 배포할까요?', false], ['운영 DB를 지울까요?', true]]]);
});

test('답을 읽고 보고까지 했는데 남아 있는 물음은 다시 보인다. 되물으신 물음이 영영 사라지지 않는다', async () => {
  deps.ask = async () => verdict();
  const q = '크롤러를 운영에 배포할까요?', hold = { at: T - 50, text: `1. 「문구를 바꿀까요?」 → 진행\n\n${HOLD}\n2. 「${q}」` }, before = [{ at: T - 60, text: `1. 문구를 바꿀까요?\n2. ${q}` }];
  const g = (n: number, human: string, report = ''): Digest => ({ ...empty(), human: { at: T + n, text: human }, humans: [hold, { at: T + n, text: human }], before, reports: report ? [{ at: T + n + 1, text: report }] : [] });
  const of = async (d: Digest) => { const c = await done(d); return [c.lane, c.items.map((i) => i.said), c.sent?.how]; };
  const id = toCard(s('idle'), g(-10, '고마워', '네.')).items[0]?.id ?? (await done(g(-10, '고마워', '네.'))).items[0].id, mark = (o: object) => answered.set([`a|${id}`], { how: 'sent', why: '', t: T, ...o });
  // 보내는 중이거나 아직 읽지 않았으면 다시 묻지 않는다
  mark({});
  assert.deepEqual(await of(g(-10, '고마워', '네.')), ['도는 중', [], 'sent']);
  // 읽고 답했는데 정하신 말이 아니었으면 물음이 돌아온다
  assert.deepEqual(await of(g(5, '이따 볼게요', '알겠습니다. 기다리겠습니다.')), ['답할 것', [q], undefined]);
  mark({ how: 'unknown', why: '모름' });
  assert.deepEqual(await of(g(-10, '고마워', '네.')), ['손이 필요한 것', [], 'unknown']);
  assert.deepEqual(await of(g(6, '터미널에서 하신 다른 말', '그 일을 마쳤습니다.')), ['답할 것', [q], undefined], '받았는지 모르던 답도 거기서 끝난다');
  // 똑똑히 정하셨으면 일이 끝난 뒤 「끝남」이다
  mark({ final: true });
  assert.deepEqual(await of(g(7, '네, 이제 진행해 주세요', '크롤러를 운영에 올렸습니다. 모두 끝났습니다.')), ['끝남', [], undefined]);
});

test('같은 물음을 뒤 보고에서 줄여 다시 물으면, 앞서 답하셨어도 다시 보인다', async () => {
  const quote = '크롤러를 운영에 배포할까요?';
  deps.ask = async () => verdict({ ...raw, quote });
  const before = [{ at: T - 60, text: quote }], g: Digest = { ...empty(), human: { at: T + 5, text: '크롤러가 뭔가요?' }, humans: [{ at: T + 5, text: '크롤러가 뭔가요?' }], before, reports: [{ at: T + 6, text: '매장 정보를 모으는 프로그램입니다. 크롤러 운영 배포는 답을 기다리고 있습니다.' }] };
  const c = await done(g), key = `a|${c.items[0].id}`;
  assert.deepEqual([c.lane, c.items[0].at], ['답할 것', T - 60], '앞 보고의 물음이다');
  answered.set([key], { how: 'sent', why: '', t: T + 1, final: true });
  assert.deepEqual([toCard(s('idle'), g)].map((x) => [x.lane, x.items.length]), [['답할 것', 1]]);
  answered.set([key], { how: 'sent', why: '', t: T + 8 });
  assert.equal(toCard(s('idle'), g).items.length, 0, '방금 보내신 답은 아직 읽지 않았다');
});

test('기록을 아직 다 읽지 못한 세션은 「읽는 중」이고, 멈췄다거나 끝났다고 하지 않는다', async () => {
  deps.ask = () => { throw new Error('부르면 안 됨'); };
  const c = toCard({ ...s('idle'), since: T }, null, Date.now(), true);
  assert.deepEqual([c.lane, c.by, c.key, c.at], ['읽는 중', 'pending', '', T]);
  const cut: Digest = { ...empty(), human: { at: T, text: '해줘' }, now: { at: T + 1, text: '파일을 고치는 중입니다.' }, open: true };
  assert.deepEqual([toCard(s('idle'), cut, Date.now(), true)].map((x) => [x.lane, x.stuck]), [['도는 중', '']]);
  assert.equal(toCard({ ...s('window'), waitingFor: 'permission prompt' }, null, Date.now(), true).lane, '손이 필요한 것', '창은 기록 없이도 안다');
});

test('늦게 읽히는 세션이 나머지를 기다리게 하지 않고, 상태가 그대로면 보이던 것도 그대로다', async () => {
  deps.ask = async () => verdict(raw);
  const f = join(mkdtempSync(join(tmpdir(), 'gj-')), 's.jsonl'), at = new Date(T).toISOString(), line = (o: object) => `${JSON.stringify({ timestamp: at, ...o })}\n`;
  const noise = line({ type: 'progress', x: 'ㅁ'.repeat(4000) }).repeat(2500), me = { ...s('idle'), sid: 'slow', path: f, since: T }, look = async (x = me) => { const [c] = await board([x]); return [c.lane, c.stuck]; };
  writeFileSync(f, `${line({ type: 'user', promptSource: 'typed', origin: { kind: 'human' }, message: { content: '해줘' } })}${noise}${line({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: '다 했습니다.' }] } })}`);
  sys.readFor = 0;
  try {
    assert.deepEqual(await look(), ['읽는 중', '']);
    sys.readFor = 20_000;
    deps.ask = async () => verdict();
    await look(); await settle();
    assert.deepEqual(await look(), ['끝남', '']);
    const work = line({ type: 'assistant', message: { stop_reason: 'tool_use', content: [{ type: 'text', text: '고치는 중' }] } });
    sys.readFor = 0;
    appendFileSync(f, noise);
    assert.deepEqual(await look(), ['끝남', ''], '쉬던 세션은 늦게 읽혀도 그대로다');
    await digest(f);
    appendFileSync(f, `${work}${noise}`);
    assert.equal((await look({ ...me, since: T + 9 }))[0], '도는 중', '그사이 움직인 세션은 다 읽을 때까지 끝났다고 하지 않는다');
  } finally { sys.readFor = 700; }
});

test('멈춘 세션과 창이 뜬 세션의 시각은 마지막 보고가 아니라 그 일이 생긴 때다', async () => {
  deps.ask = async () => verdict();
  const g = d('다 했습니다.'), late = T + 50_000, at = (c: ReturnType<typeof toCard>) => [c.lane, c.at];
  toCard(s('idle'), g); await settle();
  assert.deepEqual(at(toCard(s('idle'), g)), ['끝남', T]);
  assert.deepEqual(at(toCard(s('idle'), { ...g, stuck: { at: late, text: '사용량 한도' } }, late + 30_000)), ['손이 필요한 것', late]);
  assert.deepEqual(at(toCard({ ...s('idle'), since: late }, { ...g, open: true }, late + 30_000)), ['손이 필요한 것', late]);
  assert.deepEqual(at(toCard({ ...s('window'), waitingFor: 'permission prompt', since: late }, g, late + 1)), ['손이 필요한 것', late]);
});

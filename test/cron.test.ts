import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spoken, tooMany } from '../src/auto.ts';
import { next, ruleOf } from '../src/cron.ts';

const at = (s: string) => Date.parse(`${s}+09:00`), kst = (t: number | null) => (t ? new Date(t + 9 * 3600_000).toISOString().slice(0, 16) : null);
const on = (rule: string, from: string, zone = 'Asia/Seoul') => kst(next(rule, zone, at(from)));

test('5칸 cron 의 다음 때를 서울 시각으로 센다', () => {
  assert.equal(on('0 9 * * *', '2026-12-28T08:59:30'), '2026-12-28T09:00');
  assert.equal(on('0 9 * * *', '2026-12-28T09:00:00'), '2026-12-29T09:00', '막 돈 때는 다시 돌지 않는다');
  assert.equal(on('30 18 * * 1-5', '2026-12-25T19:00:00'), '2026-12-28T18:30', '금요일 저녁 다음은 월요일');
  assert.equal(on('0 0 1 * *', '2026-12-28T00:00:00'), '2027-01-01T00:00');
  assert.equal(on('0 0 29 2 *', '2026-12-28T00:00:00'), '2028-02-29T00:00');
  assert.equal(on('0 0 31 2 *', '2026-12-28T00:00:00'), null);
  assert.equal(on('10,40 8-10/2 * * *', '2026-12-28T08:41:00'), '2026-12-28T10:10');
  assert.equal(on('0 0 13 * 5', '2026-12-28T00:00:00'), '2027-01-01T00:00', '날짜와 요일을 둘 다 적으면 하나만 맞아도 된다(1월 1일이 금요일)');
  assert.equal(on('0 0 * * 7', '2026-12-28T00:00:00'), '2027-01-03T00:00', '7 도 일요일이다');
  assert.equal(on('0 9 * * *', '2026-12-28T10:00:00', 'UTC'), '2026-12-28T18:00');
  // 서머타임으로 사라진 02:30 은 그날 돌지 않는다
  assert.equal(new Date(next('30 2 * * *', 'America/New_York', Date.parse('2027-03-13T12:00Z'))!).toISOString(), '2027-03-15T06:30:00.000Z');
});
test('정품이 받는 말과 RRULE 을 cron 으로 바꾸고, 읽을 수 없으면 까닭을 말한다', () => {
  assert.deepEqual([ruleOf('hourly'), ruleOf('daily'), ruleOf('weekdays', '18:05'), ruleOf('weekly', '7:30', '5'), ruleOf(' */5  * * * * ')], ['0 * * * *', '0 9 * * *', '5 18 * * 1-5', '30 7 * * 5', '*/5 * * * *']);
  assert.deepEqual([ruleOf('RRULE:FREQ=WEEKLY;BYDAY=MO,FR;BYHOUR=8;BYMINUTE=15'), ruleOf('FREQ=DAILY;BYHOUR=7')], ['15 8 * * 1,5', '0 7 * * *']);
  const wrong: [string, string?, string?][] = [['* * * *'], ['60 * * * *'], ['*/0 * * * *'], ['5-1 * * * *'], ['a * * * *'], ['FREQ=DAILY;INTERVAL=2'], ['FREQ=MONTHLY'], ['daily', '25:00'], ['daily', '09:00', '1'], ['0 9 * * *', '10:00'], ['weekly', '09:00', '9']];
  for (const [rule, ...more] of wrong) assert.throws(() => ruleOf(rule, ...more), Error, rule);
});
test('언제 도는지 한 마디로 말하고, 어느 한도에 걸릴지 미리 안다', () => {
  assert.deepEqual(['*/5 * * * *', '0 9 * * *', '5 18 * * 1-5', '30 7 * * 5', '10 * * * *', '0 9,18 * * *'].map((r) => spoken(5, r)), ['5분마다', '매일 09:00에', '평일 18:05에', '매주 금요일 07:30에', '매시 10분에', '정해진 때(0 9,18 * * *)마다']);
  const from = at('2026-12-28T00:00:00');
  assert.deepEqual(['*/10 * * * *', '*/30 * * * *', '0 * * * *', '0 9 1 1 *', '0 0 31 2 *'].map((r) => tooMany(r, 'Asia/Seoul', from)), ['two', 'day', '', '', '']);
});

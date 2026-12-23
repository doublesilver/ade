import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply, digest, empty, humanText } from '../src/transcript.ts';

const ts = '2026-12-23T02:00:00.000Z';
const typed = (text: string) => ({ type: 'user', timestamp: ts, promptSource: 'typed', origin: { kind: 'human' }, message: { content: text } });
const say = (text: string, end = true) => ({ type: 'assistant', timestamp: ts, message: { stop_reason: end ? 'end_turn' : 'tool_use', content: [{ type: 'text', text }] } });
const queued = (prompt: string, kind: string) => ({ type: 'attachment', timestamp: ts, attachment: { type: 'queued_command', prompt, origin: { kind } } });

test('사람 글과 기계 글을 가른다', () => {
  assert.equal(humanText(typed('ㄱㄱ')), 'ㄱㄱ');
  assert.equal(humanText(queued('보류해 주세요', 'human')), '보류해 주세요');
  assert.equal(humanText(queued('워커가 끝났습니다', 'task-notification')), null);
  assert.equal(humanText(queued('다른 세션입니다', 'peer')), null);
  assert.equal(humanText(typed('[ccr] 직전 계정이 사용량 한도에 걸려 다른 계정으로 전환됐습니다.')), null);
  assert.equal(humanText(typed('\nYou have 1 orchestration message. Run `orca orchestration check`.')), null);
  assert.equal(humanText(typed('<command-name>/compact</command-name>')), null);
  assert.equal(humanText(typed('<command-name>/검수</command-name>')), '<command-name>/검수</command-name>');
  assert.equal(humanText({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x' }] } }), null);
  assert.equal(humanText(typed('[코디네이터] 이것은 승인이 아닙니다. 상태만 알려 주세요.')), null, '다른 세션이 터미널로 보낸 글');
  assert.equal(humanText({ type: 'user', isMeta: true, promptSource: 'typed', message: { content: '숨은 글' } }), null);
});

test('사람이 답하면 앞 물음은 사라지고, 기계 알림으로는 사라지지 않는다', () => {
  const d = empty();
  [typed('ingstory://message?channel=abc 이거 봐줘'), say('배포할까요?'), queued('워커 완료', 'task-notification'), say('워커 결과를 확인했습니다.')].forEach((l) => apply(d, l));
  assert.deepEqual(d.reports.map((r) => r.text), ['배포할까요?', '워커 결과를 확인했습니다.']);
  assert.equal(d.link, 'ingstory://message?channel=abc');
  apply(d, queued('진행해', 'human'));
  assert.equal(d.reports.length, 0);
  assert.equal(d.human?.text, '진행해');
  assert.deepEqual(d.before.map((r) => r.text), ['배포할까요?', '워커 결과를 확인했습니다.'], '줄임말의 원문을 찾을 수 있게 앞 보고를 남긴다');
});

test('진행 글이 아무리 많아도 끝맺은 보고를 밀어내지 않는다', () => {
  const d = empty();
  [typed('해줘'), say('배포할까요?'), ...Array.from({ length: 500 }, (_, i) => say(`진행 ${i}`, false))].forEach((l) => apply(d, l));
  assert.deepEqual([d.reports.map((r) => r.text), d.now?.text], [['배포할까요?'], '진행 499']);
});

test('한도·오류로 멈춘 것을 알고, 다시 움직이면 잊는다', () => {
  const d = empty();
  [typed('해줘'), say('첫 보고'), { ...say('사용량 한도에 걸렸습니다', false), isApiErrorMessage: true }].forEach((l) => apply(d, l));
  assert.deepEqual([d.stuck?.text, d.reports.length], ['사용량 한도에 걸렸습니다', 1]);
  apply(d, say('이어서 합니다', false));
  assert.equal(d.stuck, null);
});

test('선택지 창은 답할 때까지만 열려 있다', () => {
  const d = empty();
  apply(d, { type: 'assistant', timestamp: ts, message: { content: [{ type: 'tool_use', name: 'AskUserQuestion', id: 't1', input: { questions: [{ question: '어느 색?', options: [{ label: '빨강' }] }] } }] } });
  assert.equal(d.ask?.questions[0].question, '어느 색?');
  apply(d, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } });
  assert.equal(d.ask, null);
});

test('늘어난 부분만 이어 읽어도 한글과 줄이 깨지지 않고, 파일이 다시 쓰이면 처음부터 읽는다', async () => {
  const p = join(mkdtempSync(join(tmpdir(), 'gj-')), 's.jsonl');
  const line = Buffer.from(`${JSON.stringify(say('한글 보고입니다'))}\n`);
  writeFileSync(p, `${JSON.stringify(typed('시작'))}\n`);
  await digest(p);
  appendFileSync(p, line.subarray(0, 120));
  assert.equal((await digest(p)).reports.length, 0);
  appendFileSync(p, line.subarray(120));
  assert.equal((await digest(p)).reports[0].text, '한글 보고입니다');
  writeFileSync(p, `${JSON.stringify(typed('새로'))}\n`);
  const d = await digest(p);
  assert.equal(d.human?.text, '새로');
  assert.equal(d.reports.length, 0);
});

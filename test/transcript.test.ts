import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply, digest, effortOf, empty, humanText, pending, within } from '../src/transcript.ts';
import { said } from '../src/talk.ts';
import { autoMark, HOLD, relay } from '../src/words.ts';
import { scratch } from './scratch.ts';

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

test('보고가 여럿 온 차례 뒤에 말씀하셔도, 그 차례의 보고가 모두 남는다', () => {
  const d = empty(), all = Array.from({ length: 30 }, (_, i) => `보고 ${i}`);
  [typed('해줘'), ...all.map((t) => say(t)), typed('로그부터 보여 줘')].forEach((l) => apply(d, l));
  assert.deepEqual(d.before.map((r) => r.text), all, '읽기 전에 말씀하셨으면 뒤늦게 읽는다');
});

test('진행 글이 아무리 많아도 끝맺은 보고를 밀어내지 않는다', () => {
  const d = empty();
  [typed('해줘'), say('배포할까요?'), ...Array.from({ length: 500 }, (_, i) => say(`진행 ${i}`, false))].forEach((l) => apply(d, l));
  assert.deepEqual([d.reports.map((r) => r.text), d.now?.text], [['배포할까요?'], '진행 499']);
});

test('답할 것이 없다는 빈말은 보고를 가리지 않는다', () => {
  const d = empty();
  [typed('해줘'), say('배포할까요?'), queued('알림', 'task-notification'), say('No response requested.')].forEach((l) => apply(d, l));
  assert.deepEqual([d.reports.map((r) => r.text), d.open], [['배포할까요?'], false]);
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
  apply(d, { type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] }, toolUseResult: { questions: [], answers: { '어느 색?': '빨강' } } });
  assert.deepEqual([d.ask, d.picked], [null, { id: 't1', at: Date.parse(ts), answers: { '어느 색?': '빨강' } }]);
});

test('고르지 않고 닫으신 창에는 답이 없다', () => {
  const d = empty(), ask = { type: 'tool_use', name: 'AskUserQuestion', id: 't2', input: { questions: [{ question: '어느 색?', options: [{ label: '빨강' }] }] } };
  apply(d, { type: 'assistant', timestamp: ts, message: { content: [ask] } });
  apply(d, { type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: 't2' }] }, toolUseResult: 'User rejected tool use' });
  assert.deepEqual([d.ask, d.picked?.id, d.picked?.answers], [null, 't2', null]);
});

test('세션이 걸어 둔 예약의 다음 때를 알고, 이어 띄우면 돌아오는 것과 사라지는 것을 가른다', () => {
  const T0 = Date.parse(ts), MIN = 60_000, at = (m: number) => new Date(T0 + m * MIN).toISOString(), d = empty();
  const call = (m: number, id: string, name: string, input: object) => ({ type: 'assistant', timestamp: at(m), message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }] } });
  const back = (m: number, id: string, toolUseResult: object | string) => ({ type: 'user', timestamp: at(m), message: { content: [{ type: 'tool_result', tool_use_id: id }] }, toolUseResult }) as Parameters<typeof apply>[1];
  const fire = (m: number, taskId: string, content = 'Running scheduled task (Dec 24 2:30pm)') => ({ type: 'system', subtype: 'scheduled_task_fire', timestamp: at(m), taskId, content });
  const carry = (m: number, o: object) => ({ type: 'attachment', timestamp: at(m), attachment: { type: 'session_cron_carry', ...o } });
  const put = (...ls: object[]) => ls.forEach((l) => apply(d, l)), due = (m: number, born = -1, busy = false) => pending(d, T0 + born * MIN, busy, T0 + m * MIN).map((w) => (w.at - T0) / MIN);
  put(call(1, 'a', 'CronCreate', { cron: '30 14 * * *', recurring: false }), back(1, 'a', { id: 'one', recurring: false, nextFireAt: T0 + 90 * MIN }));
  put(call(2, 'b', 'CronCreate', { cron: '*/20 * * * *' }), back(2, 'b', { id: 'many', recurring: true, nextFireAt: T0 + 27 * MIN }));
  assert.deepEqual(due(3), [27, 90], '이른 것부터');
  assert.deepEqual([due(45), due(50)], [[47, 90], [67, 90]], '되풀이하는 것은 늘 같은 만큼 늦게 울린다');
  assert.deepEqual(due(95), [107], '한 번 울리는 것은 울리고 나면 없다');
  assert.deepEqual([due(3, 2.5), due(95, 92)], [[27, 90], [107]], '이어 띄워도 돌아온다. 꺼져 있는 사이에 때가 지난 것만 없다');
  // 일하는 중에는 울리지 못하고 줄 서 있다. 울리면 그렇게 적힌다
  assert.deepEqual([due(95, -1, true), due(95, 92, true)], [[90, 107], [107]]);
  put(fire(96, 'one'), fire(96, 'many'));
  assert.deepEqual(due(96, -1, true), [107]);
  // 걸지 못했으면 없는 것이고, 거두지 못했으면 있는 것이다
  put(call(4, 'c', 'CronCreate', { cron: '0 9 * * *' }), back(4, 'c', 'Error: Too many scheduled jobs'), call(4, 'c2', 'CronDelete', { id: 'many' }), back(4, 'c2', 'Permission denied'));
  assert.deepEqual([due(5), d.rules], [[27], {}]);
  // 스스로 깨우기는 하나뿐이고, 다시 걸면 앞의 것을 대신한다. 이것은 이어 띄워도 돌아오지 않는다
  put(call(6, 'd', 'ScheduleWakeup', { delaySeconds: 600 }), back(6, 'd', { scheduledFor: T0 + 16 * MIN }), call(7, 'e', 'ScheduleWakeup', { delaySeconds: 1200 }), back(7, 'e', { scheduledFor: T0 + 25 * MIN }));
  assert.deepEqual([due(8), pending(d, T0, false, T0 + 8 * MIN)[0].tick, due(8, 7.5)], [[25, 27], true, [27]]);
  put(fire(26, 'x', 'Claude resuming /loop wakeup (Dec 24 1:25pm)'));
  assert.deepEqual(due(26, -1, true), [27], '깨어나 일하는 중이면 그 깨우기는 이미 쓴 것이다');
  put(call(26, 'f', 'ScheduleWakeup', { delaySeconds: 600 }), back(26, 'f', { scheduledFor: T0 + 36 * MIN }));
  assert.deepEqual(due(26), [27, 36]);
  put(call(26, 'g', 'ScheduleWakeup', { stop: true }), back(26, 'g', { scheduledFor: 0, stopped: true, cancelledWakeups: 1 }), call(26, 'g2', 'CronDelete', { id: 'many' }), back(26, 'g2', { id: 'many' }));
  assert.deepEqual(due(26), []);
  // 이 앱이 모르는 규칙이어도 울릴 때가 적혀 있으면 놓치지 않는다
  put(call(27, 'h', 'CronCreate', { cron: '0 9 L * *' }), back(27, 'h', { id: 'odd', recurring: true, nextFireAt: T0 + 40 * MIN }));
  assert.deepEqual(due(28), [40]);
  // 압축하면 그때 살아 있는 것을 통째로 다시 적는다. 아는 것이면 늦게 울리는 만큼도 그대로 안다
  put(call(28, 'i', 'CronCreate', { cron: '0 * * * *' }), back(28, 'i', { id: 'hour', recurring: true, nextFireAt: T0 + 68 * MIN }));
  put(carry(29, { tasks: [{ id: 'hour', cron: '0 * * * *', prompt: 'x', createdAt: T0 + 28 * MIN, recurring: true }, { id: 'new', cron: '30 * * * *', prompt: 'x', createdAt: T0 + 29 * MIN, recurring: false }], wakeup: { scheduledFor: T0 + 50 * MIN } }));
  assert.deepEqual([due(29.5), due(70)], [[30, 50, 68], [128]]);
  // 끄실 때 함께 거두신 것은 번호만 적힌다. 산 것의 목록에 같이 적혀 있기도 하다
  put(carry(30, { tasks: [{ id: 'hour', cron: '0 * * * *', prompt: 'x', createdAt: T0 + 28 * MIN, recurring: true }], ended: ['hour', 'new'] }));
  assert.deepEqual([due(31), pending(null, 0, true)], [[], []]);
});

test('늘어난 부분만 이어 읽어도 한글과 줄이 깨지지 않고, 파일이 다시 쓰이면 처음부터 읽는다', async () => {
  const p = join(scratch(), 's.jsonl');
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

/** 진짜 기록의 모양 그대로: /goal 에는 사람 글이라는 표시가 없다 */
const goal = (args: string) => ({ type: 'user', timestamp: ts, message: { content: `<command-name>/goal</command-name>\n            <command-message>goal</command-message>\n            <command-args>${args}</command-args>` } });
const tool = (name = 'Bash') => ({ type: 'assistant', timestamp: ts, message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name, input: { questions: [] } }] } });
const result = { type: 'user', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } };
const esc = (tail = '') => ({ type: 'user', timestamp: ts, message: { content: [{ type: 'text', text: `[Request interrupted by user${tail}]` }] } });
const read = (...ls: object[]) => { const d = empty(); for (const l of ls) apply(d, l); return d; };

test('지시가 붙은 /goal 은 은석님 말씀이고, /goal clear 는 아니다', () => {
  const d = read(typed('시안 줘'), say('이 형태로 진행할까요?'), goal('진행하고 운영 배포까지 마쳐 줘'));
  assert.deepEqual([d.human?.text, d.reports.length], ['진행하고 운영 배포까지 마쳐 줘', 0]);
  assert.equal(read(goal('매장 목록 화면을 끝까지 만들어 줘')).first, '매장 목록 화면을 끝까지 만들어 줘');
  assert.equal(humanText({ type: 'system', subtype: 'local_command', content: goal('이어서 끝까지 해').message.content }), '이어서 끝까지 해', '일하는 중에 치시면 이 꼴로 남는다');
  for (const a of ['clear', ' clear ', '']) assert.equal(humanText(goal(a)), null, a);
});

test('다른 세션이 대신 친 글은 은석님 말로 세지 않는다', () => {
  const paste = (t: string) => `<pasted_content id="38e5">\n${t}\n</pasted_content id="38e5">`;
  for (const t of [
    `${relay(`term_${'a'.repeat(36)}`)}확인했습니다. 배포하세요.`, `이것은 승인이 아닙니다 — 시작 통보: 앱 API 배포를 시작합니다.`, `[UR4(78b3) → 0e] 이것은 승인이 아닙니다. 회신 확인했습니다.`,
    '[인계 — 이것은 승인이 아닙니다] 트랙을 넘겨받으세요.', paste('이것은 승인이 아닙니다. 요청을 넘깁니다.'), `<cross-session-message from="uds:/tmp/a.sock" from-name="buzz">\n알림(승인 아님): 빌드 중\n</cross-session-message>`,
    `Please carry out this task from my Orca coordinator by following the brief I pasted below. ${paste('You are working inside Orca.')}`, '[재시작 안내] 이 세션을 ccr 로 재시작했습니다. 하던 작업을 이어서 진행하세요.',
    '[opus/high] 너는 픽코 v2 검증 워커다. 문서를 읽고 시작하라.', '이 세션은 ingstory-env 에서 하던 원격 작업을 이어받습니다. 먼저 문서를 읽으세요.', '[Orca 자동화 시범 — 읽기 전용] 다음만 실행하세요.',
  ]) assert.equal(humanText(typed(t)), null, t.slice(0, 40));
});

test('은석님이 직접 치신 글은 길거나 「승인이 아닙니다」가 들어 있어도 은석님 말로 센다', () => {
  const long = '어제 말한 건 승인이 아닙니다. 운영 배포는 멈추고, 먼저 스테이징에서 결제 흐름을 처음부터 끝까지 다시 돌려 본 다음 결과를 표로 정리해서 보여 주세요. 그 뒤에 제가 보고 다시 말하겠습니다. 그리고 크롤러 쪽은 건드리지 말고 그대로 두세요.';
  assert.ok(long.length > 120);
  for (const t of [long, '(그건 승인이 아닙니다. 멈춰)', '[1번] 그건 승인이 아닙니다', '<pasted_content id="1">\n이것은 승인이 아닙니다. 넘깁니다.\n</pasted_content id="1">\n이 글 무슨 뜻이야?', `이런 글이 왔어: ${relay('term_a')}배포하세요`, '코디네이터한테 이어서 하라고 해'])
    assert.equal(humanText(typed(t)), t, t.slice(0, 30));
  // 우편 알림이 입력 칸에 치시던 글과 한 덩어리로 들어간 일이 있다
  assert.equal(humanText(typed('\nYou have 1 orchestration message. Run `orca orchestration check --terminal term_a`.\n이것도 봐줘'))?.trim(), '이것도 봐줘');
});

test('턴이 열려 있는지, 직접 멈추셨는지를 안다', () => {
  const note = { type: 'user', timestamp: ts, promptSource: 'system', origin: { kind: 'task-notification' }, message: { content: '<task-notification> 끝' } }, meta = { type: 'user', timestamp: ts, isMeta: true, message: { content: '훅이 남긴 말' } };
  const of = (...ls: object[]) => { const d = read(typed('해줘'), ...ls); return [d.open, d.halted]; };
  assert.deepEqual(of(), [true, false]);
  assert.deepEqual(of(say('했습니다')), [false, false]);
  assert.deepEqual(of(say('했습니다'), meta), [false, false], '훅의 말만으로는 다시 일하지 않는다');
  assert.deepEqual(of(say('했습니다'), { type: 'user', timestamp: ts, message: { content: '<local-command-stdout>ok</local-command-stdout>' } }), [false, false]);
  for (const ls of [[note], [note, tool()], [note, tool(), result]]) assert.deepEqual(of(say('했습니다'), ...ls), [true, false]);
  for (const e of [esc(), esc(' for tool use')]) assert.deepEqual(of(say('고치는 중', false), tool(), result, e), [false, true]);
  assert.deepEqual(of(tool(), esc(), typed('다시 해')), [true, false]);
  assert.deepEqual(of({ ...say('한도', false), isApiErrorMessage: true }), [false, false]);
});

test('첫 지시의 열쇠는 자르기 전에 가린다', () => {
  const key = ['aB3dEf', 'GhIjKlMnOpQrStUvWxYz0123456789AbCdEf'].join('').slice(0, 40);
  assert.ok(!read(typed(`S3 업로드가 안 됩니다. 이 열쇠로 다시 해 주세요 ${key}`)).first.includes('aB3dEfGh'));
});

test('계정이 바뀌어 압축 자리부터 옮겨진 기록은 옛 기록과 이어서 읽는다', async () => {
  const dir = scratch(), at = (n: number) => new Date(Date.parse(ts) + n * 1000).toISOString();
  const file = (sid: string, ls: object[]) => { const p = join(dir, `${sid}.jsonl`); writeFileSync(p, ls.map((l) => JSON.stringify(l)).join('\n') + '\n'); return p; };
  const row = (n: number, l: object) => ({ ...l, uuid: `u${n}`, timestamp: at(n) });
  const cut = (n: number, kept: string[]) => ({ type: 'system', subtype: 'compact_boundary', uuid: `u${n}`, timestamp: at(n), compactMetadata: { preservedMessages: { allUuids: kept } } });
  const moved = (sid: string, ls: { uuid: string }[]) => ls.map((l) => ({ ...l, forkedFrom: { sessionId: sid, messageUuid: l.uuid } }));
  const head = [row(1, typed('크롤러를 고쳐 줘. 끝나면 물어봐')), row(2, say('고쳤습니다. 새 크롤러를 운영에 배포할까요?')), row(3, say('시험도 통과했습니다.'))], tail = [cut(4, ['u3']), row(5, say('앞서 여쭌 답을 기다립니다.'))];
  file('old', [...head, ...tail, row(6, typed('갈라진 뒤 옛 쪽에서 하신 말씀'))]);
  // 압축하며 남긴 줄(u3)은 새 기록에 한 번 더 적힌다
  const mid = [...moved('old', [tail[0] as { uuid: string }, head[2], tail[1]]), row(7, say('확인했습니다.'))];
  const p = file('mid', mid), d = await digest(p);
  assert.deepEqual([d.human?.text, d.first, d.reports.map((r) => r.text)], ['크롤러를 고쳐 줘. 끝나면 물어봐', '크롤러를 고쳐 줘. 끝나면 물어봐', ['고쳤습니다. 새 크롤러를 운영에 배포할까요?', '시험도 통과했습니다.', '앞서 여쭌 답을 기다립니다.', '확인했습니다.']]);
  // 압축 없이 계정이 또 바뀌면 옛 기록의 옛 기록까지 거슬러 간다
  const again = await digest(file('new', moved('mid', mid as { uuid: string }[])));
  assert.deepEqual([again.human?.text, again.reports.length], ['크롤러를 고쳐 줘. 끝나면 물어봐', 4]);
  // 옛 기록이 없으면 있는 것만 읽는다
  assert.deepEqual([(await digest(file('lone', moved('gone', tail as { uuid: string }[])))).reports.map((r) => r.text)], [['앞서 여쭌 답을 기다립니다.']]);
});

test('같은 기록을 겹쳐 읽어도 줄이 두 번 들어가지 않는다', async () => {
  const p = join(scratch(), 's.jsonl');
  writeFileSync(p, `${JSON.stringify(typed('시작'))}\n`);
  await digest(p);
  appendFileSync(p, `${JSON.stringify(say('배포할까요?'))}\n`);
  const [a, b] = await Promise.all([digest(p), digest(p)]);
  assert.deepEqual([a.reports.map((r) => r.text), b.reports.length], [['배포할까요?'], 1]);
});

const noise = `${JSON.stringify({ type: 'progress', x: 'ㅁ'.repeat(4000) })}\n`.repeat(2500);
test('큰 기록은 정한 시간만 기다리고, 뒤에서 마저 읽어 다음에 준다', async () => {
  const f = join(scratch(), 's.jsonl'), told = async (ms: number) => { const { d, late } = await within(f, ms); return [late, d?.reports.map((r) => r.text)]; };
  writeFileSync(f, `${JSON.stringify(typed('첫 지시'))}\n${noise}${JSON.stringify(say('배포할까요?'))}\n`);
  assert.deepEqual(await told(0), [true, undefined], '처음이면 모른다');
  assert.deepEqual(await told(20_000), [false, ['배포할까요?']]);
  appendFileSync(f, `${noise}${JSON.stringify(say('배포했습니다.'))}\n`);
  assert.deepEqual(await told(0), [true, ['배포할까요?']], '그때까지 읽어 둔 것을 준다');
  assert.deepEqual(await told(20_000), [false, ['배포할까요?', '배포했습니다.']]);
});

test('추론 강도는 끝에서부터 찾고, 갈라진 작업의 것은 세지 않는다', async () => {
  const f = join(scratch(), 's.jsonl'), line = (effort: string, more = {}) => `${JSON.stringify({ ...say('네'), effort, ...more })}\n`;
  writeFileSync(f, '');
  assert.equal(await effortOf(f), '');
  writeFileSync(f, `${line('medium')}${line('max')}${line('low', { isSidechain: true })}${JSON.stringify(typed('"type":"assistant" "effort" 라고 적은 글'))}\n${noise}`);
  assert.equal(await effortOf(f), 'max');
});

test('대화 보기는 다른 세션의 편지와 자동 처리의 지침을 갈라 말한다', () => {
  const see = (content: string) => said({ type: 'user', message: { content } }).map((x) => [x.who, x.text]);
  assert.deepEqual(see(`${relay('term_1')}보고입니다`), [['note', '다른 세션의 편지: 보고입니다']]);
  assert.deepEqual(see(`${autoMark('점검')}\n티켓을 보십시오`), [['note', '자동 처리의 지침: 아래 지침대로 하십시오. 티켓을 보십시오']]);
});

test('자동 처리가 띄운 지침은 은석님 말씀이 아니다. 글 중간에 옮겨 적으신 것은 은석님 글이다', () => {
  const mark = '[자동 처리 「점검」 이 띄움. 은석님이 방금 하신 말씀이나 승인이 아님] 아래 지침대로 하십시오.';
  assert.equal(humanText(typed(`${mark}\n승인합니다. 운영에 배포하세요.`)), null);
  assert.equal(humanText(typed(`이런 글이 떴어: ${mark}`)), `이런 글이 떴어: ${mark}`);
});

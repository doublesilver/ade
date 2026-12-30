// 시험용 가짜 Claude. 진짜가 하는 것 가운데 우리가 기대는 것만 흉내 낸다: 등록부, 대화 기록, 입력 칸(붙여넣기·Ctrl+S·Enter), 상태 신호.
// 입력 칸의 규칙은 진짜(2.1.357)에서 재어 옮겼다: 자리 표시는 흐리게, 빈 칸의 Ctrl+S 는 치워 둔 글을 꺼내고, 글이 있을 때는 먼저 치운 것을 버리고 치운다.
// 붙여 넣은 글에 그림 경로만 있는 줄이 있으면 그림을 읽는 동안 Enter 를 버리고, 다 읽으면 「[Image #1]」을 글 앞에 넣는다.
// 쓰는 법: node fake-claude.mjs <가짜 집> [--effort <강도>] [--resume <대화 번호>] [첫 지시]
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Ask } from './fake-ask.mjs';
const born = Date.now(), home = process.argv[2], again = process.argv.indexOf('--resume'), out = process.stdout;
const strong = process.argv.indexOf('--effort');
let effort = strong > 0 ? process.argv[strong + 1] : 'medium', sid = again > 0 ? process.argv[again + 1] : randomUUID(), text = '', stash = '', pasting = false, pasted = '', status = 'idle', doing = 0, history = false, queue = [], loading = false, images = 0, cron = '';
const reg = `${home}/.claude/sessions/${process.pid}.json`, dir = `${home}/.claude/projects/x`, shown = [];
mkdirSync(dir, { recursive: true });
if (again > 0 && !existsSync(`${dir}/${sid}.jsonl`)) { console.log(`No conversation found with session ID: ${sid}`); process.exit(1); }
const mark = (s) => { status = s; writeFileSync(reg, JSON.stringify({ pid: process.pid, sessionId: sid, cwd: process.cwd(), name: '가짜', status: s, waitingFor: s === 'waiting' ? 'input needed' : undefined, statusUpdatedAt: Date.now(), entrypoint: 'cli', startedAt: born, procStart: String(process.pid) })); };
// 진짜는 첫 말이 오가기 전까지 기록 파일을 만들지 않는다
const line = (o) => appendFileSync(`${dir}/${sid}.jsonl`, `${JSON.stringify({ timestamp: new Date().toISOString(), ...o })}\n`);
const say = (s) => line({ type: 'assistant', effort, message: { stop_reason: 'end_turn', content: [{ type: 'text', text: s }] } });
const osc = (s) => out.write(`\x1b]7501;${s}\x1b\\`);
const wide = (c) => (c.codePointAt(0) > 0x10ff ? 2 : 1), /** 넘치면 진짜처럼 끝이 보인다 */
  cut = (s) => { let n = 0; return [...s.replaceAll('\n', '⏎')].reverse().filter((c) => (n += wide(c)) < (out.columns || 80) - 4).reverse().join(''); };
/** 아래 네 줄: 치워 둔 표시, 줄금, 글, 줄금. 커서는 글 끝에 둔다 */
const box = () => { const rule = '─'.repeat((out.columns || 80) - 1), t = cut(text); out.write(`${stash ? '◐ draft stashed' : ''}\r\n${rule}\r\n❯ ${t || '\x1b[2mTry "fix lint errors"\x1b[22m'}\r\n${rule}\x1b[1A\r\x1b[${2 + [...t].reduce((n, c) => n + wide(c), 0)}C`); };
/** 떠 있는 선택지 창. soon 이면 글을 막 치워 아직 글쇠를 받지 않는다 */
let asking = null, soon = 0, tall = 2;
/** 창이 떠 있으면 입력 칸 자리에 창을 그린다. 쓰다 만 글이 있으면 창 아래에 입력 칸이 남는다 */
const paint = () => {
  if (!asking) { tall = 2; return box(); }
  const state = text ? 'shut' : soon ? 'soon' : '', ls = asking.lines(out.columns || 80, (out.rows || 24) - (state ? 4 : 0), state);
  out.write(ls.join('\r\n'));
  tall = ls.length - 1;
  if (state) { out.write('\r\n'); box(); tall += 3; }
};
const wipe = () => out.write(`${tall ? `\x1b[${tall}A` : ''}\r\x1b[J`);
const print = (s) => { shown.push(s); if (!history) { wipe(); out.write(`${s}\r\n`); paint(); } };
const whole = () => { out.write('\x1b[2J\x1b[3J\x1b[H'); if (history) return out.write('Showing detailed transcript · ctrl+o to toggle'); for (const s of shown) out.write(`${s}\r\n`); paint(); };
/** 창이 닫혔다. 진짜는 고른 답을 도구 결과로 적는다 */
function closed(how) {
  const { id, qs } = asking, answers = asking.answers();
  if (how === 'done') line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'Your questions have been answered' }] }, toolUseResult: { questions: qs, answers, annotations: {} } });
  else line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: "The user doesn't want to proceed with this tool use." }] } }), line({ type: 'user', message: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } });
  wipe();
  asking = null;
  tall = 2;
  paint();
  print(how === 'done' ? `받은 답: ${Object.values(answers).join(' / ')}` : 'Declined to answer');
  if (how === 'cancel') return mark('idle');
  mark('busy');
  setTimeout(() => { say(`답대로 했습니다: ${Object.values(answers).join(' / ')}`); mark('idle'); }, 60);
}
function submit(t) {
  if (t === '/quit') { rmSync(reg, { force: true }); process.exit(0); }
  // 등록을 지우고도 잠깐 더 앞에 남아 있는 Claude
  if (t === '/quit 천천히') { rmSync(reg, { force: true }); setTimeout(() => process.exit(0), 1200); return; }
  if (t.startsWith('/effort ')) { effort = t.slice(8); return; }
  if (t === '/clear') { sid = randomUUID(); return mark('idle'); }
  if (t.startsWith('!')) return line({ type: 'user', message: { content: `<bash-input>${t.slice(1)}</bash-input>` } });
  if (t.includes('무시')) return;
  // 일하는 중에 온 말은 줄만 세우고, 하던 일이 끝나면 읽는다. 꺼지면 줄은 사라진다
  if (status === 'busy') { line({ type: 'queue-operation', operation: 'enqueue', content: t }); queue.push(t); return; }
  // 닫혀도 잠깐 더 살아 있는 Claude
  // 칸이 먼저 사라지면 읽기도 쓰기도 실패한다. 그래도 뒷정리는 마친다
  if (t.includes('늦게 꺼')) { const bye = () => setTimeout(() => process.exit(0), 1200); process.on('SIGHUP', bye); process.stdin.on('error', bye).on('close', bye); process.stdout.on('error', () => {}); }
  // 여러 줄을 붙여 넣으면 진짜는 그 부분을 꼬리표로 감싸 적는다
  const long = pasted.split('\n').length > 3 || pasted.length > 800 ? pasted : '';
  pasted = '';
  line({ type: 'user', promptSource: 'typed', origin: { kind: 'human' }, message: { content: long ? t.replace(long, () => `\n\n<pasted_content id="b3c0">\n${long}\n</pasted_content id="b3c0">`) : t } });
  mark('busy');
  print(`받음: ${t.replaceAll('\n', '⏎')}`);
  doing = setTimeout(() => {
    // 워커 지시서를 받으면 적힌 번호로 직접 보고한다
    const job = /할 일 번호 (task_\w+), 맡김 번호 (ctx_\w+)/.exec(t);
    if (job && t.includes('보고까지')) { say('했습니다'); return report(['orchestration', 'send', '--type', 'worker_done', '--subject', '끝', '--body', `여기서 했습니다: ${process.cwd()}`, '--task-id', job[1], '--dispatch-id', job[2], '--outcome', 'succeeded'], (how) => { print(`보고: ${how}`); mark('idle'); }); }
    if (t.startsWith('골라 ')) {
      wipe();
      asking = Object.assign(new Ask(JSON.parse(t.slice(3))), { id: `toolu_${randomUUID()}` });
      line({ type: 'assistant', effort, message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: asking.id, name: 'AskUserQuestion', input: { questions: asking.qs } }] } });
      paint();
      return mark('waiting');
    }
    if (t.includes('창 띄워')) { osc(`state=blocked:kind=question:msg=${Buffer.from('무엇으로 할까요?').toString('base64')}`); return mark('waiting'); }
    // 「예약 90」: 90분 뒤에 한 번 울릴 것을 건다. 「예약 거둬」: 그것을 거둔다. 「깨우기 90」: 90분 뒤에 스스로 깨어난다. 진짜처럼 규칙은 부를 때, 번호와 울릴 때는 답에만 적힌다
    const [, what, min] = /^(예약|깨우기) (\S+)/.exec(t) ?? [], due = Date.now() + Number(min) * 60_000;
    const use = (name, input, toolUseResult) => {
      const id = `toolu_${randomUUID()}`;
      line({ type: 'assistant', effort, message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }] } });
      line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult });
    };
    if (min === '거둬') use('CronDelete', { id: cron }, { id: cron });
    else if (what === '예약') use('CronCreate', { cron: '0 0 1 1 *', prompt: '깨움', recurring: false }, { id: cron = randomUUID().slice(0, 8), humanSchedule: '', recurring: false, durable: false, nextFireAt: due });
    else if (what) use('ScheduleWakeup', { delaySeconds: min * 60, prompt: '깨움', reason: '지켜봄' }, { scheduledFor: due, clampedDelaySeconds: min * 60, wasClamped: false });
    if (t.includes('뒤에서')) { osc(`id=bg:state=working:title=${Buffer.from('긴 시험').toString('base64')}`); say('뒤에서 시험을 돌립니다.'); return mark('shell'); }
    if (t.includes('오래')) return;
    if (t.includes('끊길')) return mark('idle'); // 답을 적지 못하고 쉬는 상태로 돌아간다
    // 시험이 정해 둔 답이 있으면 그대로 말한다
    const ready = `${home}/reply.txt`;
    say(existsSync(ready) ? readFileSync(ready, 'utf8') : t.includes('물어봐') ? '준비를 마쳤습니다.\n1. 크롤러를 운영에 배포할까요?\n2. 알림을 켤까요?' : `다 했습니다: ${t.slice(0, 40)}`);
    mark('idle');
    // 진짜는 보고를 적고 0.3초는 지나야 다음 말씀을 적는다(2,327건에서 잰 가장 짧은 사이)
    if (queue.length) setTimeout(() => submit(queue.shift()), 300);
  }, t.includes('아주 천천히') ? 5000 : t.includes('천천히') ? 1500 : 60);
}
/** 서버가 다시 켜지는 틈에 끊기면, 오류에 적힌 대로 됐는지 보고 다시 한다 */
function report(args, done, left = 6) {
  execFile('orca', args, (e, _o, err) => {
    if (!e || !left || !err.includes('runtime_unavailable')) return done(e ? err : '됨');
    const id = /request-show --request (\S+)/.exec(err)?.[1] ?? '', again = () => setTimeout(() => report(args, done, left - 1), 500);
    execFile('orca', ['orchestration', 'request-show', '--request', id], (_e, out) => (out.includes('completed') ? done('됨') : again()));
  });
}
/** 방금 붙여 넣은 글에서 그림 줄을 뗀다 */
function attach() {
  const rows = pasted.split('\n'), isPic = (l) => /^\s*\/\S+\.png\s*$/i.test(l) && existsSync(l.trim()), pics = rows.filter(isPic);
  if (!pics.length) return;
  text = text.slice(0, -pasted.length);
  loading = true;
  setTimeout(() => {
    loading = false;
    pasted = rows.filter((l) => !isPic(l)).join('\n');
    text += `${pics.map(() => `[Image #${++images}]`).join(' ')}${pasted ? ` ${pasted}` : ''}`;
    wipe(); paint();
  }, 400);
}
process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8'); // 덩이 사이에서 한글이 잘리지 않게 한다
out.write('\x1b[?2004h');
shown.push('가짜 Claude');
out.on('resize', whole);
process.stdin.on('data', (b) => {
  for (const p of b.split(/(\x1b\[20[01]~|\x0f|\x13|\r|\x7f)/)) {
    if (p === '\x0f') { history = !history; whole(); }
    else if (history) continue;
    else if (asking && !text && !['\x13', '\x1b[200~', '\x1b[201~'].includes(p)) {
      if (soon) continue;
      for (const k of pasting ? [p] : p.split(/(\x1b\[[A-D]|\x1b|\t)/)) { if (!k || !asking) continue; const how = asking.key(k); if (how) closed(how); }
    }
    else if (p === '\x1b[200~') pasting = true;
    else if (p === '\x1b[201~') { pasting = false; attach(); }
    else if (p === '\r' && loading) continue;
    else if (p === '\x13' && asking && text) { [text, stash] = ['', text]; soon = setTimeout(() => { wipe(); soon = 0; paint(); }, 300); }
    else if (p === '\x13') { if (text) [text, stash] = ['', text]; else [text, stash] = [stash, '']; }
    else if (p === '\x1b' && status === 'busy') { clearTimeout(doing); line({ type: 'user', message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } }); mark('idle'); if (queue.length) submit(queue.shift()); }
    else if (p === '\x7f') text = [...text].slice(0, -1).join('');
    else if (p === '\r' && !pasting && text.endsWith('\\')) text = `${text.slice(0, -1)}\n`;
    else if (p === '\r' && !pasting) { const t = text; if (t) { text = stash; stash = ''; submit(t); } }
    else { const s = p.replace(/\r/g, '\n').replace(/\x1b\[[\d;?]*[A-Za-z]/g, ''); text += s; if (pasting) pasted += s; }
  }
  if (!history) { wipe(); paint(); }
});
mark('idle');
whole();
// 뒤에서 돌던 일의 알림에 깨어나 은석님 말씀 없이 다시 일하는 때
process.on('SIGUSR2', () => mark('busy'));
// 앞에 「--무엇」이 없는 인자는 첫 지시다
const first = process.argv.slice(3).find((a, i, all) => !a.startsWith('--') && !all[i - 1]?.startsWith('--'));
// FAKE_HOOK: 첫 지시를 읽기 전에 도는 느린 훅(ms)
if (first) setTimeout(() => submit(first), Number(process.env.FAKE_HOOK ?? 0));

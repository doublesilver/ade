// 시험용 가짜 Claude. 진짜가 하는 것 가운데 우리가 기대는 것만 흉내 낸다: 등록부, 대화 기록, 입력 칸(붙여넣기·Ctrl+S·Enter), 상태 신호.
// 쓰는 법: node fake-claude.mjs <가짜 집> [--resume <대화 번호>]
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const home = process.argv[2], again = process.argv.indexOf('--resume');
let sid = again > 0 ? process.argv[again + 1] : randomUUID(), text = '', stash = '', pasting = false, status = 'idle';
const reg = `${home}/.claude/sessions/${process.pid}.json`, dir = `${home}/.claude/projects/x`;
mkdirSync(dir, { recursive: true });
const mark = (s) => { status = s; writeFileSync(reg, JSON.stringify({ pid: process.pid, sessionId: sid, cwd: process.cwd(), name: '가짜', status: s, waitingFor: s === 'waiting' ? 'input needed' : undefined, statusUpdatedAt: Date.now(), entrypoint: 'cli', procStart: String(process.pid) })); };
const line = (o) => appendFileSync(`${dir}/${sid}.jsonl`, `${JSON.stringify({ timestamp: new Date().toISOString(), ...o })}\n`);
const say = (s) => line({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: s }] } });
const draw = () => process.stdout.write(`\r\x1b[2K> ${text.replaceAll('\n', '⏎')}`);
const osc = (s) => process.stdout.write(`\x1b]7501;${s}\x1b\\`);
if (!existsSync(`${dir}/${sid}.jsonl`)) writeFileSync(`${dir}/${sid}.jsonl`, '');
function submit(t) {
  if (t === '/quit') { rmSync(reg, { force: true }); process.exit(0); }
  if (t === '/clear') { sid = randomUUID(); writeFileSync(`${dir}/${sid}.jsonl`, ''); return mark('idle'); }
  if (t.includes('무시')) return;
  line({ type: 'user', promptSource: 'typed', origin: { kind: 'human' }, message: { content: t } });
  mark('busy');
  process.stdout.write(`\r\n받음: ${t.replaceAll('\n', '⏎')}\r\n`);
  setTimeout(() => {
    if (t.includes('창 띄워')) { osc(`state=blocked:kind=question:msg=${Buffer.from('무엇으로 할까요?').toString('base64')}`); return mark('waiting'); }
    if (t.includes('뒤에서')) { osc(`id=bg:state=working:title=${Buffer.from('긴 시험').toString('base64')}`); say('뒤에서 시험을 돌립니다.'); return mark('shell'); }
    if (t.includes('오래')) return;
    say(t.includes('물어봐') ? '준비를 마쳤습니다.\n1. 크롤러를 운영에 배포할까요?\n2. 알림을 켤까요?' : `다 했습니다: ${t.slice(0, 40)}`);
    mark('idle');
  }, t.includes('천천히') ? 1500 : 60);
}
process.stdin.setRawMode(true);
process.stdout.write('\x1b[?2004h가짜 Claude\r\n');
process.stdin.on('data', (b) => {
  for (const p of b.toString().split(/(\x1b\[20[01]~|\x13|\r|\x7f)/)) {
    if (p === '\x1b[200~') pasting = true;
    else if (p === '\x1b[201~') pasting = false;
    else if (p === '\x13') { [text, stash] = ['', text]; }
    else if (p === '\x7f') text = [...text].slice(0, -1).join('');
    else if (p === '\r' && !pasting) { const t = text; text = stash; stash = ''; if (t) submit(t); }
    else text += p.replace(/\r/g, '\n').replace(/\x1b\[[\d;?]*[A-Za-z]/g, '');
  }
  draw();
});
mark('idle');
draw();

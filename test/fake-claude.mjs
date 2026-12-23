// 시험용 가짜 Claude. 진짜가 하는 것 가운데 우리가 기대는 것만 흉내 낸다: 등록부, 대화 기록, 입력 칸(붙여넣기·Ctrl+S·Enter), 상태 신호.
// 입력 칸의 규칙은 진짜(2.1.357)에서 재어 옮겼다: 자리 표시는 흐리게, 빈 칸의 Ctrl+S 는 치워 둔 글을 꺼내고, 글이 있을 때는 먼저 치운 것을 버리고 치운다.
// 쓰는 법: node fake-claude.mjs <가짜 집> [--resume <대화 번호>] [첫 지시]
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const home = process.argv[2], again = process.argv.indexOf('--resume'), out = process.stdout;
let sid = again > 0 ? process.argv[again + 1] : randomUUID(), text = '', stash = '', pasting = false, status = 'idle', history = false;
const reg = `${home}/.claude/sessions/${process.pid}.json`, dir = `${home}/.claude/projects/x`, shown = [];
mkdirSync(dir, { recursive: true });
const mark = (s) => { status = s; writeFileSync(reg, JSON.stringify({ pid: process.pid, sessionId: sid, cwd: process.cwd(), name: '가짜', status: s, waitingFor: s === 'waiting' ? 'input needed' : undefined, statusUpdatedAt: Date.now(), entrypoint: 'cli', procStart: String(process.pid) })); };
const line = (o) => appendFileSync(`${dir}/${sid}.jsonl`, `${JSON.stringify({ timestamp: new Date().toISOString(), ...o })}\n`);
const say = (s) => line({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: s }] } });
const osc = (s) => out.write(`\x1b]7501;${s}\x1b\\`);
const wide = (c) => (c.codePointAt(0) > 0x10ff ? 2 : 1), cut = (s) => { let n = 0; return [...s.replaceAll('\n', '⏎')].filter((c) => (n += wide(c)) < (out.columns || 80) - 4).join(''); };
/** 아래 네 줄: 치워 둔 표시, 줄금, 글, 줄금. 커서는 글 끝에 둔다 */
const box = () => { const rule = '─'.repeat((out.columns || 80) - 1), t = cut(text); out.write(`${stash ? '◐ draft stashed' : ''}\r\n${rule}\r\n❯ ${t || '\x1b[2mTry "fix lint errors"\x1b[22m'}\r\n${rule}\x1b[1A\r\x1b[${2 + [...t].reduce((n, c) => n + wide(c), 0)}C`); };
const wipe = () => out.write('\x1b[2A\r\x1b[J');
const print = (s) => { shown.push(s); if (!history) { wipe(); out.write(`${s}\r\n`); box(); } };
const whole = () => { out.write('\x1b[2J\x1b[3J\x1b[H'); if (history) return out.write('Showing detailed transcript · ctrl+o to toggle'); for (const s of shown) out.write(`${s}\r\n`); box(); };
if (!existsSync(`${dir}/${sid}.jsonl`)) writeFileSync(`${dir}/${sid}.jsonl`, '');
function submit(t) {
  if (t === '/quit') { rmSync(reg, { force: true }); process.exit(0); }
  if (t === '/clear') { sid = randomUUID(); writeFileSync(`${dir}/${sid}.jsonl`, ''); return mark('idle'); }
  if (t.startsWith('!')) return line({ type: 'user', message: { content: `<bash-input>${t.slice(1)}</bash-input>` } });
  if (t.includes('무시')) return;
  line({ type: 'user', promptSource: 'typed', origin: { kind: 'human' }, message: { content: t } });
  mark('busy');
  print(`받음: ${t.replaceAll('\n', '⏎')}`);
  setTimeout(() => {
    if (t.includes('창 띄워')) { osc(`state=blocked:kind=question:msg=${Buffer.from('무엇으로 할까요?').toString('base64')}`); return mark('waiting'); }
    if (t.includes('뒤에서')) { osc(`id=bg:state=working:title=${Buffer.from('긴 시험').toString('base64')}`); say('뒤에서 시험을 돌립니다.'); return mark('shell'); }
    if (t.includes('오래')) return;
    if (t.includes('끊길')) return mark('idle'); // 답을 적지 못하고 쉬는 상태로 돌아간다
    say(t.includes('물어봐') ? '준비를 마쳤습니다.\n1. 크롤러를 운영에 배포할까요?\n2. 알림을 켤까요?' : `다 했습니다: ${t.slice(0, 40)}`);
    mark('idle');
  }, t.includes('천천히') ? 1500 : 60);
}
process.stdin.setRawMode(true);
out.write('\x1b[?2004h');
shown.push('가짜 Claude');
out.on('resize', whole);
process.stdin.on('data', (b) => {
  for (const p of b.toString().split(/(\x1b\[20[01]~|\x0f|\x13|\r|\x7f)/)) {
    if (p === '\x0f') { history = !history; whole(); }
    else if (history) continue;
    else if (p === '\x1b[200~') pasting = true;
    else if (p === '\x1b[201~') pasting = false;
    else if (p === '\x13') { if (text) [text, stash] = ['', text]; else [text, stash] = [stash, '']; }
    else if (p === '\x7f') text = [...text].slice(0, -1).join('');
    else if (p === '\r' && !pasting && text.endsWith('\\')) text = `${text.slice(0, -1)}\n`;
    else if (p === '\r' && !pasting) { const t = text; if (t) { text = stash; stash = ''; submit(t); } }
    else text += p.replace(/\r/g, '\n').replace(/\x1b\[[\d;?]*[A-Za-z]/g, '');
  }
  if (!history) { wipe(); box(); }
});
mark('idle');
whole();
// 앞에 「--무엇」이 없는 인자는 첫 지시다
const first = process.argv.slice(3).find((a, i, all) => !a.startsWith('--') && !all[i - 1]?.startsWith('--'));
if (first) submit(first);

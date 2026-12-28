// 폰의 대화 보기: 기록에서 은석님 말씀과 Claude 의 글을 차례로 뽑는다. 기록은 100MB 를 넘기도 해서 끝에서부터 조금씩 읽는다.
import { open } from 'node:fs/promises';
import { basename } from 'node:path';
import { strange } from './hands.ts';
import { mask, MASKED } from './mask.ts';
import { humanText, type Line } from './transcript.ts';
import { LEAD, PASTED, RELAYED } from './words.ts';

/** me: 은석님 말씀 · claude: 세션의 글 · tool: 도구를 부른 것 한 줄 · note: 그 밖에 아셔야 할 것 */
export type Said = { at: number; who: 'me' | 'claude' | 'tool' | 'note'; text: string };
/** from·to: 기록에서 읽은 자리(바이트). 앞을 더 보거나 새로 붙은 것만 받을 때 다시 준다 */
export type Talk = { from: number; to: number; items: Said[] };

const line = (s: string, n: number) => { const t = mask(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
/** 고르는 창의 물음들 */
const asks = (i: Record<string, unknown> = {}) => (Array.isArray(i.questions) ? i.questions : []).map((q) => line(String(q?.question ?? ''), 300)).filter(Boolean).join(' / ');
type Block = { type?: string; text?: string; name?: string; input?: Record<string, unknown> };
/** 도구가 하는 일을 알 만한 칸 하나 */
const doing = (i: Record<string, unknown> = {}) => String(['description', 'command', 'file_path', 'pattern', 'query', 'url', 'prompt', 'skill'].map((k) => i[k]).find((v) => typeof v === 'string' && v) ?? '');

export function said(o: Line, sid = ''): Said[] {
  if (o.isSidechain) return [];
  const at = Date.parse(o.timestamp ?? '') || 0, c = o.message?.content, text = typeof c === 'string' ? c : '';
  if (o.subtype === 'compact_boundary') return [{ at, who: 'note', text: '여기서 앞 대화를 줄여 이어 갔습니다' }];
  if (o.type === 'assistant') return (Array.isArray(c) ? c as Block[] : []).flatMap((b): Said[] => {
    if (b.type === 'tool_use') return b.name === 'AskUserQuestion' ? [{ at, who: 'note', text: ['고르는 창을 띄웠습니다', asks(b.input)].filter(Boolean).join(': ') }] : [{ at, who: 'tool', text: line(`${b.name}: ${doing(b.input)}`, 140).replace(/: ?$/, '') }];
    if (b.type !== 'text' || !b.text?.trim() || /^\s*No response requested\.?\s*$/i.test(b.text)) return [];
    return [{ at, who: o.isApiErrorMessage ? 'note' : 'claude', text: mask(b.text.trim()) }];
  });
  // 창에서 고르신 것도 은석님 말씀이다
  const got = o.type === 'user' && typeof o.toolUseResult === 'object' && o.toolUseResult && 'questions' in o.toolUseResult ? Object.entries(o.toolUseResult.answers ?? {}) : [];
  if (got.length) return [{ at, who: 'me', text: got.map(([q, a]) => (got.length > 1 ? `${line(q, 80)} → ${mask(String(a))}` : mask(String(a)))).join('\n') }];
  const mine = humanText(o);
  if (mine !== null && strange(sid, at)) return [{ at, who: 'note', text: `다른 세션이 이 칸에서 한 말: ${line(mine.replace(PASTED, ' '), 200)}` }];
  if (mine !== null) { const t = mine.replace(PASTED, '\n').trim(); return [{ at, who: 'me', text: mask((t.startsWith(LEAD.trim()) ? t.slice(LEAD.trim().length) : t).replace(/\n{3,}/g, '\n\n').trim()) }]; }
  // 다른 세션이나 자동 처리가 대신 친 글을 은석님 말씀처럼 보이면 안 된다
  if (o.type === 'user' && RELAYED.test(text)) return [{ at, who: 'note', text: `${/^\s*\[자동/.test(text) ? '자동 처리의 지침' : '다른 세션의 편지'}: ${line(text.replace(RELAYED, ''), 200)}` }];
  if (o.type === 'user' && JSON.stringify(c ?? '').includes('[Request interrupted by user')) return [{ at, who: 'note', text: '직접 멈추셨습니다' }];
  return [];
}

const KINDS = ['"type":"assistant"', '"type":"user"', '"queued_command"', '"compact_boundary"', '"local_command"'];
function parse(buf: Buffer, sid: string): Said[] {
  const out: Said[] = [];
  for (let i = 0; i < buf.length;) {
    const nl = buf.indexOf(10, i), end = nl < 0 ? buf.length : nl, l = buf.subarray(i, end);
    i = end + 1;
    if (KINDS.some((k) => l.includes(k))) try { out.push(...said(JSON.parse(l.toString('utf8')) as Line, sid)); } catch { /* 깨진 줄 */ }
  }
  return out;
}

const STEP = 512 * 1024, FAR = 24 * 1024 * 1024, ENOUGH = 40;
/** after: 그 뒤에 새로 붙은 것만 · before: 그 앞의 것 · 없으면 끝에서부터 말 사십 개쯤 */
export async function talk(path: string, o: { after?: number; before?: number } = {}): Promise<Talk> {
  const sid = basename(path, '.jsonl');
  const f = await open(path, 'r');
  try {
    const size = (await f.stat()).size, get = async (a: number, b: number) => { const { buffer, bytesRead } = await f.read(Buffer.alloc(b - a), 0, b - a, a); return buffer.subarray(0, bytesRead); };
    // 다시 쓰인 기록이거나 너무 밀렸으면 처음처럼 끝에서부터 본다
    if (o.after !== undefined && o.after <= size && size - o.after < FAR) {
      // 쓰는 도중인 줄은 다음에 읽는다
      const buf = await get(o.after, size), end = buf.lastIndexOf(10) + 1;
      return { from: o.after, to: o.after + end, items: parse(buf.subarray(0, end), sid) };
    }
    const end = o.before !== undefined ? Math.min(o.before, size) : (await get(Math.max(0, size - STEP), size)).lastIndexOf(10) + 1 + Math.max(0, size - STEP);
    let from = end, items: Said[] = [];
    // 도구가 돌려준 것이 한 줄에 몇 MB 이기도 하다. 줄의 머리가 보일 때까지 넓혀 읽는다
    for (let step = STEP; from > 0 && items.filter((x) => x.who !== 'tool').length < ENOUGH && end - from < FAR;) {
      const at = Math.max(0, from - step), buf = await get(at, from), head = at ? buf.indexOf(10) + 1 : 0;
      if (at && (!head || head === buf.length)) { step *= 2; if (step > FAR * 4) break; continue; }
      items = [...parse(buf.subarray(head), sid), ...items];
      from = at + head;
      step = STEP;
    }
    return { from, to: end, items };
  } finally { await f.close(); }
}

const wide = (s: string) => [...s].reduce((n, c) => n + (c.codePointAt(0)! > 0x10ff && !/[\u2010-\u28ff]/.test(c) ? 2 : 1), 0);
/** 터미널 폭에 걸려 접힌 줄을 다시 잇는다. 접힌 채로는 두 줄에 걸친 비밀값을 알아보지 못한다 */
export function unfold(screen: string, cols: number): string {
  let out = '', open = false;
  for (const l of screen.split('\n')) {
    out += `${out && !open ? '\n' : ''}${l}`;
    open = wide(l) >= cols - 1 && /[^\s─━│┃┄-╿]$/.test(l);
  }
  return out;
}

/** 여러 줄에 걸쳐 접힌 값 하나의 길이. 가장 긴 것이 서명까지 붙은 토큰(eyJ…)이다 */
const LONGEST = 4000;
/** 지금 화면을 폰에 보일 글로. Claude 는 긴 값을 들여쓴 다음 줄로 넘긴다. 낱말 사이의 줄바꿈과 구별할 수 없어,
 *  줄의 마지막 토막과 들여쓴 다음 줄의 첫 토막은 붙여서도 보고, 붙였을 때만 더 가려지면 둘 다 가린다.
 *  들여쓰지 않은 접힘은 unfold 가 잇는다 */
export function screenText(screen: string, cols: number): string {
  const lines = screen.split('\n'), FIRST = /^([\s\u2500-\u257f]+)([^\s\u2500-\u257f]+)/, LAST = /([^\s\u2500-\u257f]+)([\s\u2500-\u257f]*)$/;
  for (let i = 0; i < lines.length - 1; i++) {
    const end = LAST.exec(lines[i]);
    if (!end) continue;
    // 세 줄 넘게 이어지는 값: 토막 하나로 찬 줄은 계속 잇는다. 줄마다 끝까지 이으면 글자로 꽉 찬 화면 하나에 앱이 멎으므로, 열쇠 하나가 다 들어갈 만큼만 본다
    const parts = [end[1]];
    let to = i;
    for (let n = 0; to + 1 < lines.length && n < LONGEST; n += parts.at(-1)!.length) {
      const next = FIRST.exec(lines[++to]);
      if (!next) { to--; break; }
      parts.push(next[2]);
      if (lines[to].slice(next[0].length).replace(/[\s\u2500-\u257f]/g, '') || wide(lines[to].trimEnd()) < cols - 8) break;
    }
    if (to === i || mask(parts.join('')) === parts.map((p) => mask(p)).join('')) continue;
    lines[i] = lines[i].slice(0, end.index) + MASKED + end[2];
    for (let j = i + 1; j <= to; j++) lines[j] = lines[j].replace(FIRST, (_, lead: string) => lead + MASKED);
    i = to - 1;
  }
  return mask(unfold(lines.join('\n'), cols));
}

// Claude Code 대화 기록(JSONL)에서 「마지막 사람 지시」와 「그 뒤 보고」, 아직 답하지 않은 선택지 창만 뽑는다.
// 기록은 100MB 를 넘기도 해서, 한 번 읽은 뒤에는 늘어난 부분만 이어 읽는다.
import { open, stat } from 'node:fs/promises';

export type Report = { at: number; text: string };
export type Question = { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string }[] };
export type Digest = {
  human: { at: number; text: string } | null;
  /** 은석님 글 최근 것들. 일부에만 답하셨을 때 남은 물음을 찾는 데 쓴다 */
  humans: Report[];
  /** 마지막 사람 글 뒤, 턴이 끝날 때마다 한 보고 */
  reports: Report[];
  /** 마지막으로 끝맺은 보고 뒤에 흘린 진행 글 하나 */
  now: Report | null;
  /** 마지막 사람 글 앞의 보고들. 뒤 보고가 「그대로 확인을 기다립니다」처럼 줄여 말할 때 온전한 문장을 찾는 데만 쓴다 */
  before: Report[];
  ask: { id: string; at: number; questions: Question[] } | null;
  /** 사용량 한도나 API 오류로 멈춘 글. 세션이 다시 움직이면 지운다 */
  stuck: Report | null;
  /** 이 세션을 시작하게 한 요청 링크(사람 글에 처음 나온 것) */
  link: string;
  /** 무엇을 하는 세션인지 알 만한 첫 지시 */
  first: string;
};
type Entry = { offset: number; rest: Buffer; ino: number; digest: Digest };

export const empty = (): Digest => ({ human: null, humans: [], reports: [], now: null, before: [], ask: null, stuck: null, link: '', first: '' });
const KEEP = 200, KEEP_BEFORE = 6, KEEP_HUMANS = 12;

type Block = { type?: string; text?: string; name?: string; id?: string; tool_use_id?: string; input?: { questions?: Question[] } };
type Line = {
  type?: string; timestamp?: string; isSidechain?: boolean; isMeta?: boolean; isCompactSummary?: boolean; isApiErrorMessage?: boolean;
  promptSource?: string; origin?: { kind?: string } | string;
  message?: { content?: string | Block[]; stop_reason?: string };
  attachment?: { type?: string; prompt?: string | Block[]; origin?: { kind?: string } | null; humanTurn?: boolean };
};

// 터미널에 자동으로 입력돼 사람 글로 기록되는 것들(ccr 계정 전환, Orca 우편 알림, 「승인이 아닙니다」를 앞에 단 다른 세션의 글)과, 물음에 대한 답이 아닌 기본 명령
const MACHINE = /^\s*(\[ccr\]|You have \d+ orchestration message)/;
/** 은석님이 짧게 「그건 승인이 아닙니다. 멈춰」라고 치신 것은 사람 글이다. 다른 세션의 글은 길거나 [보낸 이]로 시작한다 */
const relayed = (t: string) => /^[\s\S]{0,200}승인이 아닙니다/.test(t) && (t.length > 120 || /^\s*[[【(<]/.test(t));
const BUILTIN = /<command-name>\/(rate-limit-options|compact|model|login|logout|effort|status|usage|cost|config|fast|resume|context|mcp|hooks|permissions|doctor|export|help|memory|theme|agents|plugin|reload-plugins)<\/command-name>|^\s*<local-command/;
const textOf = (c: string | Block[] | undefined) => (Array.isArray(c) ? c.map((b) => b?.text ?? '').join(' ') : c ?? '');
const byHand = (t: string) => (t.trim() && !MACHINE.test(t) && !relayed(t) && !BUILTIN.test(t) ? t : null);

/** 「ㄱㄱ」·명령·링크뿐인 글로는 무엇을 하는 세션인지 알 수 없다 */
const telling = (t: string) => {
  const s = t.replace(/<[^>]+>|(?:ingstory|https?):\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length > 10 && !/^[/[]/.test(s) ? s.slice(0, 60) : '';
};

/** 사람이 직접 친 글이면 그 글을, 워커 알림·훅·도구 결과처럼 기계가 넣은 글이면 null 을 준다. */
export function humanText(o: Line): string | null {
  // 세션이 일하는 중에 친 글은 대화 줄이 아니라 첨부 줄로만 남는 일이 있다
  if (o.type === 'attachment') return o.attachment?.type === 'queued_command' && o.attachment.origin?.kind === 'human' ? byHand(textOf(o.attachment.prompt)) : null;
  if (o.type !== 'user' || o.isMeta || o.isCompactSummary) return null;
  const c = o.message?.content;
  if (Array.isArray(c) && c.some((b) => b?.type === 'tool_result')) return null;
  const kind = typeof o.origin === 'object' ? o.origin?.kind : undefined;
  const human = kind === 'human' || (!kind && (o.promptSource === 'typed' || o.promptSource === 'suggestion_accepted'));
  return human ? byHand(textOf(c)) : null;
}

export function apply(d: Digest, o: Line): void {
  if (o.isSidechain) return;
  const at = Date.parse(o.timestamp ?? '') || 0;
  const c = o.message?.content;
  if (o.type === 'assistant' && Array.isArray(c)) {
    d.stuck = o.isApiErrorMessage ? { at, text: textOf(c) } : null;
    if (d.stuck) return;
    for (const b of c) {
      if (b.type === 'text' && b.text?.trim()) {
        const said = { at, text: b.text };
        if (o.message?.stop_reason !== 'end_turn') d.now = said;
        else { d.reports = [...d.reports, said].slice(-KEEP); d.now = null; }
      }
      if (b.type === 'tool_use' && b.name === 'AskUserQuestion' && b.id) d.ask = { id: b.id, at, questions: b.input?.questions ?? [] };
    }
  } else if (o.type === 'user' || o.type === 'attachment') {
    if (Array.isArray(c) && d.ask && c.some((b) => b?.type === 'tool_result' && b.tool_use_id === d.ask?.id)) d.ask = null;
    const text = humanText(o);
    if (text !== null) {
      d.human = { at, text };
      d.humans = [...d.humans, d.human].slice(-KEEP_HUMANS);
      d.before = [...d.before, ...d.reports].slice(-KEEP_BEFORE);
      d.reports = [];
      d.now = d.stuck = null;
      d.ask = null;
      d.first ||= telling(text);
      d.link ||= /(?:ingstory|https?):\/\/[^\s<>)"'」]+/.exec(text)?.[0] ?? '';
    }
  }
}

const cache = new Map<string, Entry>();

export async function digest(path: string): Promise<Digest> {
  const s = await stat(path);
  let e = cache.get(path);
  // 파일이 바뀌었거나 줄었으면(다시 쓰임) 처음부터 읽는다
  if (!e || e.ino !== s.ino || s.size < e.offset) e = { offset: 0, rest: Buffer.alloc(0), ino: s.ino, digest: empty() };
  if (s.size > e.offset) {
    const f = await open(path, 'r');
    try {
      const chunk = Buffer.allocUnsafe(4 * 1024 * 1024);
      while (e.offset < s.size) {
        const { bytesRead } = await f.read(chunk, 0, Math.min(chunk.length, s.size - e.offset), e.offset);
        if (!bytesRead) break;
        e.offset += bytesRead;
        let buf = e.rest.length ? Buffer.concat([e.rest, chunk.subarray(0, bytesRead)]) : chunk.subarray(0, bytesRead);
        for (let nl = buf.indexOf(10); nl >= 0; nl = buf.indexOf(10)) {
          const line = buf.subarray(0, nl);
          buf = buf.subarray(nl + 1);
          if (line.includes('"type":"assistant"') || line.includes('"type":"user"') || line.includes('"queued_command"')) {
            try { apply(e.digest, JSON.parse(line.toString('utf8')) as Line); } catch { /* 깨진 줄은 건너뛴다 */ }
          }
        }
        e.rest = Buffer.from(buf);
      }
    } finally { await f.close(); }
    cache.set(path, e);
  }
  return e.digest;
}

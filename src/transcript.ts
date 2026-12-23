// Claude Code 대화 기록(JSONL)에서 「마지막 사람 지시」와 「그 뒤 보고」, 아직 답하지 않은 선택지 창만 뽑는다.
// 기록은 100MB 를 넘기도 해서, 한 번 읽은 뒤에는 늘어난 부분만 이어 읽는다.
import { open, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { holdRows, inSource } from './check.ts';
import { mask } from './mask.ts';
import { transcriptOf } from './sources.ts';
import { HOLD, RELAYED } from './words.ts';

export type Report = { at: number; text: string };
export type Question = { question: string; header?: string; multiSelect?: boolean; options: { label: string; description?: string }[] };
export type Digest = {
  human: { at: number; text: string } | null;
  /** 은석님 글 최근 것들과, 물음을 미루거나 답하신 글 전부. 일부에만 답하셨을 때 남은 물음을 찾는 데 쓴다 */
  humans: Report[];
  /** 미뤄 두신 물음이 적힌 보고. before 는 여섯 개뿐이라, 한참 지난 뒤에도 원문과 맞춰 보려면 따로 남겨야 한다 */
  held: Report[];
  /** 마지막 사람 글 뒤, 턴이 끝날 때마다 한 보고 */
  reports: Report[];
  /** 마지막으로 끝맺은 보고 뒤에 흘린 진행 글 하나 */
  now: Report | null;
  /** 마지막 사람 글 앞의 보고들. 뒤 보고가 「그대로 확인을 기다립니다」처럼 줄여 말할 때 온전한 문장을 찾는 데만 쓴다 */
  before: Report[];
  ask: { id: string; at: number; questions: Question[] } | null;
  /** 사용량 한도나 API 오류로 멈춘 글. 세션이 다시 움직이면 지운다 */
  stuck: Report | null;
  /** 턴이 열려 있는가. 쉬는 중인데 열려 있으면 하던 일이 끊긴 것이다 */
  open: boolean;
  /** 은석님이 Esc 로 멈추셨는가 */
  halted: boolean;
  /** 이 세션을 시작하게 한 요청 링크(사람 글에 처음 나온 것) */
  link: string;
  /** 무엇을 하는 세션인지 알 만한 첫 지시 */
  first: string;
};
type Entry = {
  offset: number; rest: Buffer; ino: number; digest: Digest;
  /** 압축한 자리마다, 그 앞까지 읽은 모습. 계정이 바뀌면 새 기록은 이 자리부터 옮겨 담으므로 여기서 이어 붙인다 */
  marks: Map<string, Digest>;
  /** 이어 붙인 앞부분에 이미 들어 있는데 새 기록에도 옮겨 적힌 줄들 */
  skip: Set<string>;
  /** 대화가 한 줄이라도 나왔는가 */
  begun: boolean;
};

export const empty = (): Digest => ({ human: null, humans: [], held: [], reports: [], now: null, before: [], ask: null, stuck: null, open: false, halted: false, link: '', first: '' });
const KEEP = 200, KEEP_BEFORE = 6, KEEP_HUMANS = 12;

type Block = { type?: string; text?: string; name?: string; id?: string; tool_use_id?: string; input?: { questions?: Question[] } };
type Line = {
  type?: string; subtype?: string; uuid?: string; content?: string; forkedFrom?: { sessionId?: string; messageUuid?: string }; compactMetadata?: { preservedMessages?: { allUuids?: string[] } };
  timestamp?: string; isSidechain?: boolean; isMeta?: boolean; isCompactSummary?: boolean; isApiErrorMessage?: boolean;
  promptSource?: string; origin?: { kind?: string } | string; effort?: string;
  message?: { content?: string | Block[]; stop_reason?: string };
  attachment?: { type?: string; prompt?: string | Block[]; origin?: { kind?: string } | null; humanTurn?: boolean };
};

/** 계정 전환과 우편 알림. 은석님이 치시던 글과 한 덩어리로 기록되기도 해서, 이 말만 떼어 내고 나머지를 본다 */
const NOTICE = /^\s*(?:\[ccr\][^\n]*|You have \d+ orchestration messages?\. Run `[^`]*`\.?)/;
/** 오르카를 쓰던 때 다른 세션이나 자동화가 대신 친 글의 첫머리. 진짜 기록에서 찾은 꼴에만 맞춘다. 「그건 승인이 아닙니다」처럼 은석님도 하실 말로 넓히지 않는다 */
const ORCA = new RegExp(`^\\s*(?:<pasted_content[^>]*>\\s*)?(?:(?:@ )?[\\w-]+❯ )?(?:${[
  '<cross-session-message ', '<task-notification>', 'Please carry out this task from my Orca coordinator', '\\[재시작 안내\\]', '\\[(?:Orca )?자동화 시범 ',
  '(?:\\[[^\\]\\n]{1,120}\\]\\s*|\\[[^\\]\\n]{0,120})?이것은 승인이 아닙니다', '\\[인수인계 — 다른 세션에서\\]', '\\[은석님 지시를 코디네이터 세션이 전달', '안내\\(지시·승인 아님\\)',
  '\\[(?:haiku|sonnet|opus|fable)/\\w+\\] 너는 ', '이 세션은 \\S+ 에서 하던 [^\\n]{0,40}작업을 이어받습니다', '[^\\n.]{0,40} 이전 세션\\([^)]*\\)에서 이어받습니다', '이것은 다른 세션의 승인이 아니라',
  '픽코 키오스크 [^\\n.]{0,40}(?:조율 담당|조사 전담)입니다', '# [^\\n]{0,60}인계[^\\n]*\\s+보내는 쪽:',
].join('|')})`);
/** 붙여 넣은 것 뒤에 덧붙이신 말이 있으면 은석님 글이다 */
const relayed = (t: string) => RELAYED.test(t) || (ORCA.test(t) && !/<\/pasted_content[^>]*>\s*\S/.test(t));
const BUILTIN = /<command-name>\/(rate-limit-options|compact|model|login|logout|effort|status|usage|cost|config|fast|resume|context|mcp|hooks|permissions|doctor|export|help|memory|theme|agents|plugin|reload-plugins)<\/command-name>|^\s*<local-command/;
/** 앱 안에서 처리되고 세션이 답하지 않는 줄 */
const LOCAL = /^\s*<(?:command-name>\/(?:clear|exit|goal)<|local-command|bash-)/;
/** /goal 에 붙이신 지시는 물음에 대한 답이기도 하다. 사람 글이라는 표시가 없이 적힌다 */
const GOAL = /^\s*<command-name>\/goal<\/command-name>[\s\S]*?<command-args>(?!\s*(?:clear|stop|off|reset|none|cancel)\s*<)\s*([\s\S]*?\S)\s*<\/command-args>/;
const textOf = (c: string | Block[] | undefined) => (Array.isArray(c) ? c.map((b) => b?.text ?? '').join(' ') : c ?? '');
const byHand = (raw: string) => { const t = raw.replace(NOTICE, ''); return t.trim() && !relayed(t) && !BUILTIN.test(t) ? t : null; };

/** 「ㄱㄱ」·명령·링크뿐인 글로는 무엇을 하는 세션인지 알 수 없다 */
const telling = (t: string) => {
  // 먼저 가린다. 자른 뒤에는 토막 난 열쇠를 알아보지 못한다
  const s = mask(t).replace(/<[^>]+>|(?:ingstory|https?):\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length > 10 && !/^[/[]/.test(s) ? s.slice(0, 60) : '';
};

/** 사람이 직접 친 글이면 그 글을, 워커 알림·훅·도구 결과처럼 기계가 넣은 글이면 null 을 준다. */
export function humanText(o: Line): string | null {
  // 세션이 일하는 중에 친 글은 대화 줄이 아니라 첨부 줄로만 남는 일이 있다
  if (o.type === 'attachment') return o.attachment?.type === 'queued_command' && o.attachment.origin?.kind === 'human' ? byHand(textOf(o.attachment.prompt)) : null;
  if ((o.type !== 'user' && o.subtype !== 'local_command') || o.isMeta || o.isCompactSummary) return null;
  const c = o.message?.content ?? o.content, goal = GOAL.exec(textOf(c))?.[1];
  if (goal) return goal;
  if (Array.isArray(c) && c.some((b) => b?.type === 'tool_result')) return null;
  const kind = typeof o.origin === 'object' ? o.origin?.kind : undefined;
  const human = kind === 'human' || (!kind && (o.promptSource === 'typed' || o.promptSource === 'suggestion_accepted'));
  return human ? byHand(textOf(c)) : null;
}

/** 물음을 미루셨거나 물음에 답하신 글. 하나라도 잊으면 미룬 물음이 사라지거나, 답하신 물음이 되살아난다 */
const lasting = (t: string) => t.includes(HOLD) || /」\s*→/.test(t);
/** 이 줄 뒤에 세션이 이어서 일하거나 답해야 하는가 */
const opens = (o: Line, t: string) => o.type === 'attachment' ? o.attachment?.type === 'queued_command' : !o.isCompactSummary && !LOCAL.test(t) && !BUILTIN.test(t) && (!o.isMeta || !!o.promptSource);

export function apply(d: Digest, o: Line): void {
  if (o.isSidechain) return;
  const at = Date.parse(o.timestamp ?? '') || 0;
  const c = o.message?.content;
  if (o.type === 'assistant' && Array.isArray(c)) {
    d.stuck = o.isApiErrorMessage ? { at, text: textOf(c) } : null;
    d.halted = false;
    d.open = !d.stuck && (o.message?.stop_reason === 'tool_use' || !o.message?.stop_reason);
    if (d.stuck) return;
    for (const b of c) {
      // 답할 것이 없을 때 Claude 가 남기는 빈말이다. 보고로 치면 진짜 보고를 가린다
      if (b.type === 'text' && b.text?.trim() && !/^\s*No response requested\.?\s*$/i.test(b.text)) {
        const said = { at, text: b.text };
        if (o.message?.stop_reason !== 'end_turn') d.now = said;
        else { d.reports = [...d.reports, said].slice(-KEEP); d.now = null; }
      }
      if (b.type === 'tool_use' && b.name === 'AskUserQuestion' && b.id) d.ask = { id: b.id, at, questions: b.input?.questions ?? [] };
    }
  } else if (o.type === 'user' || o.type === 'attachment' || o.subtype === 'local_command') {
    if (/^\s*\[Request interrupted by user/.test(textOf(c))) { d.halted = true; d.open = false; d.ask = null; return; }
    if (Array.isArray(c) && d.ask && c.some((b) => b?.type === 'tool_result' && b.tool_use_id === d.ask?.id)) d.ask = null;
    const text = humanText(o);
    if (text !== null || (o.type !== 'system' && opens(o, textOf(c)))) { d.open = true; d.halted = false; }
    if (text !== null) {
      d.human = { at, text };
      d.humans = [...d.humans, d.human].filter((h, i, all) => i >= all.length - KEEP_HUMANS || lasting(h.text));
      if (text.includes(HOLD)) {
        const rows = d.humans.flatMap((h) => holdRows(h.text));
        d.held = [...new Set([...d.held, ...d.before, ...d.reports])].filter((r) => rows.some((q) => inSource(q, mask(r.text))));
      }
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
/** 볼 줄만 골라 푼다. 큰 기록을 줄마다 풀면 몇 초씩 걸린다 */
const KINDS = ['"type":"assistant"', '"type":"user"', '"queued_command"', '"compact_boundary"', '"local_command"'];
const reading = new Map<string, Promise<Digest>>();

/** 같은 대화가 두 곳에 떠 있으면 겹쳐 부른다. 둘이 한 항목을 함께 고치면 같은 줄이 두 번 들어가므로 하나로 묶는다 */
export function digest(path: string): Promise<Digest> {
  let p = reading.get(path);
  if (!p) reading.set(path, p = read(path).finally(() => reading.delete(path)));
  return p;
}

/** ms 안에 다 읽지 못하면 그때까지 읽어 둔 것(처음이면 null)을 주고 late 라 한다. 읽기는 뒤에서 이어져 다음에 부를 때 받는다 */
export async function within(path: string, ms: number): Promise<{ d: Digest | null; late: boolean }> {
  const late = Symbol(), d = await Promise.race([digest(path), new Promise<typeof late>((ok) => { setTimeout(ok, ms, late).unref(); })]);
  return typeof d === 'symbol' ? { d: cache.get(path)?.digest ?? null, late: true } : { d, late: false };
}

/** 마지막으로 답할 때의 추론 강도. 모델과 달리 --resume 이 되살려 주지 않는다. 큰 기록을 처음부터 읽지 않고 끝에서부터 찾는다 */
export async function effortOf(path: string): Promise<string> {
  const f = await open(path, 'r'), step = 4 * 1024 * 1024;
  try {
    for (let end = (await f.stat()).size; end > 0; end -= step) {
      const from = Math.max(0, end - step), { buffer } = await f.read(Buffer.alloc(end - from), 0, end - from, from);
      for (const l of buffer.toString('utf8').split('\n').reverse()) {
        if (!l.includes('"type":"assistant"') || !l.includes('"effort"')) continue;
        // 조각의 첫 줄은 앞이 잘려 있어 풀리지 않는다
        try { const o = JSON.parse(l) as Line; if (o.type === 'assistant' && !o.isSidechain && o.effort) return o.effort; } catch { /* 앞 조각에서 찾는다 */ }
      }
    }
    return '';
  } finally { await f.close(); }
}

/** 계정을 바꾸면 Claude 는 마지막 압축 자리부터만 새 기록에 옮겨 담는다. 그 앞의 지시와 물음을 옛 기록에서 찾아 온다 */
async function elder(path: string, from: { sessionId?: string; messageUuid?: string }): Promise<Digest | undefined> {
  const near = join(dirname(path), `${from.sessionId}.jsonl`);
  const old = await stat(near).then(() => near, () => transcriptOf(from.sessionId ?? '').catch(() => null));
  if (!old || basename(old) === basename(path)) return;
  await digest(old).catch(() => null);
  return cache.get(old)?.marks.get(from.messageUuid ?? '');
}

/** 압축한 자리를 지난다. 새 기록이 이 자리로 시작하면 그 앞을 옛 기록에서 이어 붙인다 */
async function pass(path: string, e: Entry, o: Line): Promise<void> {
  const past = !e.begun && o.forkedFrom && await elder(path, o.forkedFrom);
  if (past) {
    e.digest = { ...past };
    e.skip = new Set(o.compactMetadata?.preservedMessages?.allUuids);
  }
  e.begun = true;
  if (o.uuid) e.marks.set(o.uuid, { ...e.digest });
}

async function read(path: string): Promise<Digest> {
  const s = await stat(path);
  let e = cache.get(path);
  // 파일이 바뀌었거나 줄었으면(다시 쓰임) 처음부터 읽는다
  if (!e || e.ino !== s.ino || s.size < e.offset) e = { offset: 0, rest: Buffer.alloc(0), ino: s.ino, digest: empty(), marks: new Map(), skip: new Set(), begun: false };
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
          if (KINDS.some((k) => line.includes(k))) {
            try {
              const o = JSON.parse(line.toString('utf8')) as Line;
              if (o.subtype === 'compact_boundary') await pass(path, e, o);
              else if (!o.uuid || !e.skip.has(o.uuid)) { e.begun ||= !o.isSidechain; apply(e.digest, o); }
            } catch { /* 깨진 줄은 건너뛴다 */ }
          }
        }
        e.rest = Buffer.from(buf);
      }
    } finally { await f.close(); }
    cache.set(path, e);
  }
  return e.digest;
}

// 세션 + 기록 + 판정을 카드로 합친다. 모든 세션은 반드시 한 칸에 들어간다(빠지는 세션이 없어야 한다).
import { createHash } from 'node:crypto';
import { inSource, leftovers, missed, sameAsk, settleAll, type Item } from './check.ts';
import { ask, type Verdict } from './judge.ts';
import { mask } from './mask.ts';
import { sys } from './live.ts';
import type { Session } from './sources.ts';
import { answered, put, readState, writeState, type Reason } from './state.ts';
import { within, type Digest, type Report } from './transcript.ts';

export type Lane = '답할 것' | '손이 필요한 것' | '묵은 물음' | '읽는 중' | '도는 중' | '끝남';
export type Card = {
  id: string; sid: string; lane: Lane; name: string; title: string; folder: string;
  /** 우리 터미널 번호. 다른 앱에서 연 세션이면 '' 이고 pid 로 찾는다 */
  terminal: string; pid: number;
  at: number; items: Item[]; done: string; running: string; working: boolean;
  /** 일하는 중에 흘린 마지막 진행 글의 첫 줄 */
  now: string;
  /** 세션이 답을 기다리지 않고 하겠다고 예고한 배포·발송·삭제(원문 문장) */
  plans: string[];
  /** 길이 때문에 판정에 넘기지 못한 보고 수 */
  unread: number;
  /** 판정이 어디서 왔는지: 기록에 적힌 선택지 창 / 작은 모델 / 아직 읽는 중 / 판정 실패 */
  by: 'window' | 'model' | 'pending' | 'failed' | 'none';
  report: string; order: string; orderAt: number; link: string;
  /** 물음이 담긴 보고 뒤에 이어진 보고 수 — 상황이 달라졌을 수 있다는 표시 */
  after: number;
  /** 사용량 한도나 API 오류로 멈췄으면 그 글, 일하던 중에 끊겼으면 그렇다는 말 */
  stuck: string;
  /** 은석님이 Esc 로 직접 멈추신 채 쉬고 있는가 */
  halted: boolean;
  /** 은석님이 치운 카드면 그 까닭. 세션이 새 보고를 하면 key 가 바뀌어 다시 올라온다 */
  key: string; put: Reason | null;
  /** 이미 보낸 답. 세션이 읽고 다음 보고를 하면 사라진다 */
  sent: { t: number; how: 'sent' | 'left' | 'unknown'; why: string } | null;
};
export type Board = { cards: Card[]; error: string };

const day = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10);
const clock = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

const ASKING = /[?？]["'”」』)*\s]*$|까요|나요|니까|겠어요|할지|셔야|주세요|주십시오|주시|주실|바랍니다|부탁|승인|결정|정하|골라|고르|여쭙|기다리|말씀|필요합니다/;
/** 묻거나 부탁하는 줄, 그 앞 줄(제목), 그 아래 딸린 목록만 남긴다 */
export function askLines(text: string): string {
  const L = text.split('\n').filter((l) => l.trim()), keep = new Set<number>();
  L.forEach((l, i) => {
    if (!ASKING.test(l)) return;
    if (i) keep.add(i - 1);
    keep.add(i);
    for (let j = i + 1; j < L.length && /^\s*(?:[-*•|]|\d+[.)])/.test(L[j]) && /[:：]\W*$|^#/.test(l); j++) keep.add(j);
  });
  return [...keep].sort((a, b) => a - b).map((i) => L[i]).join('\n');
}
const MIDDLE = 2000;
/** 긴 보고는 앞뒤를 남기고 가운데는 묻는 줄만 남긴다. 그래도 넘치면 lost 로 알린다 */
function clip(s: string, n: number): { text: string; lost: boolean } {
  if (s.length <= n) return { text: s, lost: false };
  const a = Math.floor(n / 4), b = s.length - Math.floor((n * 3) / 4), mid = askLines(s.slice(a, b));
  return { text: [s.slice(0, a), '…(가운데 줄임)…', ...(mid ? [mid.slice(-MIDDLE), '…'] : []), s.slice(b)].join('\n'), lost: mid.length > MIDDLE };
}

export type Input = { text: string; reports: Report[]; before: Report[]; unread: number };
const RECENT = 8, OLD_BUDGET = 9000, BEFORE_BUDGET = 3500;
/** 판정에 넘길 글: 최근 보고는 통째로, 그보다 앞선 보고는 묻는 줄만. 같은 말이 되풀이된 보고는 하나로 친다. */
export function judgeInput(d: Digest): Input {
  const clean = (rs: Report[]) => rs.filter((r, i) => rs.findIndex((x) => x.text === r.text) === i).map((r) => ({ at: r.at, text: mask(r.text) }));
  // 일하는 중에 흘리는 진행 글은 보지 않는다. 턴이 끝난 보고가 하나도 없을 때만 마지막 진행 글을 본다
  const reports = clean(d.reports.length ? d.reports : d.now ? [d.now] : []), before = clean(d.before);
  /** 최근 것부터 예산만큼 묻는 줄을 담고, 넘친 수를 함께 준다 */
  const digestOf = (rs: Report[], budget: number, name: (r: Report) => string) => {
    let left = budget, unread = 0;
    const out: string[] = [];
    for (const r of rs.toReversed()) {
      const t = askLines(r.text);
      if (!t) continue;
      if (t.length > left) { unread++; continue; }
      left -= t.length;
      out.unshift(`${name(r)}\n${t}`);
    }
    return { out, unread };
  };
  const no = (r: Report) => reports.indexOf(r) + 1;
  const past = digestOf(before, BEFORE_BUDGET, (r) => `[참고: 마지막 지시보다 앞선 보고에서 묻던 줄 · ${clock(r.at)}]`);
  const old = digestOf(reports.slice(0, -RECENT), OLD_BUDGET, (r) => `[보고 ${no(r)} · ${clock(r.at)} · 묻는 줄만]`);
  const recent = reports.slice(-RECENT).map((r, i, all) => ({ r, ...clip(r.text, i === all.length - 1 ? 6000 : 2500) }));
  const text = [
    ...past.out,
    d.human ? `[은석님의 마지막 지시 · ${clock(d.human.at)}]\n${clip(mask(d.human.text), 700).text}` : '',
    ...old.out,
    ...recent.map((x) => `[보고 ${no(x.r)} · ${clock(x.r.at)}]\n${x.text}`),
  ].filter(Boolean).join('\n\n');
  return { text, reports, before, unread: old.unread + recent.filter((x) => x.lost).length };
}

/** 시험에서 바꿔 끼우는 자리 */
export const deps = { ask };
type Saved = { v: Verdict; used: number };
const str = (x: unknown) => typeof x === 'string', strs = (x: unknown) => Array.isArray(x) && x.every(str);
/** 칸이 하나라도 빠진 판정을 받아 두면 그 세션의 카드가 다음 보고까지 만들어지지 않는다 */
const whole = (v: Partial<Verdict> | undefined) => !!v && str(v.title) && str(v.done) && str(v.running) && strs(v.plans) && Array.isArray(v.items)
  && v.items.every((i) => !!i && str(i.ask) && str(i.quote) && ['승인', '선택', '손'].includes(i.kind) && str(i.recommend) && str(i.deadline) && strs(i.options) && strs(i.notes));
let store: Record<string, Saved> | null = null;
function load() {
  if (store) return store;
  // 판정은 다시 하면 되므로, 저장본이 깨졌으면 비우고 시작한다
  try { store = Object.fromEntries(Object.entries(readState<Record<string, Saved>>('verdicts.json', {})).filter(([, s]) => whole(s?.v))); } catch { store = {}; }
  return store;
}
function save() {
  const week = Date.now() - 7 * 86400_000;
  const kept = Object.fromEntries(Object.entries(load()).filter(([, s]) => s.used > week));
  store = kept;
  // 디스크가 차서 못 적어도 화면은 계속 돌아야 한다. 판정은 다시 하면 된다
  try { writeState('verdicts.json', kept); } catch (e) { console.error(`판정 저장 실패: ${(e as Error).message}`); }
}

const waiting = new Map<string, string>();
const failed = new Map<string, { n: number; until: number }>();
let running = 0;
const MAX = 5;
function pump() {
  for (const [key, text] of waiting) {
    if (running >= MAX) return;
    waiting.delete(key);
    if ((failed.get(key)?.until ?? 0) > Date.now()) continue;
    running++;
    inflight.add(key);
    Promise.resolve().then(() => deps.ask(text)).then((v) => {
      if (!whole(v)) throw new Error('판정의 칸이 빠졌습니다');
      load()[key] = { v, used: Date.now() };
      failed.delete(key);
      save();
    }).catch(() => {
      const n = (failed.get(key)?.n ?? 0) + 1;
      failed.set(key, { n, until: Date.now() + Math.min(n, 10) * 60_000 });
    }).finally(() => { running--; inflight.delete(key); pump(); });
  }
}
const inflight = new Set<string>();
const VERSION = 'v4';

// 모델이 가볍게 본 것도 이런 낱말이 있으면 「승인」으로 올린다. 내리지는 않는다.
const HEAVY = /배포|발송|보낼|보내|출시|제출|회신|답장|마이그레이션|전송|게시|공지|올릴까|올려도|삭제|지울|지워|지우|비울|결제|환불|송금|이체|해지|머지|병합|merge|푸시|push|\bDROP\b|\bDELETE\b|TRUNCATE|운영(?:에|\s*(?:DB|서버|반영|적용|설정|환경|스위치))|재시작|재기동|롤백|폐기|교체|rotate|과금|구매|되돌리기 어려|되돌릴 수 없/i;
const raise = (i: Item): Item => (i.kind === '선택' && HEAVY.test([i.ask, i.quote, ...i.notes].join(' ')) ? { ...i, kind: '승인' } : i);
/** 이보다 오래된 물음은 그사이 다른 세션이 처리했을 수 있어 따로 모은다 */
const STALE = 3 * 86400_000;
const near = (d: string, now: number) => !!d && d <= day(now) && d >= day(now - 86400_000);

/** 턴을 끝맺지 못한 채 쉬고 있으면 맥이나 프로세스가 꺼져 끊긴 것이다 */
const CUT = '하던 일을 끝맺지 못하고 멈췄습니다', SILENT = '지시를 받은 뒤 답 없이 멈췄습니다';
/** 상태와 기록은 조금 어긋나게 적힌다. 그 사이를 「멈췄다」고 알리지 않도록 이만큼 지켜본다 */
const SETTLE = 5000;
/** 한도에 걸려도 ccr 이 몇 초면 다른 계정으로 이어 준다. 이만큼 지나도 그대로일 때만 은석님 손이 필요한 것이다 */
const HANDOVER = 20_000;
const errorText = (t: string) => `${/hit your [\w ]*limit|한도/i.test(t) ? '사용량 한도에 걸려 멈췄습니다. 넘어갈 계정이 없는 것으로 보입니다.' : 'API 오류로 멈췄습니다.'} (${t.trim()})`;

const WINDOW: Record<string, string> = { 'permission prompt': '허락을 묻는 창', 'input needed': '물음 창' };

/** 선택지 창은 질문과 선택지가 기록에 그대로 있다. 모델을 거치지 않는다 */
const askItems = (a: NonNullable<Digest['ask']>): Item[] => a.questions.map((q, n) => raise({
  ask: mask([q.header, q.question].filter(Boolean).join(': ')), quote: mask(q.question), kind: '선택', recommend: '', options: q.options.map((o) => mask(o.label)),
  notes: q.options.filter((o) => o.description).map((o) => mask(`${o.label}: ${o.description}`)), deadline: '', verified: true, vague: false, dropped: false, at: a.at,
  id: `${a.id}|${n}`, said: mask(q.question),
}));

/** late: 상태가 바뀐 뒤의 기록을 아직 다 읽지 못했다. d 가 있어도 조금 전의 것이다 */
export function toCard(s: Session, d: Digest | null, now = Date.now(), late = false): Card {
  // 상태는 지금 것인데 기록은 조금 전 것이면, 마친 세션이 「멈췄다」나 옛 보고로 「끝남」이 된다
  const name = mask(s.name), last = d?.reports.at(-1), idle = s.state === 'idle' && !late;
  const calm = idle && now - Math.max(s.since, d?.human?.at ?? 0, d?.now?.at ?? 0) > SETTLE;
  /** 한도나 오류로 막 멈춰, 다른 계정으로 넘어가는 중일 수 있다 */
  const passing = idle && !!d?.stuck && now - d.stuck.at <= HANDOVER, halted = idle && !!d?.halted;
  const stuck = !idle || !d || halted || passing ? '' : d.stuck ? errorText(mask(d.stuck.text)) : !calm ? '' : d.human && !d.reports.length && !d.now ? SILENT : d.open ? CUT : '';
  // 물음 창이 떠 있던 채로 꺼진 세션. 창은 이제 없으므로 글로 답하실 수 있게 보통 물음으로 보인다
  const lost = calm && d?.ask ? askItems(d.ask) : [];
  /** 보내신 답 가운데 세션이 아직 읽고 보고하지 않은 것 */
  const told = (i: Item) => { const a = answered.get(`${s.sid}|${i.id}`); return a && !(last && d!.human && d!.human.at >= a.t) ? a : null; };
  /** 보고까지 하고도 남아 있는 물음은 다시 보인다. 되물으셨거나 아직 정하지 않으신 것이다. 미루셨던 물음만은 똑똑히 정하셨으면 거기서 끝난다 */
  const done = (i: Item) => !!told(i) || (!!i.left && !!answered.get(`${s.sid}|${i.id}`)?.final);
  const base = {
    id: `${s.sid}:${s.pid}`, sid: s.sid, name, title: name, folder: s.folder, terminal: s.terminal, pid: s.pid, at: last?.at ?? d?.now?.at ?? d?.human?.at ?? 0,
    items: lost.filter((i) => !done(i)), plans: [] as string[], unread: 0, done: '', running: '', now: mask(d?.now?.text ?? '').split('\n').find((l) => l.trim())?.slice(0, 160) ?? '', working: s.state === 'working' || s.state === 'background',
    report: mask(last?.text ?? d?.now?.text ?? ''), order: mask(d?.human?.text ?? '').slice(0, 1500), orderAt: d?.human?.at ?? 0, link: mask(d?.link ?? ''), after: 0, stuck, halted, key: '', put: null as Reason | null, sent: null as Card['sent'],
  };
  /** 멈춘 때. 마지막 보고는 그보다 훨씬 앞일 수 있다 */
  const stopped = Math.max(base.at, d?.stuck?.at ?? s.since);
  if (s.state === 'window' && d?.ask) return { ...base, key: `window:${d.ask.id}`, lane: '답할 것', by: 'window', at: d.ask.at, items: askItems(d.ask) };
  // 무엇을 고르라는지 모르는 창은 한도 안내처럼 저절로 닫히는 것일 수 있다. 허락 창만은 바로 알린다
  if (s.state === 'window' && s.waitingFor !== 'permission prompt' && now - s.since <= HANDOVER) return { ...base, lane: '도는 중', by: 'window' };
  if (s.state === 'window') return { ...base, at: s.since, lane: '손이 필요한 것', by: 'window', title: `${name}: ${WINDOW[s.waitingFor] ?? '고르는 창'}이 떠 있습니다` };
  // 막 띄워 아직 말을 나누지 않은 세션은 기록 파일이 없다
  if (!s.path && s.state === 'idle') return { ...base, lane: '끝남', by: 'none' };
  // 기록을 못 읽은 세션은 끝난 것이 아니라 모르는 것이다
  if (!d && late) return { ...base, at: s.since, lane: '읽는 중', by: 'pending' };
  if (!d) return { ...base, lane: s.state === 'working' ? '도는 중' : '답할 것', by: 'failed' };
  const clean = (rs: Report[]) => rs.map((r) => ({ at: r.at, text: mask(r.text) }));
  const left = leftovers(clean(d.humans), clean(d.before), clean(d.held)).filter((l) => !put.get(`${s.sid}|${l.id}`));
  const finish = (asked: Item[], reports: Report[], key: string, more: Pick<Card, 'by'> & Partial<Card>): Card => {
    const every = [...asked.map(raise), ...left.filter((l) => !asked.some((i) => sameAsk(l.said, i.quote))).map(raise), ...lost];
    const items = every.filter((i) => !done(i)), sent = every.map(told).findLast(Boolean) ?? null;
    // 물음이 담긴 보고 가운데 가장 최근 것을 원문으로 보여 준다
    const n = reports.findLastIndex((r) => items.some((i) => i.at === r.at)), src = reports[n];
    const at = stuck && !items.length ? stopped : Math.max(src?.at ?? base.at, base.items[0]?.at ?? 0), gone = items.length ? put.get(key)?.why ?? null : null;
    const lane: Lane = gone ? '끝남' : sent && sent.how !== 'sent' ? '손이 필요한 것'
      : !items.length ? (stuck ? '손이 필요한 것' : idle && !passing && !sent ? '끝남' : '도는 중')
      : now - at > STALE && !items.some((i) => near(i.deadline, now)) ? '묵은 물음' : items.some((i) => i.kind !== '손') ? '답할 것' : '손이 필요한 것';
    return { ...base, key, put: gone, sent, lane, items, at, report: src?.text ?? base.report, after: src ? reports.length - 1 - n : 0, ...more };
  };
  // 새 보고 없이 멈췄어도, 떠 있던 물음과 미뤄 두신 물음은 답을 기다린다
  if (calm && !d.reports.length && (left.length || lost.length)) return finish([], [], `rest:${d.ask?.id ?? d.human?.at}`, { by: 'none' });
  if (halted && !d.reports.length) return { ...base, lane: '끝남', by: 'none' };
  if (stuck && !d.reports.length) return { ...base, lane: '손이 필요한 것', by: 'none', at: stopped };
  // 묻고 끝난 뒤 알림에 깨어나 다시 일하는 세션도 물음은 그대로 남아 있다. 끝맺은 보고가 없을 때만 「도는 중」으로 끝낸다
  if (!d.reports.length && (passing || (!calm && (!idle || d.human)))) return { ...base, lane: '도는 중', by: 'none' };
  if (!d.reports.length && !d.now) return { ...base, lane: '끝남', by: 'none' };
  const input = judgeInput(d);
  const key = `${VERSION}:${createHash('sha256').update(input.text).digest('hex').slice(0, 24)}`;
  const hit = load()[key];
  if (!hit) {
    const f = failed.get(key);
    if (!inflight.has(key) && !waiting.has(key) && (f?.until ?? 0) <= Date.now()) { waiting.set(key, input.text); pump(); }
    // 판정이 실패하면 원문을 직접 보시도록 「답할 것」에 둔다
    const gone = f ? put.get(key)?.why ?? null : null;
    return { ...base, key, put: gone, lane: gone ? '끝남' : f || base.items.length ? '답할 것' : '읽는 중', by: f ? 'failed' : 'pending' };
  }
  hit.used = Date.now();
  const found = settleAll(hit.v.items, input.reports, input.before);
  return finish(found.length ? found : missed(input.reports.at(-1)!), input.reports, key, {
    by: 'model', title: mask(hit.v.title) || name, unread: input.unread, done: hit.v.done, running: hit.v.running,
    plans: hit.v.plans.filter((p) => input.reports.some((r) => inSource(p, r.text))),
  });
}

export const LANES: Lane[] = ['답할 것', '손이 필요한 것', '묵은 물음', '읽는 중', '도는 중', '끝남'];
/** 기한이 오늘이거나 어제 막 지난 것 먼저, 그다음 최근 것부터. 오래전에 지난 기한은 앞세우지 않는다 */
export function order(a: Card, b: Card, now = Date.now()): number {
  const due = (c: Card) => (c.items.some((i) => near(i.deadline, now)) ? 0 : 1);
  return LANES.indexOf(a.lane) - LANES.indexOf(b.lane) || due(a) - due(b) || b.at - a.at;
}

/** 기록까지 다 읽고 본 마지막 상태(대화 번호 → 상태와 그때). 그 뒤로 상태가 그대로면, 이번에 늦게 읽혀도 달라진 것이 없다 */
const looked = new Map<string, string>();
export async function board(list: Session[], now = Date.now()): Promise<Card[]> {
  const cards = await Promise.all(list.map(async (s) => {
    const { d, late } = s.path ? await within(s.path, sys.readFor).catch(() => ({ d: null, late: false })) : { d: null, late: false }, mark = `${s.state}:${s.since}`;
    if (!late && now - s.since > SETTLE) looked.set(s.sid, mark);
    // 한 세션에서 난 오류로 모든 세션의 화면이 멈추면 안 된다
    try { return toCard(s, d, now, late && (!d || looked.get(s.sid) !== mark)); } catch (e) { console.error(`카드를 만들지 못함 ${s.sid.slice(0, 8)}: ${(e as Error).message}`); return { ...toCard(s, null, now), by: 'failed' as const }; }
  }));
  return cards.sort((a, b) => order(a, b, now));
}

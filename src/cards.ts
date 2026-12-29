// 세션 + 기록 + 판정을 카드로 합친다. 모든 세션은 반드시 한 칸에 들어간다(빠지는 세션이 없어야 한다).
import { createHash } from 'node:crypto';
import { apart, ASKING, bare, inSource, missed, posed, retold, sameAsk, settleAll, sift, type Item } from './check.ts';
import { ask, fates, type Fate, type Fates, type Verdict } from './judge.ts';
import { mask } from './mask.ts';
import { sys } from './live.ts';
import type { Session } from './sources.ts';
import { answered, keep, put, readState, writeState, type Reason } from './state.ts';
import { empty, within, type Digest, type Report } from './transcript.ts';
import { called, PASTED } from './words.ts';

export type Lane = '답할 것' | '손이 필요한 것' | '묵은 물음' | '읽는 중' | '도는 중' | '끝남';
export type Card = {
  id: string; sid: string; lane: Lane; name: string; title: string; folder: string;
  /** 우리 터미널 번호. 다른 앱에서 연 세션이면 '' 이고 pid 로 찾는다 */
  terminal: string; pid: number;
  at: number; items: Item[]; done: string; running: string; working: boolean;
  /** 앞서 보여 드린 물음 가운데 하신 말씀으로 정해진 것(closed)과, 세션이 이미 했거나 새로 물은 것(past)으로 본 것. 잘못 보았으면 아실 수 있게 보인다 */
  closed: string[]; past: string[];
  /** 카드에 원문을 붙이는 앞 보고들. 남은 물음을 한 보고(그때의 설명과 선택지는 여기에만 있다)와, 요약하지 못해 직접 보시게 하는 보고(raw)다 */
  origin: (Report & { raw?: boolean })[];
  /** 요약하지 못해 원문으로 보여 드린 보고들의 때. 거기에 물음이 있는지는 모른다. 카드를 치우시면 거기서 물은 것은 모두 끝난다 */
  seen: number[];
  /** 일하는 중에 흘린 마지막 진행 글의 첫 줄 */
  now: string;
  /** 세션이 답을 기다리지 않고 하겠다고 예고한 배포·발송·삭제(원문 문장) */
  plans: string[];
  /** 길이 때문에 판정에 넘기지 못했거나, 요약하지 못했는데 너무 많아 원문도 붙이지 못한 보고 수 */
  unread: number;
  /** 판정이 어디서 왔는지: 기록에 적힌 선택지 창 / 작은 모델 / 아직 읽는 중 / 판정 실패 */
  by: 'window' | 'model' | 'pending' | 'failed' | 'none';
  /** 기록이나 보고를 아직 다 읽지 못해, 답하실 것이 있는지 모르는가 */
  unsure: boolean;
  /** 판정하지 못한 보고에 있는, 묻는 문장 하나. 글만 훑은 것이라, 비었어도 물음이 없는 것은 아니다(doubt) */
  maybe: string;
  report: string; order: string; orderAt: number; link: string;
  /** 물음이 담긴 보고 뒤에 이어진 보고 수 — 상황이 달라졌을 수 있다는 표시 */
  after: number;
  /** 사용량 한도나 API 오류로 멈췄으면 그 글, 일하던 중에 끊겼으면 그렇다는 말 */
  stuck: string;
  /** 은석님이 Esc 로 직접 멈추신 채 쉬고 있는가 */
  halted: boolean;
  /** 은석님이 치운 카드면 그 까닭. 세션이 새 보고를 하면 key 가 바뀌지만, 치우신 물음은 세션이 다시 묻기 전에는 올라오지 않는다 */
  key: string; put: Reason | null;
  /** 이미 보낸 답. 세션이 읽고 다음 보고를 하면 사라진다 */
  sent: { t: number; how: 'sent' | 'left' | 'unknown'; why: string } | null;
};
export type Board = { cards: Card[]; error: string };

const day = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10);
const clock = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');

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
  const reports = clean(d.reports.length ? d.reports : d.now ? [d.now] : []), before = clean(d.before.slice(-6));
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

/** 바꿔 끼우는 자리. ask·fates 는 시험이, seen(카드를 보실 화면이 있는가)은 서버가 채운다 */
export const deps = { ask, fates, seen: (): boolean => true };
type Saved = { v: unknown; used: number };
const str = (x: unknown) => typeof x === 'string', strs = (x: unknown) => Array.isArray(x) && x.every(str);
/** 칸이 하나라도 빠진 판정을 받아 두면 그 세션의 카드가 다음 보고까지 만들어지지 않는다 */
const whole = (v: Partial<Verdict> | undefined) => !!v && str(v.title) && str(v.done) && str(v.running) && strs(v.plans) && Array.isArray(v.items)
  && v.items.every((i) => !!i && str(i.ask) && str(i.quote) && ['승인', '선택', '손'].includes(i.kind) && str(i.recommend) && str(i.deadline) && strs(i.options) && strs(i.notes));
const fair = (v: Partial<Fates> | undefined) => !!v && Array.isArray(v.items) && v.items.every((x) => !!x && Number.isInteger(x.no) && str(x.fate));
/** 모델에게 맡기는 두 가지. 이름은 저장본의 첫머리다. 판정문을 고치면 이름도 바꾼다 */
const JOBS = { v4: { call: (t: string): Promise<unknown> => deps.ask(t), ok: whole }, left1: { call: (t: string): Promise<unknown> => deps.fates(t), ok: fair } };
type Told = { v4: Verdict; left1: Fates };
const job = (key: string) => JOBS[key.split(':')[0] as keyof Told];
let store: Record<string, Saved> | null = null;
function load() {
  if (store) return store;
  // 판정은 다시 하면 되므로, 저장본이 깨졌으면 비우고 시작한다
  try { store = Object.fromEntries(Object.entries(readState<Record<string, Saved>>('verdicts.json', {})).filter(([k, s]) => job(k)?.ok(s?.v as never))); } catch { store = {}; }
  return store;
}
function save() {
  const week = Date.now() - 7 * 86400_000;
  const kept = Object.fromEntries(Object.entries(load()).filter(([, s]) => s.used > week));
  store = kept;
  // 디스크가 차서 못 적어도 화면은 계속 돌아야 한다. 판정은 다시 하면 된다
  try { writeState('verdicts.json', kept); } catch (e) { console.error(`판정 저장 실패: ${(e as Error).message}`); }
}

const waiting = new Map<string, { sid: string; text: string }>(), inflight = new Set<string>();
/** 볼 화면이 없어도 읽을 대화와 언제까지인지. 그 칸을 닫아도 되는지 가릴 때만 적는다 */
const wanted = new Map<string, number>();
export const want = (sid: string, ms: number): void => { wanted.set(sid, Date.now() + ms); };
const heeded = (sid: string) => deps.seen() || (wanted.get(sid) ?? 0) > Date.now();
const failed = new Map<string, { n: number; until: number }>();
const MAX = 5;
/** 1분, 2분, 4분… 으로 늘려 쉬되 most 분을 넘지 않는다 */
const pause = (n: number, most: number) => Date.now() + Math.min(2 ** (n - 1), most) * 60_000;
/** 잇달아 실패한 판정의 수와 그 탓에 모두 쉬는 때. 한도에 닿았거나 로그인이 풀리면 무엇을 맡겨도 실패하는데, 저마다 다시 부르면 같은 계정으로 하루에 수천 번이 나간다 */
const slump = { n: 0, until: 0 };
function pump() {
  // 볼 화면이 없거나 쉬는 동안 줄을 남겨 두면, 그사이 지나간 보고까지 나중에 한꺼번에 부른다. 다시 볼 때 그때의 것만 선다
  if (slump.until > Date.now()) return waiting.clear();
  for (const [key, { sid, text }] of waiting) {
    if (!heeded(sid)) { waiting.delete(key); continue; }
    // 실패할수록 적게 맡긴다. 다섯 번 잇달아 실패한 뒤로는 하나씩만 해 본다
    if (inflight.size >= Math.max(1, MAX - slump.n)) return;
    waiting.delete(key);
    if ((failed.get(key)?.until ?? 0) > Date.now()) continue;
    inflight.add(key);
    Promise.resolve().then(() => job(key).call(text)).then((v) => {
      if (!job(key).ok(v as never)) throw new Error('판정의 칸이 빠졌습니다');
      load()[key] = { v, used: Date.now() };
      failed.delete(key);
      slump.n = slump.until = 0;
      save();
    }).catch(() => {
      const n = (failed.get(key)?.n ?? 0) + 1;
      failed.set(key, { n, until: pause(n, 60) });
      // 글 하나가 늘 실패하는 것은 그 글 탓이다. 그것 때문에 나머지까지 쉬지 않게 처음 실패한 것만 센다
      if ((n === 1 || slump.n >= MAX) && ++slump.n >= MAX) slump.until = pause(slump.n - MAX + 1, 30);
    }).finally(() => { inflight.delete(key); pump(); });
  }
}
const nameOf = (name: keyof Told, text: string) => `${name}:${createHash('sha256').update(text).digest('hex').slice(0, 24)}`;
/** 저장본에서 찾고, 없으면 뒤에서 맡긴다. v 가 없으면 아직 읽는 중이거나, 실패한 것이다. 실패했던 것도 지금 다시 읽는 중이면 yet 이다 */
function judged<K extends keyof Told>(sid: string, name: K, text: string): { key: string; v?: Told[K]; failed: boolean; yet: boolean } {
  const key = nameOf(name, text), hit = load()[key], f = failed.get(key);
  if (hit) { hit.used = Date.now(); return { key, v: hit.v as Told[K], failed: false, yet: false }; }
  if (heeded(sid) && !inflight.has(key) && (f?.until ?? 0) <= Date.now()) { waiting.set(key, { sid, text }); pump(); }
  // 모두 쉬는 동안에는 「읽는 중」이 아니다. 원문을 보시게 한다
  const lost = !!f || (slump.n >= MAX && !inflight.has(key));
  return { key, failed: lost, yet: !lost || inflight.has(key) || waiting.has(key) };
}

// ── 앞서 보여 드린 물음. 은석님이 다른 말씀을 하셨거나 되물으신 것까지 답으로 치면, 정하지 않으신 물음이 말없이 사라진다
/** at 은 그때의 마지막 보고나 말씀의 때다. part 는 그 앞에 읽지 못한 보고가 있어 다시 가려야 하는 차례다 */
type Shown = { at: number; items: Item[]; part?: boolean };
const FORGET = 60 * 86400_000;
let shown: Record<string, Shown[]> | null = null;
const sound = (i: Item) => !!i && [i.id, i.ask, i.said, i.quote, i.kind, i.recommend, i.deadline].every(str) && strs(i.options) && strs(i.notes);
const known = () => (shown ??= Object.fromEntries(Object.entries(readState<Record<string, Shown[]>>('shown.json', {})).filter(([, v]) => Array.isArray(v) && v.every((x) => !!x && Array.isArray(x.items) && x.items.every(sound)) && (v.at(-1)?.at ?? 0) > Date.now() - FORGET)));
/** 마지막 말씀을 하시기 바로 전에 보여 드린 것. 계정이 바뀌면 대화 번호는 달라져도 보고의 때는 같다. 여러 세션이 같은 보고를 적어 두었으면 뒤에 생긴 세션의 것이 맞다(그사이 치우셨을 수 있다).
 *  part 면 다시 가려야 하는 차례의 것도 준다. 더 거스르지 않을 때는, 오래전에 다 가린 것보다 바로 앞에 보여 드린 것이 맞다 */
function shownBefore(sid: string, d: Digest, part = false): Shown | undefined {
  const turn = d.human?.at ?? 0, fits = (x: Shown) => x.at < turn && (part || !x.part), mine = known()[sid]?.findLast(fits), at = new Set([...d.before, ...d.humans].map((r) => r.at));
  if (mine && !part) return mine;
  return [...Object.values(known()).flat().filter((x) => fits(x) && at.has(x.at)), ...(mine ? [mine] : [])].sort((a, b) => a.at - b.at).at(-1);
}
function write(sid: string, next: Shown[]): void {
  const all = known();
  if (JSON.stringify(all[sid]) === JSON.stringify(next)) return;
  shown = { ...all, [sid]: next };
  keep('shown.json', shown);
}
/** 처음 보는 세션은 여기까지 보았다고 적어 둔다. 그 뒤의 보고를 읽기 전에 다른 말씀을 하셔도 어디부터 읽지 않았는지 안다 */
const meet = (sid: string, d: Digest) => { if (!known()[sid]) write(sid, [shownBefore(sid, d) ?? { at: d.human?.at ?? 0, items: [] }]); };
/** 다 가리지 못한 차례(part)도 적어 둔다. 적지 않았더니, 요약하지 못한 카드를 치우신 뒤 말씀을 잇달아 하시면 그사이 보여 드린 다른 물음이 말없이 사라졌다. 그 뒤 차례를 다 가리면 버린다 */
function remember(sid: string, d: Digest, items: Item[], part = false): Shown {
  const base = shownBefore(sid, d), turn = d.human?.at ?? 0, all = known()[sid] ?? [], halves = all.filter((x) => x.part), now: Shown = { at: d.reports.at(-1)?.at ?? turn, items, ...(part && { part }) };
  write(sid, part ? [...all.filter((x) => !x.part), ...halves.filter((x) => x.at < turn).slice(-12), now].sort((a, b) => a.at - b.at) : [...(base ? [base] : []), now, ...halves.filter((x) => x.at > now.at)]);
  return now;
}
const TALK = 12_000;
/** 물음 목록과 그 뒤에 오간 말. 보고는 최근 셋을 넉넉히, 그보다 앞선 것은 첫머리만 담는다 */
function talk(ask: Item[], humans: Report[], reports: Report[]): string {
  let left = TALK;
  // 보고에 「[은석님]」으로 시작하는 줄이 섞여 있으면 하신 말씀으로 읽힌다
  const own = (r: Report, n: number) => clip(r.text, n).text.replace(/^(\s*)\[(?=(?:물음|은석님|세션)\])/gm, '$1〔');
  const told = reports.toReversed().map((r, n) => ({ at: r.at, t: own(r, n < 3 ? 2500 : 500) })).filter((x) => (left -= x.t.length) >= 0);
  const all = [...humans.map((h) => ({ at: h.at, t: `[은석님]\n${own(h, 1500)}` })), ...told.map((x) => ({ at: x.at, t: `[세션]\n${x.t}` }))].sort((a, b) => a.at - b.at);
  return [`[물음]\n${ask.map((i, n) => `${n + 1}. ${i.ask.replace(/\s+/g, ' ')}`).join('\n')}`, ...all.map((x) => x.t)].join('\n\n');
}
/** 이번 보고에서 물은 것과 앞에서 남은 것을 한 목록으로. 다시 물은 것은 한 번만 보인다 */
const together = (asked: Item[], left: Item[]) => apart([...asked.map((i) => { const l = left.find((x) => sameAsk(x, i)); return l ? { ...i, was: l.place ?? l.id, ...(l.again && { again: Math.max(l.again, i.again ?? i.at) }) } : i; }), ...left.filter((l) => !asked.some((i) => sameAsk(l, i)))].map(raise));
const marks = (key: string, ids: string[], seen: number[]) => [key, ...seen.map((t) => `보고|${t}`), ...ids.map((id) => `물음|${id}`)];
/** 카드를 치우실 때 적는 이름들. 치우시면 그 카드에 보인 것만 끝난다. 카드의 key 는 보고가 바뀌면 달라지므로, 물음은 하나씩(「물음|」) 원문으로 보여 드린 보고는 통째로(「보고|」) 적는다 */
export const putKeys = (c: Pick<Card, 'key' | 'items' | 'seen'>): string[] => marks(c.key, c.items.flatMap(called), c.seen);
/** 누르신 화면에 그려져 있던 물음의 이름들(ids), 원문을 붙인 보고(seen), 멈췄다는 말(stuck). 쓰시는 동안에는 카드를 새로 그리지 않는다 */
export type Drawn = { ids?: unknown; seen?: unknown; stuck?: unknown };
/** 카드를 치우거나(까닭) 되돌린다(null). 그려져 있지 않던 것까지 치우면 보신 적 없는 물음이 사라지고, 그사이 다시 읽혀 달라진 카드에 맞추면 보시고 치우신 것이 남는다. 그래서 그려져 있던 것을 그대로 적는다.
 *  한 번에 적은 것은 때가 같다. 되돌릴 때 이름으로 지우면 앞서 따로 치우신 물음까지 돌아오고, 그사이 달라진 이름은 남는다 */
export function clear(c: Card, why: Reason | null, drawn: Drawn = {}): void {
  const t = put.get(c.key)?.t, of = <T>(xs: unknown, is: (x: unknown) => x is T) => (Array.isArray(xs) ? xs.filter(is).slice(0, 300) : null);
  if (!why) return put.drop((_, m) => m.t === t);
  const ids = of(drawn.ids, (x) => typeof x === 'string') ?? c.items.flatMap(called), seen = of(drawn.seen, (x): x is number => Number.isSafeInteger(x)) ?? c.seen;
  put.set(marks(c.key, ids, seen), { why, t: Date.now(), stuck: !!c.stuck && drawn.stuck !== false });
}
const when = (key: string) => put.get(key)?.t ?? 0;
/** 치우신 보고를 뺀 것. 같은 글을 되풀이한 것도 함께 뺀다 */
const unseen = (rs: Report[]) => rs.filter((r) => !rs.some((x) => x.text === r.text && when(`보고|${x.at}`)));
/** 직접 치우셨는가. 원문으로 보시고 치우신 보고의 물음도 그렇다. 치우신 뒤에 세션이 다시 물은 것은 새 물음이다 */
const off = (i: Item) => { const at = i.again ?? i.at; return marks(`보고|${at}`, called(i), []).some((k) => when(k) > at); };
/** 은석님을 기다리는 것이 있을 수 있으면 그 까닭. 요약하지 못했거나 길어서 넘기지 못한 보고는 글이 어떻게 보이든 모르는 것이다. 칸을 지키고 알려 드리는 데 쓴다 */
export const doubt = (c: Card): string => c.maybe || (c.put ? '' : c.seen.length ? '요약하지 못한 보고가 있습니다' : c.unread ? `읽지 못한 앞 보고가 ${c.unread}개 있습니다` : '');
/** 마지막 말씀을 하시기 바로 전의 모습 */
function earlier(d: Digest): Digest {
  const human = d.humans.at(-2) ?? null, from = human?.at ?? 0;
  return { ...empty(), human, humans: d.humans.slice(0, -1), reports: d.before.filter((r) => r.at > from), before: d.before.filter((r) => r.at <= from) };
}
/** 판정하지 못한 채 지나간 것이 있으면 sure 가 아니다. 그때 yet 은 그것을 지금 다시 읽는 중인가, raw 는 원문을 보여 드릴 보고, maybe 는 거기서 묻는 문장 하나다.
 *  raw 에서 묻는 말이 보이는지는 가리지 않는다. 규칙으로 가렸더니 「운영 배포: 은석님 승인 필요」로 끝난 보고가 말없이 사라졌다.
 *  뒤에서 같은 문장으로 다시 여쭈었거나 답하셨어도 거두지 않는다. 다른 일을 물은 것일 수 있어, 거두면 답하지 않으신 물음이 사라진다 */
type Gap = { sure: boolean; yet: boolean; raw: Report[]; maybe: string };
const CLEAR: Gap = { sure: true, yet: false, raw: [], maybe: '' };
/** 요약하지 못한 앞 보고의 원문을 카드 하나에 붙이는 수. 치우시면 나머지가 보인다 */
const RAW = 8;
/** 요약하지 못한 보고 가운데 원문을 붙일 것. 되풀이한 글은 하나로 치고, 넘치면 묻는 문장이 있는 것과 최근 것부터 고른다 */
function attached(rs: Report[]): Report[] {
  const once = rs.filter((r, n) => rs.findLastIndex((x) => x.text === r.text) === n);
  if (once.length <= RAW) return once;
  const asks = new Set(once.filter((r) => posed(r.text).length));
  return once.toSorted((a, b) => Number(asks.has(b)) - Number(asks.has(a)) || b.at - a.at).slice(0, RAW).sort((a, b) => a.at - b.at);
}
/** 읽지 못한 보고들에서 짚어 드릴 묻는 문장 하나. 카드에 있는 물음(items)과 같은 말보다 없는 말이 먼저다 */
function hinted(rs: Report[], items: Item[]): string {
  const all = attached(rs).toReversed().flatMap((r) => posed(mask(r.text), items.filter((i) => rs.some((x) => x.at === i.at && x.text === r.text))));
  return all.find((q) => !items.some((i) => inSource(q, i.said))) ?? all[0] ?? '';
}
/** 마지막 말씀을 하실 때 답을 기다리던 물음. 읽기 전에 다른 말씀을 하셨거나 판정이 실패한 채 지나간 보고는 지금이라도 읽는다(deep 차례 앞까지). 읽는 중이면 null */
function standing(sid: string, d: Digest, deep: number): (Shown & Gap) | null {
  const base = shownBefore(sid, d, !deep), last = d.before.at(-1);
  if (!base || !deep || !last || last.at <= base.at) return { at: base?.at ?? 0, items: base?.items ?? [], ...CLEAR };
  const was = earlier(d), input = judgeInput(was);
  // 원문을 보시고 치우신 보고는 다시 읽을 까닭이 없다
  const left = unseen(was.reports), got = left.some((r) => r.at > base.at) ? judged(sid, 'v4', input.text) : null;
  // 보고 없이 말씀만 이으신 것은 차례로 세지 않는다. 세면 셋을 잇달아 하신 것만으로 경고가 사라진다
  const kept = carried(sid, was, deep - Number(was.reports.length > 0));
  if (!kept) return null;
  const had = got?.v ? { at: last.at, items: kept.left } : soFar(sid, was, base, kept), late = left.filter((r) => r.at > had.at);
  if (late.length && !got!.failed) return null;
  const items = together(got?.v ? asking(got.v, input, was) : was.reports.some((r) => r.at > had.at) ? missed(input.reports.at(-1)!) : [], had.items);
  // 읽지 못한 채 치우신 것은 적어 두지 않는다. 적어 두면 되돌리셔도 돌아오지 않는다
  if (kept.sure && (got?.v || !was.reports.length)) return { ...remember(sid, was, items), ...CLEAR };
  return { at: last.at, items, sure: false, yet: kept.yet || (late.length > 0 && got!.yet), raw: [...kept.raw, ...late], maybe: hinted(late, items) || kept.maybe };
}
/** 끝의 보고를 읽지 못한 차례에서, 그 앞까지 읽고 보여 드린 물음. 새 보고를 읽을 때까지 그대로 남은 것이다. 적어 둔 것(was)이 이 차례의 것이 아니면 앞에서 남은 것(kept)에서 시작하고, 그 뒤에 읽은 것은 저장된 판정에서 되찾는다 */
function soFar(sid: string, d: Digest, was: Shown | undefined, kept: Kept | null): Shown {
  // 적어 둔 뒤에 온 보고를 보고 정해졌거나 지나간 것으로 가린 것은 뺀다
  const over = kept ? [...kept.closed, ...kept.past].map((i) => i.id) : [];
  const turn = d.human?.at ?? 0, had = was && was.at > turn ? { at: was.at, items: was.items.filter((i) => !over.includes(i.id)) } : { at: 0, items: kept?.left ?? [] };
  for (let n = d.reports.length - 1; n > Math.max(0, d.reports.length - 1 - BACK) && d.reports[n - 1].at > had.at; n--) {
    const part = { ...d, reports: d.reports.slice(0, n) }, at = d.reports[n - 1].at, mark = `${sid}|${turn}|${n}|${at}`;
    if (names.size > 5000) names.clear();
    if (!names.has(mark)) names.set(mark, nameOf('v4', judgeInput(part).text));
    const hit = load()[names.get(mark)!];
    // 그 판정은 이 차례의 보고를 모두 보고 고른 것이다. 적어 둔 것에서는 앞 차례에서 남은 물음만 잇는다
    if (hit) return { at, items: together(asking(hit.v as Verdict, judgeInput(part), part), had.items.filter((i) => i.at <= turn)).map(leave) };
  }
  return { at: had.at, items: had.items.map(leave) };
}
/** 읽지 못한 보고를 몇 개까지 거슬러 볼까. 글을 다시 만드는 일이 무거워 이름을 외워 둔다 */
const BACK = 30, names = new Map<string, string>();
/** 모델이 고른 물음을 원문과 맞춘 것. 하나도 고르지 않았으면 보고의 끝을 직접 본다 */
function asking(v: Verdict, input: Input, d: Digest): Item[] {
  const found = settleAll(v.items, input.reports, input.before, d.human?.text), items = found.length ? found : missed(input.reports.at(-1)!);
  return items.map((i) => { const again = off(i) && retold(i, input.reports, items.filter((x) => x !== i)); return again ? { ...i, again } : i; });
}
/** 앞서 보여 드린 물음을 아직 정하지 않으신 것(left), 정해진 것으로 본 것(closed), 지나간 것으로 본 것(past)으로 가른다. 모델이 읽는 중이면 null */
type Kept = Record<'left' | 'closed' | 'past', Item[]> & Gap;
const NONE: Kept = { left: [], closed: [], past: [], ...CLEAR };
/** 앞 보고에서 남은 물음으로 보인다. 번호는 마지막 보고의 것만 뜻이 있다 */
const leave = (i: Item): Item => ({ ...i, left: true, no: '', loose: i.loose || bare(i) });
function carried(sid: string, d: Digest, deep = 2): Kept | null {
  const base = standing(sid, d, deep);
  if (!base) return null;
  const { sure, yet, raw, maybe } = base;
  if (!base.items.length) return { ...NONE, sure, yet, raw, maybe };
  const since = (rs: Report[]) => rs.filter((r) => r.at > base.at).map((r) => ({ at: r.at, text: mask(r.text) }));
  const humans = since(d.humans), reports = since([...d.before, ...d.reports]), { held, ask } = sift(base.items, humans.map((h) => h.text));
  // 정하지 않으신 것도 그사이 다시 물었거나 필요 없어졌을 수 있다. 직접 치우신 것은 따지지 않지만 글에서 빼지도 않는다. 빼면 글이 달라져, 치우신 카드가 다시 「읽는 중」이 된다
  const open = base.items.filter((i) => held.includes(i) || ask.includes(i)), weigh = reports.length ? open : ask, got = weigh.some((i) => !off(i)) ? judged(sid, 'left1', talk(weigh, humans, reports)) : null;
  if (got && !got.v && !got.failed) return null;
  // 모델이 답하지 못했으면 남겨 둔다. 한 번 더 보시는 것이 잃는 것보다 낫다
  const by = (f: Fate) => weigh.filter((i, n) => !off(i) && got?.v?.items.find((x) => x.no === n + 1)?.fate === f), closed = by('정함').filter((i) => ask.includes(i)), past = by('지남');
  return { left: open.filter((i) => !closed.includes(i) && !past.includes(i)).map(leave), closed, past, sure: sure && !(got && !got.v), yet: yet || !!got?.yet, raw, maybe };
}

// 모델이 가볍게 본 것도 이런 낱말이 있으면 「승인」으로 올린다. 내리지는 않는다.
const HEAVY = /배포|발송|보낼|보내|출시|제출|회신|답장|마이그레이션|전송|게시|공지|올릴까|올려도|삭제|지울|지워|지우|비울|결제|환불|송금|이체|해지|머지|병합|merge|푸시|push|\bDROP\b|\bDELETE\b|TRUNCATE|운영(?:에|\s*(?:DB|서버|반영|적용|설정|환경|스위치))|재시작|재기동|롤백|폐기|교체|rotate|과금|구매|되돌리기 어려|되돌릴 수 없/i;
const raise = (i: Item): Item => (i.kind === '선택' && HEAVY.test([i.ask, i.quote, ...i.notes].join(' ')) ? { ...i, kind: '승인' } : i);
/** 이보다 오래된 물음은 그사이 다른 세션이 처리했을 수 있어 따로 모은다 */
const STALE = 3 * 86400_000;
const near = (d: string, now: number) => !!d && d <= day(now) && d >= day(now - 86400_000);

/** 턴을 끝맺지 못한 채 쉬고 있으면 맥이나 프로세스가 꺼져 끊긴 것이다 */
const CUT = '하던 일을 끝맺지 못하고 멈췄습니다', SILENT = '지시를 받은 뒤 답 없이 멈췄습니다';
/** 다른 세션이 읽는 말에도 실린다. 제어 글자를 빼고 한 줄로 줄인다 */
const brief = (s: string) => { const t = s.replace(/[\p{Cc}\s]+/gu, ' ').trim(); return t.length > 160 ? `${t.slice(0, 160)}…` : t; };
/** 상태와 기록은 조금 어긋나게 적힌다. 그 사이를 「멈췄다」고 알리지 않도록 이만큼 지켜본다 */
const SETTLE = 5000;
/** ccr 의 자동 전환이 켜져 있으면 한도에 걸려도 몇 초 만에 다른 계정으로 이어진다. 은석님이 2026-12-25 에 끄셨지만, 다시 켜셔도 헛알림이 가지 않게 이만큼은 지켜본다 */
const HANDOVER = 20_000;
const errorText = (t: string) => `${/hit your [\w ]*limit|한도/i.test(t) ? '사용량 한도에 걸려 멈췄습니다. 저절로 이어지지 않습니다. 한도가 풀린 뒤에 이어서 하라고 보내 주세요.' : 'API 오류로 멈췄습니다.'} (${t.trim()})`;

const WINDOW: Record<string, string> = { 'permission prompt': '허락을 묻는 창', 'input needed': '물음 창' };

/** 선택지 창은 질문과 선택지가 기록에 그대로 있다. 모델을 거치지 않는다 */
const askItems = (a: NonNullable<Digest['ask']>): Item[] => a.questions.map((q, n) => raise({
  ask: mask([q.header, q.question].filter(Boolean).join(': ')), quote: mask(q.question), kind: q.options.length ? '선택' : '손', recommend: '', options: q.options.map((o) => mask(o.label)),
  notes: q.options.filter((o) => o.description).map((o) => mask(`${o.label}: ${o.description}`)), deadline: '', verified: true, vague: false, dropped: false, at: a.at,
  id: `${a.id}|${n}`, said: mask(q.question), multi: !!q.multiSelect, about: q.options.map((o) => mask(o.description ?? '')),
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
  /** 보내신 답 가운데 세션이 아직 읽지 않은 것. 읽은 뒤에는 정하신 말인지 되물으신 말인지를 따로 가린다 */
  const told = (i: Item) => { const a = answered.get(`${s.sid}|${i.id}`); return a && !(d!.human && d!.human.at >= a.t) ? a : null; };
  if (d && !late) meet(s.sid, d);
  const base = {
    id: `${s.sid}:${s.pid}`, sid: s.sid, name, title: name, folder: s.folder, terminal: s.terminal, pid: s.pid, at: last?.at ?? d?.now?.at ?? d?.human?.at ?? 0,
    items: lost.filter((i) => !told(i)), plans: [] as string[], closed: [] as string[], past: [] as string[], origin: [] as Card['origin'], seen: [] as number[], unread: 0, done: '', running: '', now: mask(d?.now?.text ?? '').split('\n').find((l) => l.trim())?.slice(0, 160) ?? '', working: s.state === 'working' || s.state === 'background',
    report: mask(last?.text ?? d?.now?.text ?? ''), order: mask((d?.human?.text ?? '').replace(PASTED, '\n').trim()).slice(0, 1500), orderAt: d?.human?.at ?? 0, link: mask(d?.link ?? ''), after: 0, stuck, halted, maybe: '', key: '', put: null as Reason | null, sent: null as Card['sent'],
    // 막 쉬었는데 끝맺은 보고가 없으면 마지막 보고가 막 적히는 중이다
    unsure: late || (idle && !calm && !!d && (d.open || !d.reports.length)),
  };
  /** 멈춘 때. 마지막 보고는 그보다 훨씬 앞일 수 있다 */
  const stopped = Math.max(base.at, d?.stuck?.at ?? s.since);
  if (s.state === 'window' && d?.ask) { const items = askItems(d.ask); return { ...base, key: `window:${d.ask.id}`, lane: items.every((i) => i.options.length) ? '답할 것' : '손이 필요한 것', by: 'window', at: d.ask.at, items, sent: items.map(told).findLast(Boolean) ?? null }; }
  // 무엇을 고르라는지 모르는 창은 한도 안내처럼 저절로 닫히는 것일 수 있다. 허락 창만은 바로 알린다
  if (s.state === 'window' && s.waitingFor !== 'permission prompt' && now - s.since <= HANDOVER) return { ...base, lane: '도는 중', by: 'window' };
  if (s.state === 'window') { const now = `${WINDOW[s.waitingFor] ?? '고르는 창'}이 떠 있습니다`; return { ...base, at: s.since, lane: '손이 필요한 것', by: 'window', now, title: `${name}: ${now}` }; }
  // 막 띄워 아직 말을 나누지 않은 세션은 기록 파일이 없다
  if (!s.path && s.state === 'idle') return { ...base, lane: '끝남', by: 'none' };
  // 기록을 못 읽은 세션은 끝난 것이 아니라 모르는 것이다
  if (!d && late) return { ...base, at: s.since, lane: '읽는 중', by: 'pending' };
  if (!d) return { ...base, lane: s.state === 'working' ? '도는 중' : '답할 것', by: 'failed', unsure: !!s.path };
  // 말씀하신 뒤 아직 보고가 없으면 정하셨는지 따질 때가 아니다
  const kept = d.reports.length || calm ? carried(s.sid, d) : NONE;
  // 앞 보고를 판정하지 못한 채 지나왔으면, 이번 보고를 읽었어도 거기에 물음이 있었는지는 모른다
  if (kept) { base.unsure ||= kept.yet; base.maybe = brief(kept.maybe); }
  type Mark = ReturnType<typeof put.get>;
  /** 멈춘 것을 보신 적이 없다. 치우신 뒤에 멈췄거나, 멈춘 줄 모르고 치우셨다. 치우신 물음 대신 멈춘 것을 보여 드린다. 되돌리시면 물음이 돌아온다 */
  const cut = (m: Mark = null) => !!stuck && (!m?.stuck || stopped > m.t);
  /** 답하실 물음이 없는 카드의 칸 */
  const rest = (m?: Mark): Lane => (cut(m) ? '손이 필요한 것' : idle && !passing ? '끝남' : '도는 중');
  const beside = (items: Item[], raw: Report[]): Pick<Card, 'origin' | 'seen' | 'unread'> => {
    const show = attached(raw), same = (r: Report) => show.some((x) => x.text === r.text);
    const left = [...d.before, ...d.reports.slice(0, -1)].filter((r) => items.some((i) => i.left && i.at === r.at) && !same(r));
    return { origin: [...left, ...show.map((r) => ({ ...r, raw: true }))].sort((a, b) => a.at - b.at).map((r) => ({ ...r, text: mask(r.text) })), seen: raw.filter(same).map((r) => r.at), unread: new Set(raw.map((r) => r.text)).size - show.length };
  };
  const finish = (asked: Item[], reports: Report[], key: string, more: Pick<Card, 'by'> & Partial<Card>): Card => {
    const mark = put.get(key), every = [...together(asked, kept!.left), ...lost], fresh = every.filter((i) => !off(i));
    // 가리지 못한 것이 있으면 여기까지 다 보았다고 적지 않는다. 다음 말씀 뒤에 다시 가린다
    remember(s.sid, d, fresh, !kept!.sure);
    // 치우신 카드에는 무엇을 치우셨는지 보인다. 보여 드린 적 없는 것이 뒤늦게 읽혔으면 치운 카드가 아니다
    const shut = !fresh.length && !kept!.raw.length ? mark : null, items = shut && cut(shut) ? [] : (shut ? every : fresh).filter((i) => !told(i)), sent = every.map(told).findLast(Boolean) ?? null;
    // 물음이 담긴 보고 가운데 가장 최근 것을 원문으로 보여 준다
    const n = reports.findLastIndex((r) => items.some((i) => i.at === r.at)), src = reports[n], side = beside(items, kept!.raw);
    // 물음 없이 경고만 있던 카드를 치우셨어도 되돌리실 수 있어야 한다
    const gone = shut && (items.length || !every.length || cut(shut)) ? shut.why : null, at = stuck && (gone || !items.length) ? stopped : Math.max(src?.at ?? base.at, base.items[0]?.at ?? 0);
    const lane: Lane = gone ? rest(shut) : sent && sent.how !== 'sent' ? '손이 필요한 것'
      : !items.length ? (sent && !stuck ? '도는 중' : rest())
      : now - at > STALE && !items.some((i) => near(i.deadline, now)) ? '묵은 물음' : items.some((i) => i.kind !== '손') ? '답할 것' : '손이 필요한 것';
    // 이번 보고에서 다시 물은 것은 위에 물음으로 있다. 정해졌다고도 적으면 어느 쪽인지 알 수 없다
    const [closed, past] = [kept!.closed, kept!.past].map((ls) => ls.filter((l) => !asked.some((i) => sameAsk(l, i))).map((i) => i.ask));
    return { ...base, key, put: gone, sent, lane, items, closed, past, at, report: src?.text ?? base.report, after: src ? reports.length - 1 - n : 0, ...more, ...side, unread: side.unread + (more.unread ?? 0) };
  };
  // 새 보고 없이 멈췄어도, 떠 있던 물음과 미뤄 두신 물음은 답을 기다린다. 경고만 있어도 치우실 수 있어야 한다
  const still = `rest:${d.ask?.id ?? d.human?.at}`;
  if (calm && !d.reports.length && (!kept || kept.left.length || lost.length || kept.raw.length || put.get(still))) return kept ? finish([], [], still, { by: 'none' }) : { ...base, lane: '읽는 중', by: 'pending', unsure: true };
  // 막 멈춘 세션은 기록이 덜 적혔을 수 있어 몇 초 지켜본다. 그동안은 할 일이 없는 것이 아니라 아직 모르는 것이다
  if (!d.reports.length && idle && !calm && !passing && d.human && (halted || s.since >= d.human.at)) return { ...base, lane: '읽는 중', by: 'pending', unsure: true };
  if (halted && !d.reports.length) return { ...base, lane: '끝남', by: 'none' };
  if (stuck && !d.reports.length) return { ...base, lane: '손이 필요한 것', by: 'none', at: stopped };
  // 묻고 끝난 뒤 알림에 깨어나 다시 일하는 세션도 물음은 그대로 남아 있다. 끝맺은 보고가 없을 때만 「도는 중」으로 끝낸다
  if (!d.reports.length && (passing || (!calm && (!idle || d.human)))) return { ...base, lane: '도는 중', by: 'none' };
  if (!d.reports.length && !d.now) return { ...base, lane: '끝남', by: 'none' };
  const input = judgeInput(d), got = judged(s.sid, 'v4', input.text);
  if (!kept || !got.v) {
    // 판정이 실패하면 원문을 직접 보시도록 「답할 것」에 둔다. 마지막 보고뿐 아니라 이 차례에 읽지 못한 앞 보고도 보여 드린다
    const had = soFar(s.sid, d, known()[s.sid]?.at(-1), kept), reads = d.reports.length ? d.reports : input.reports, last = (r: Report) => r.text === reads.at(-1)!.text;
    const late = unseen(reads).filter((r) => r.at > had.at), own = late.filter((r) => !last(r)), raw = [...(kept?.raw ?? []), ...own];
    // 이미 보여 드린 물음은 새 보고를 읽지 못해도 카드에 그대로 있다
    const every = [...base.items, ...had.items.filter((i) => !told(i) && !base.items.some((b) => b.id === i.id))], fresh = every.filter((i) => !off(i));
    const shut = got.failed && !fresh.length && !raw.length && !late.some(last) ? put.get(got.key) : null, items = !got.failed ? base.items.filter((i) => !off(i)) : !shut ? fresh : cut(shut) ? [] : every, side = beside(items, got.failed ? raw : []);
    // 바로 아래 원문에 있는 문장보다 앞 보고에 있는 문장을 먼저 짚는다
    const maybe = shut ? '' : brief((got.failed ? '' : fresh[0]?.ask) || hinted(own, had.items) || kept?.maybe || hinted(late.filter(last), had.items));
    return {
      ...base, key: got.key, put: shut?.why ?? null, maybe, unsure: base.unsure || !kept || (got.yet && late.length > 0), items, ...side, seen: got.failed ? [...side.seen, ...reads.filter(last).map((r) => r.at)] : [],
      closed: kept && got.failed ? kept.closed.map((i) => i.ask) : [], past: kept && got.failed ? kept.past.map((i) => i.ask) : [], at: shut && stuck ? stopped : base.at, lane: shut ? rest(shut) : got.failed || items.length ? '답할 것' : '읽는 중', by: got.failed ? 'failed' : 'pending',
    };
  }
  const hit = got.v;
  return finish(asking(hit, input, d), input.reports, got.key, {
    by: 'model', title: mask(hit.title) || name, unread: input.unread, done: hit.done, running: hit.running,
    plans: hit.plans.filter((p) => input.reports.some((r) => inSource(p, r.text))),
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

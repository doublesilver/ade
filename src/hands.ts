// 칸마다 마지막으로 보낸 손이 은석님인지 다른 세션인지를 적는다. 다른 세션이 셸에 친 명령(claude "승인합니다")에 실려 들어간 말은
// 대화 기록에 은석님이 치신 것과 똑같이 적힌다. 명령의 글을 읽어서는 다 가리지 못한다. 변수, 스크립트, 두 번에 나눠 치기처럼 같은 일을 적는 꼴이 끝이 없다.
// 그래서 다른 세션이 그대로 친 때부터 은석님이 그 칸에서 무언가 보내실 때까지, 거기 있던 대화에 들어온 말은 은석님 말씀으로 치지 않는다.
// Claude 가 뜨는 동안(폴더를 믿는지 묻는 창, 느린 훅) Enter 를 누르시면 명령에 실린 말이 그 뒤에 적히므로, 그렇게 뜬 Claude 의 첫 말은 따로 따진다.
import { keep, readState } from './state.ts';

/** 다른 세션의 손에 있던 동안. to 가 0 이면 아직 그렇다 */
type Span = { from: number; to: number };
/** 대화가 그 칸에서 돌기 시작한 때. first: 다른 세션의 명령으로 떴을 때 거기 실려 온 말이 적힌 때. -1 은 아직 말이 하나도 없고, 0 은 첫 말이 실려 온 것이 아니었다 */
type Stay = { term: string; from: number; first?: number };
type Saved = { terms: Record<string, Span[]>; stays: Record<string, Stay[]> };

/** 그 뒤로는 그 대화를 다시 읽을 일이 거의 없다 */
const KEEP = 180 * 86400_000;
let all: Saved | null = null;
/** 다른 세션의 명령으로 뜬 Claude 의 실행 인자. 들어온 말이 여기 있으면 명령에 실려 온 것이다. 디스크에는 적지 않는다 */
const args = new Map<string, string>();
const spot = (s: Stay) => `${s.term}:${s.from}`;
/** 실행 인자는 빈칸으로 이어지고, 줄바꿈과 탭과 안 보이는 글자는 \012 나 ^M 처럼 적힌다 */
const flat = (s: string) => ` ${s.replace(/\\\d{3}|\^[@-_?]/g, ' ').replace(/\s+/g, ' ').trim()} `;
const core = (s: string) => flat(s).replace(/[^\p{L}\p{N}]/gu, '');
/** 이 말이 실행 인자에 있는가. 짧은 말은 대화 번호의 한 토막과도 맞으므로 통째로 있을 때만 친다 */
const carried = (line: string, text: string) => flat(line).includes(flat(text)) || (core(text).length > 8 && core(line).includes(core(text)));
/** 다른 세션이 마지막으로 친 때 */
const typed = new Map<string, number>();
const during = (s: Saved, term: string, at: number) => !!s.terms[term]?.some((x) => x.from <= at && (!x.to || at < x.to));
const load = (): Saved => (all ??= { terms: {}, stays: {}, ...readState<Partial<Saved>>('hands.json', {}) });
function save(s: Saved): void {
  const old = Date.now() - KEEP, fresh = <T extends { from: number }>(m: Record<string, T[]>) => Object.fromEntries(Object.entries(m).filter(([, v]) => v.at(-1)!.from > old));
  all = { terms: fresh(s.terms), stays: fresh(s.stays) };
  keep('hands.json', all);
}

/** 다른 세션이 이 셸에 그대로 친다. 치기 전에 부른다 */
export function lend(term: string, now = Date.now()): void {
  typed.set(term, now);
  const s = load(), spans = s.terms[term] ?? [];
  if (spans.at(-1)?.to === 0) return;
  s.terms[term] = [...spans, { from: now, to: 0 }];
  save(s);
}
/** 지금 다른 세션이 빌려 쓰는 칸인가 */
export const lent = (term: string): boolean => load().terms[term]?.at(-1)?.to === 0;
/** 다른 세션이 막 쳐서 셸이 아직 읽지 못했을 수 있는가. 그때 누르신 Enter 는 그 명령 뒤에 들어간다 */
export const rushed = (term: string): boolean => Date.now() - (typed.get(term) ?? 0) < 1500;
/** 은석님이 이 칸에서 보내신다. 글이 들어가기 전에 부른다 */
export function take(term: string, now = Date.now()): void {
  const s = load(), last = s.terms[term]?.at(-1);
  if (!last || last.to) return;
  last.to = now;
  save(s);
}
/** 이 대화가 이 칸에서 돈다. from 은 그 Claude 가 뜬 때, was 는 이 칸에서 바로 앞에 돌던 대화다. 계정을 바꾸면 앞 대화의 줄이 새 번호의 기록에 옮겨 적힌다 */
export function home(term: string, sid: string, from: number, was = ''): void {
  const s = load(), stays = s.stays[sid] ?? s.stays[was] ?? [], last = stays.at(-1), here = last?.term === term && last.from === from;
  if ((!s.terms[term] && !stays.length) || (here && s.stays[sid])) return;
  s.stays[sid] = here ? stays : [...stays, { term, from, ...(during(s, term, from) ? { first: -1 } : {}) }];
  save(s);
}
/** 다른 세션의 명령으로 떠서 아직 첫 말이 없는 대화인가. 그러면 부르는 쪽이 실행 인자를 읽어 carry 로 알린다 */
export function fresh(sid: string): boolean { const stay = load().stays[sid]?.at(-1); return stay?.first === -1 && !args.has(spot(stay)); }
export function carry(sid: string, line: string): void { const stay = load().stays[sid]?.at(-1); if (stay && line.trim()) args.set(spot(stay), line); }
/** 이 대화에 들어온 말을 앞에서부터 읽다가 만난 것. 명령에 실려 온 것인지 여기서 정해진다. 인자를 모르면 첫 말을 실려 온 것으로 본다 */
export function heard(sid: string, at: number, text: string): void {
  const s = load(), stay = s.stays[sid]?.findLast((x) => x.from <= at);
  if (stay?.first !== -1 && stay?.first !== 0) return;
  // 뜨는 동안 먼저 말씀하셨으면 실려 온 말은 그 뒤에 적힌다. 만날 때까지 본다
  const line = args.get(spot(stay)), first = line === undefined ? (stay.first ? at : 0) : carried(line, text) ? at : 0;
  if (first === stay.first) return;
  if (first) args.delete(spot(stay));
  // 계정을 바꾸면 같은 자리가 새 번호에도 옮겨 적혀 있다
  for (const stays of Object.values(s.stays)) for (const x of stays) if (x.term === stay.term && x.from === stay.from) x.first = first;
  save(s);
}
/** 그때 이 대화에 들어온 말은 은석님이 보내신 것이 아닌가 */
export function strange(sid: string, at: number): boolean {
  const s = load(), stay = s.stays[sid]?.findLast((x) => x.from <= at);
  return !!stay && (stay.first === -1 || stay.first === at || during(s, stay.term, at));
}

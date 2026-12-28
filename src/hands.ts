// 칸마다 마지막으로 보낸 손이 은석님인지 다른 세션인지를 적는다. 다른 세션이 셸에 친 명령(claude "승인합니다")에 실려 들어간 말은
// 대화 기록에 은석님이 치신 것과 똑같이 적힌다. 명령의 글을 읽어서는 다 가리지 못한다. 변수, 스크립트, 두 번에 나눠 치기처럼 같은 일을 적는 꼴이 끝이 없다.
// 그래서 다른 세션이 그대로 친 때부터 은석님이 그 칸에서 무언가 보내실 때까지, 거기 있던 대화에 들어온 말은 은석님 말씀으로 치지 않는다.
import { keep, readState } from './state.ts';

/** 다른 세션의 손에 있던 동안. to 가 0 이면 아직 그렇다 */
type Span = { from: number; to: number };
/** 대화가 그 칸에서 돌기 시작한 때 */
type Stay = { term: string; from: number };
type Saved = { terms: Record<string, Span[]>; stays: Record<string, Stay[]> };

/** 그 뒤로는 그 대화를 다시 읽을 일이 거의 없다 */
const KEEP = 180 * 86400_000;
let all: Saved | null = null;
const load = (): Saved => (all ??= { terms: {}, stays: {}, ...readState<Partial<Saved>>('hands.json', {}) });
function save(s: Saved): void {
  const old = Date.now() - KEEP, fresh = <T extends { from: number }>(m: Record<string, T[]>) => Object.fromEntries(Object.entries(m).filter(([, v]) => v.at(-1)!.from > old));
  all = { terms: fresh(s.terms), stays: fresh(s.stays) };
  keep('hands.json', all);
}

/** 다른 세션이 이 셸에 그대로 친다. 치기 전에 부른다 */
export function lend(term: string, now = Date.now()): void {
  const s = load(), spans = s.terms[term] ?? [];
  if (spans.at(-1)?.to === 0) return;
  s.terms[term] = [...spans, { from: now, to: 0 }];
  save(s);
}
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
  s.stays[sid] = here ? stays : [...stays, { term, from }];
  save(s);
}
/** 그때 이 대화에 들어온 말은 은석님이 보내신 것이 아닌가 */
export function strange(sid: string, at: number): boolean {
  const s = load(), stay = s.stays[sid]?.findLast((x) => x.from <= at);
  return !!stay && !!s.terms[stay.term]?.some((x) => x.from <= at && (!x.to || at < x.to));
}

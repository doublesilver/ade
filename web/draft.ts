// 답 칸의 글. 칸에 보이는 글 하나만 진실이다. 단추는 그 글을 고쳐 쓸 뿐이고, 어느 단추가 눌렸는지도 글에서 거꾸로 읽는다.
// 글과 따로 「고르신 것」을 들고 있으면, 고치신 조건이 빠진 허락이 되살아나거나 지우신 답이 다시 나간다.
import type { Item } from '../src/check.ts';
import { asksBack, HOLD } from '../src/words.ts';
import { kst } from './dom.ts';

export type Ask = Pick<Item, 'id' | 'ask' | 'said' | 'verified' | 'kind' | 'at' | 'no'>;
/** 묻고 이만큼 지난 승인은 그사이 상황이 달라졌을 수 있다 */
const OLD = 3600_000, NO = ['보류', '하지 않음', '지금은 못 함'];
export const plain = (s: string) => s.replace(/\*\*|`/g, '');

/** 뜻이 분명하지 않은 물음에는 허락 단추를 주지 않는다. 한 번 눌러 엉뚱한 것을 허락하는 일을 막는다 */
export const choices = (i: Item): string[] => [...new Set(i.kind === '손' ? ['했음', '지금은 못 함'] : i.vague ? ['보류']
  : [...(i.recommend ? ['추천대로'] : []), ...i.options, ...(i.options.length || i.dropped || i.recommend ? [] : ['진행', '하지 않음']), '보류'])];
/** 단추 하나가 답 칸에 쓰는 말 */
export const say = (i: Item, v: string) => (v === '추천대로' ? `추천대로 (${plain(i.recommend).replace(/\s+/g, ' ')})` : v === '보류' ? '보류. 진행하지 말고 기다려 주세요.' : v);

/** 세션이 물은 문장 그대로. 풀어 쓴 말로 답하면 무엇에 대한 답인지 어긋난다. 답 줄을 다시 읽을 수 있게 한 줄로 편다 */
const asked = (i: Ask) => plain(i.verified ? i.said : i.ask).replace(/\s+/g, ' ').trim();
const head = (i: Ask) => `「${asked(i)}」 →`;
const STALE = /^이 물음은 .+에 하신 것입니다\. 실행하기 전에 그사이 바뀐 것이 없는지 확인하고, 달라졌으면 멈추고 알려 주세요\.$/;
const trim = (ls: string[]) => ls.join('\n').replace(/^\n+|\s+$/g, '').split('\n').filter((l, i, all) => l || (i > 0 && all[i - 1]));

/** said: 물음마다 하신 답(아래로 이어 쓰신 줄까지) · more: 어느 물음의 답도 아닌 줄 · held: 아직 답하지 않았다고 적힌 물음 */
export function read(items: Ask[], text: string): { said: Map<string, string>; more: string[]; held: string[] } {
  const said = new Map<string, string>(), more: string[] = [], held: string[] = [];
  /** 앞의 번호가 맞는 것을 먼저 본다. 같은 문장을 두 번 물었을 수 있다 */
  const which = (l: string, mark: (i: Ask) => string) => { const n = /^(\d+)\. /.exec(l)?.[1], s = l.replace(/^\d+\. /, ''), hits = items.filter((i) => s.startsWith(mark(i))); return hits.find((i) => n && i.no === n) ?? hits[0]; };
  let at: Ask | undefined, hold = false;
  for (const l of text.split('\n')) {
    if (l === HOLD) { hold = true; at = undefined; continue; }
    if (hold && /^(?:\d+\. )?「.*」$/.test(l)) { const i = which(l, (x) => `「${asked(x)}」`); if (i) held.push(i.id); continue; }
    if (STALE.test(l)) { at = undefined; continue; }
    const i = which(l, head);
    if (i && !said.has(i.id)) { at = i; said.set(i.id, l.slice(l.indexOf(head(i)) + head(i).length).trim()); continue; }
    if (at && l.trim()) { said.set(at.id, `${said.get(at.id)}\n${l}`); continue; }
    at = undefined;
    more.push(l);
  }
  return { said, more: trim(more), held };
}

export function write(items: Ask[], said: Map<string, string>, more: string[], now = Date.now()): string {
  const of = (i: Ask) => said.get(i.id)?.trim() ?? '', done = items.filter(of), free = trim(more);
  if (!done.length) return free.join('\n');
  // 세션이 붙인 번호만 쓴다. 따로 매기면 같은 번호가 서로 다른 물음을 가리킨다
  const no = (i: Ask) => (items.length > 1 && i.no ? `${i.no}. ` : '');
  const old = done.filter((i) => i.kind === '승인' && !NO.some((n) => of(i).startsWith(n)) && i.at && now - i.at > OLD);
  // 고르지 않은 것을 조용히 빼면 「전부 승인」으로 읽힐 수 있다. 원문에 없는 물음은 적지 않는다. 세션이 한 적 없는 말을 은석님 이름으로 보내게 된다
  const rest = items.filter((i) => i.verified && (!of(i) || asksBack(of(i))));
  return [
    ...done.map((i) => `${no(i)}${head(i)} ${of(i)}`),
    ...(free.length ? ['', ...free] : []),
    ...(old.length ? ['', `이 물음은 ${kst(Math.min(...old.map((i) => i.at)))}에 하신 것입니다. 실행하기 전에 그사이 바뀐 것이 없는지 확인하고, 달라졌으면 멈추고 알려 주세요.`] : []),
    ...(rest.length ? ['', HOLD, ...rest.map((i) => `${no(i)}「${asked(i)}」`)] : []),
  ].join('\n');
}

/** 한 물음의 답만 바꾼다. 빈 답이면 고르지 않은 것으로 돌린다. 이어 쓰신 줄은 지우지 않는다 */
export function answer(items: Ask[], text: string, id: string, v: string): string {
  const { said, more } = read(items, text), below = (said.get(id) ?? '').split('\n').slice(1);
  if (v.trim()) said.set(id, [v, ...below].join('\n')); else { said.delete(id); more.unshift(...below); }
  return write(items, said, more);
}
/** 이 글이 답하는 물음들. 답 줄이 하나도 없으면 카드의 물음 모두에 하신 말로 보되, 되물으신 것과 아직 답하지 않았다고 적힌 것은 뺀다 */
export function answers(items: Ask[], text: string): string[] {
  const { said, more, held } = read(items, text), by = items.filter((i) => said.get(i.id)?.trim());
  return (by.length ? by.filter((i) => !asksBack(said.get(i.id)!)) : asksBack(more.join('\n')) ? [] : items.filter((i) => !held.includes(i.id))).map((i) => i.id);
}
/** 물음에는 답하지 않고 되묻기만 하신 글 뒤에 붙일 말. 없으면 세션이 답하신 것으로 읽고 진행할 수 있고, 이 앱도 그 물음을 잃는다 */
export function unanswered(items: Ask[], text: string): string {
  const { said, more, held } = read(items, text), rest = items.filter((i) => i.verified);
  return !said.size && !held.length && rest.length && asksBack(more.join('\n')) ? ['', '', HOLD, ...rest.map((i) => `${items.length > 1 && i.no ? `${i.no}. ` : ''}「${asked(i)}」`)].join('\n') : '';
}
/** 물음이 바뀐 카드로 글을 옮긴다. 사라진 물음에 하신 답은 빼서 lost 로 돌려준다. 새 물음의 허락으로 읽히면 안 된다 */
export function carry(was: Ask[], now: Ask[], text: string): { text: string; lost: string[] } {
  const { said, more } = read(was, text), gone = was.filter((i) => said.has(i.id) && !now.some((x) => x.id === i.id));
  const lost = gone.filter((i) => said.get(i.id)).map((i) => `${head(i)} ${said.get(i.id)}`);
  for (const i of gone) said.delete(i.id);
  return { text: write(now, said, more), lost };
}

/** 보내는 중에 화면이 다시 읽혀도 같은 번호로 이어 물을 수 있게 적어 둔 것 */
export type Going = { n: string; term: string; sid: string; ids: string[] };
export type Draft = { text: string; items: Ask[]; t: number; going?: Going };
const KEY = 'draft:', MONTH = 30 * 86400_000;
/** 쓰다 두신 글. 앱을 껐다 켜거나 계정이 바뀌어도 남도록 터미널 번호로 적어 둔다 */
export const drafts = {
  get(key: string): Draft | null { try { return JSON.parse(localStorage.getItem(KEY + key) ?? 'null') as Draft | null; } catch { return null; } },
  set(key: string, d: Omit<Draft, 't'>): void {
    if (!d.text && !d.going) return drafts.drop(key);
    localStorage.setItem(KEY + key, JSON.stringify({ ...d, items: d.items.map(({ id, ask, said, verified, kind, at, no }) => ({ id, ask, said, verified, kind, at, no })), t: Date.now() }));
  },
  drop(key: string): void { localStorage.removeItem(KEY + key); },
  all(): [string, Draft][] {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(KEY)).map((k) => k.slice(KEY.length));
    return keys.flatMap((k): [string, Draft][] => { const d = drafts.get(k); if (d && Date.now() - d.t < MONTH) return [[k, d]]; drafts.drop(k); return []; });
  },
};

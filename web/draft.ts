// 답 칸의 글. 칸에 보이는 글 하나만 진실이다. 단추는 그 글을 고쳐 쓸 뿐이고, 어느 단추가 눌렸는지도 글에서 거꾸로 읽는다.
// 글과 따로 「고르신 것」을 들고 있으면, 고치신 조건이 빠진 허락이 되살아나거나 지우신 답이 다시 나간다.
import type { Choice } from '../src/pick.ts';
import { aged, asked, COMMANDS, head, HOLD, read, trim, type Ask } from '../src/words.ts';
import { kst } from './dom.ts';

/** 묻고 이만큼 지난 승인은 그사이 상황이 달라졌을 수 있다 */
const OLD = 3600_000, NO = ['보류', '하지 않음', '지금은 못 함'];

export function write(items: Ask[], said: Map<string, string>, more: string[], now = Date.now()): string {
  const of = (i: Ask) => said.get(i.id)?.trim() ?? '', done = items.filter(of), free = trim(more);
  if (!done.length) return free.join('\n');
  // 세션이 붙인 번호만 쓴다. 따로 매기면 같은 번호가 서로 다른 물음을 가리킨다
  const no = (i: Ask) => (items.length > 1 && i.no ? `${i.no}. ` : '');
  const old = done.filter((i) => i.kind === '승인' && !NO.some((n) => of(i).startsWith(n)) && i.at && now - i.at > OLD);
  // 고르지 않은 것을 조용히 빼면 「전부 승인」으로 읽힐 수 있다. 원문에 없는 물음은 적지 않는다. 세션이 한 적 없는 말을 은석님 이름으로 보내게 된다
  const rest = items.filter((i) => i.verified && !of(i));
  return [
    ...done.map((i) => `${no(i)}${head(i)} ${of(i)}`),
    ...(free.length ? ['', ...free] : []),
    ...(old.length ? ['', aged(kst(Math.min(...old.map((i) => i.at))))] : []),
    ...(rest.length ? ['', HOLD, ...rest.map((i) => `${no(i)}「${asked(i)}」`)] : []),
  ].join('\n');
}

/** 한 물음의 답만 바꾼다. 빈 답이면 고르지 않은 것으로 돌린다. 이어 쓰신 줄은 지우지 않는다 */
export function answer(items: Ask[], text: string, id: string, v: string): string {
  const { said, more } = read(items, text), below = (said.get(id) ?? '').split('\n').slice(1);
  if (v.trim()) said.set(id, [v, ...below].join('\n')); else { said.delete(id); more.unshift(...below); }
  return write(items, said, more);
}
const LOCAL = new RegExp(`^/(?:${COMMANDS}|clear|exit|quit)(?:\\s|$)`);
/** 이 글이 닿는 물음들. 답 줄이 하나도 없으면 카드의 물음 모두에 하신 말로 보되, 아직 답하지 않았다고 적힌 것은 뺀다. 정하신 말인지 되물으신 말인지는 다음 보고가 왔을 때 서버가 가린다 */
export function answers(items: Ask[], text: string): string[] {
  // 「/compact」 같은 명령은 세션이 읽지 않는다. 답으로 치면 물음이 「보냈습니다」에 가려진 채로 남는다
  if (LOCAL.test(text)) return [];
  const { said, held } = read(items, text), by = items.filter((i) => said.get(i.id)?.trim());
  return (by.length ? by : items.filter((i) => !held.includes(i.id))).map((i) => i.id);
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
    localStorage.setItem(KEY + key, JSON.stringify({ ...d, items: d.items.map(({ id, ask, said, verified, loose, hint, kind, at, no }) => ({ id, ask, said, verified, loose, hint, kind, at, no })), t: Date.now() }));
  },
  drop(key: string): void { localStorage.removeItem(KEY + key); },
  all(): [string, Draft][] {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(KEY)).map((k) => k.slice(KEY.length));
    return keys.flatMap((k): [string, Draft][] => { const d = drafts.get(k); if (d && Date.now() - d.t < MONTH) return [[k, d]]; drafts.drop(k); return []; });
  },
};

const PICK = 'pick:';
/** 선택지 창에서 고르다 두신 것. 창이 뜰 때마다 번호가 달라, 앞 창에서 고르신 것이 다음 창의 답이 되지 않는다 */
export const picks = {
  get(ask: string): Choice[] | null { try { return JSON.parse(localStorage.getItem(PICK + ask) ?? 'null')?.c ?? null; } catch { return null; } },
  set(ask: string, c: Choice[]): void {
    localStorage.setItem(PICK + ask, JSON.stringify({ c, t: Date.now() }));
    for (const k of Object.keys(localStorage)) if (k.startsWith(PICK) && !(Date.now() - JSON.parse(localStorage.getItem(k)!).t < MONTH)) localStorage.removeItem(k);
  },
  drop(ask: string): void { localStorage.removeItem(PICK + ask); },
};

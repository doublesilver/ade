// 은석님이 열어 두신 것의 배치와 이름. 맥을 껐다 켜도 이 파일만 있으면 같은 자리에 되살린다.
import { randomUUID } from 'node:crypto';
import { keep, readState } from './state.ts';

/** 터미널 하나이거나, 둘로 나눈 칸. at 은 앞 칸이 차지하는 몫(0~1) */
export type Layout = { term: string } | { dir: 'row' | 'col'; at: number; kids: [Layout, Layout] };
export type Tab = { id: string; layout: Layout };
export type Meta = {
  folder: string;
  /** 은석님이 직접 붙이신 이름. 어떤 자동 제목도 이것을 덮지 않는다 */
  name: string;
  /** 자동으로 지은 이름. 세션이 꺼진 뒤에도 무엇이었는지 알 수 있게 남긴다 */
  title: string;
  /** 은석님이 아니라 자동 처리가 띄운 것이면 그 이름 */
  auto?: string;
  /** 봇의 칸이면 그 봇의 이름. 닫아도 봇이 대화를 기억하므로 「닫은 세션」에 두지 않는다 */
  bot?: string;
  /** 마지막으로 이 터미널에서 돌던 대화 번호. 되살릴 때 쓴다 */
  sid: string;
  born: number;
  /** 마지막으로 이 터미널을 보신 때 */
  seen: number;
  /** 은석님이 마지막으로 치시거나 답하신 때와, 그때 치신 글을 보내지 않으셨는가. 세션이 이 칸을 닫아도 되는지 가릴 때 본다 */
  typed?: number;
  half?: boolean;
  /** 은석님이 「닫은 세션」에서 되살리신 칸 */
  mine?: boolean;
  /** 셸의 환경변수에 표(ADE_SEAL)가 있다. 예전에 연 터미널에는 없다 */
  sealed?: boolean;
  /** 일하던 Claude 가 꺼진 때. 다시 뜨거나 은석님이 그 셸을 만지시면 지운다 */
  cut?: number;
  /** 오르카에서 옮겨 온 것이면 거기서의 칸 번호 */
  orca?: string;
};
/** term 이 「other_」로 시작하면 다른 앱(오르카)에서 닫으신 세션이다 */
export type Closed = Meta & { term: string; at: number };
type Saved = { tabs: Tab[]; terms: Record<string, Meta>; closed: Closed[] };

export const termsIn = (l: Layout): string[] => ('term' in l ? [l.term] : l.kids.flatMap(termsIn));
const swap = (l: Layout, term: string, f: (l: Layout) => Layout): Layout => ('term' in l ? (l.term === term ? f(l) : l) : { ...l, kids: [swap(l.kids[0], term, f), swap(l.kids[1], term, f)] });
const without = (l: Layout, term: string): Layout | null => {
  if ('term' in l) return l.term === term ? null : l;
  const [a, b] = l.kids.map((k) => without(k, term));
  return a && b ? { ...l, kids: [a, b] } : a ?? b;
};

const KEEP = 30 * 86400_000;

export class Tabs {
  #s: Saved = { tabs: [], terms: {}, closed: [], ...readState<Partial<Saved>>('tabs.json', {}) };
  get tabs(): readonly Tab[] { return this.#s.tabs; }
  get closed(): readonly Closed[] { return this.#s.closed; }
  get terms(): Readonly<Record<string, Meta>> { return this.#s.terms; }
  #save(): void {
    this.#s.closed = this.#s.closed.filter((c) => c.at > Date.now() - KEEP);
    keep('tabs.json', this.#s);
  }

  tabOf(term: string): Tab | undefined { return this.#s.tabs.find((t) => termsIn(t.layout).includes(term)); }
  /** near 를 주면 그 칸을 나눠 옆이나 아래에 놓고, 아니면 새 탭으로 연다 */
  add(term: string, meta: Pick<Meta, 'folder'> & Partial<Meta>, near = '', dir: 'row' | 'col' = 'row'): void {
    const now = Date.now(), tab = near ? this.tabOf(near) : undefined;
    this.#s.terms[term] = { name: '', title: '', sid: '', born: now, seen: now, ...meta };
    if (tab) tab.layout = swap(tab.layout, near, (l) => ({ dir, at: 0.5, kids: [l, { term }] }));
    else this.#s.tabs.push({ id: randomUUID(), layout: { term } });
    this.#save();
  }
  set(term: string, patch: Partial<Meta>): void {
    const m = this.#s.terms[term];
    if (!m || Object.entries(patch).every(([k, v]) => m[k as keyof Meta] === v)) return;
    Object.assign(m, patch);
    this.#save();
  }
  /** 따로 떨어진 탭들을 이 모양의 한 탭으로 모은다. 그사이 다른 칸과 나눠 두신 탭이 있으면 건드리지 않는다 */
  gather(layout: Layout): void {
    const terms = termsIn(layout), olds = this.#s.tabs.filter((t) => termsIn(t.layout).some((x) => terms.includes(x)));
    if (olds.length < 2 || olds.some((t) => termsIn(t.layout).some((x) => !terms.includes(x)))) return;
    olds[0].layout = layout;
    this.#s.tabs = this.#s.tabs.filter((t) => t === olds[0] || !olds.includes(t));
    this.#save();
  }
  /** 칸 사이 경계를 옮긴다. path 는 나눈 자리를 위에서부터 짚은 것 */
  resize(tab: string, path: number[], at: number): void {
    let l = this.#s.tabs.find((t) => t.id === tab)?.layout;
    for (const i of path) l = l && 'kids' in l ? l.kids[i] : undefined;
    if (!l || !('kids' in l) || !(at > 0.05 && at < 0.95)) return;
    l.at = at;
    this.#save();
  }
  /** 탭 순서를 바꾼다. 빠진 것이 있으면 뒤에 그대로 둔다 */
  order(ids: string[]): void {
    const at = (t: Tab) => (ids.indexOf(t.id) + 1 || ids.length + 1);
    this.#s.tabs.sort((a, b) => at(a) - at(b));
    this.#save();
  }
  close(term: string): void {
    const tab = this.tabOf(term), meta = this.#s.terms[term], now = Date.now();
    if (tab) {
      const rest = without(tab.layout, term);
      if (rest) tab.layout = rest; else this.#s.tabs = this.#s.tabs.filter((t) => t !== tab);
    }
    // 빈 셸은 되살릴 것이 없다
    delete this.#s.terms[term];
    if (meta?.sid && !meta.bot) this.remember({ ...meta, term, at: now }); else this.#save();
  }
  /** 닫은 것으로 적어 둔다 */
  remember(c: Closed): void {
    this.#s.closed = [c, ...this.#s.closed.filter((x) => x.term !== c.term)].sort((a, b) => b.at - a.at);
    this.#save();
  }
  /** 닫은 것 하나를 꺼낸다. 고르지 않으면 가장 나중에 닫은 것 */
  take(term = ''): Closed | undefined {
    const c = term ? this.#s.closed.find((x) => x.term === term) : this.#s.closed[0];
    if (c) { this.#s.closed = this.#s.closed.filter((x) => x !== c); this.#save(); }
    return c;
  }
}

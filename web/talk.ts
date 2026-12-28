// 대화 보기: 은석님 말씀과 세션의 글을 차례로 그린다. 도구를 부른 것은 한 줄로 접는다.
import type { Said, Talk } from '../src/talk.ts';
import { el, kst, markdown } from './dom.ts';
import { request } from './key.ts';

type Got = Talk & { sid: string; waiting?: Waiting[]; error?: string };
type Waiting = { at: number; text: string };
export class TalkView {
  readonly el: HTMLElement;
  /** 구르는 상자 */
  #box: HTMLElement;
  term = '';
  #sid = '';
  #from = 0;
  #to = 0;
  /** 화면의 한 덩이씩. 도구는 잇달아 부른 것끼리 한 덩이다 */
  #parts: { items: Said[]; el: HTMLElement }[] = [];
  /** 묻고 있는 일. 다른 세션으로 옮기시면 버린다 */
  #busy: object | null = null;
  #list = el('div');
  /** 줄 서 있는 말씀. Claude 가 읽을 때까지 기록에 없다 */
  #wait = el('div');
  #more = el('button', { type: 'button', class: 'earlier', hidden: true, onclick: () => void this.#back() }, '앞 대화 더 보기');
  #state = el('p', { class: 'empty', role: 'status' });
  constructor(at: HTMLElement, box: HTMLElement) { [this.el, this.#box] = [at, box]; at.append(this.#more, this.#state, this.#list, this.#wait); }

  /** 대화가 보이고 있는가. 그러면 카드에 보고 원문을 또 싣지 않는다 */
  get read(): boolean { return this.#parts.length > 0; }
  /** 맨 아래를 보고 계신가. 그러면 새로 붙는 것을 따라 내려간다 */
  get low(): boolean { const b = this.#box; return b.scrollHeight - b.scrollTop - b.clientHeight < 60; }
  bottom(): void { this.#box.scrollTop = this.#box.scrollHeight; }
  /** 마지막으로 하신 말씀 뒤의 첫 글. 여시면 여기부터 보인다 */
  get start(): HTMLElement | null {
    const at = this.#parts.findLastIndex((p) => p.items[0].who === 'me');
    return this.#parts.slice(at + 1).findLast((p) => p.items[0].who === 'claude')?.el ?? this.#parts.at(-1)?.el ?? null;
  }
  open(term: string): void {
    if (term === this.term) return;
    [this.term, this.#sid, this.#from, this.#to, this.#parts, this.#busy] = [term, '', 0, 0, [], null];
    this.#list.replaceChildren();
    this.#wait.replaceChildren();
    delete this.#wait.dataset.key;
    this.#more.hidden = true;
    this.#state.hidden = !term;
    this.#state.textContent = '대화를 읽는 중입니다…';
  }
  /** undefined: 묻는 사이에 다른 세션으로 옮기셨다 */
  async #get(q: string): Promise<Got | null | undefined> {
    const mine = this.#busy = {}, r = await request(`/api/talk?term=${this.term}&sid=${this.#sid}${q}`, { signal: AbortSignal.timeout(20_000) }).then((x) => x.json() as Promise<Got>).catch(() => null);
    if (this.#busy !== mine) return undefined;
    this.#busy = null;
    return r;
  }
  /** 새로 붙은 말을 받는다. 처음 그렸으면 true */
  async pull(): Promise<boolean> {
    if (!this.term || this.#busy) return false;
    const r = await this.#get(this.#sid ? `&after=${this.#to}` : '');
    if (r === undefined) return false;
    if (!r || r.error) { if (!this.read) this.#state.textContent = r?.error ?? '맥과 이어지지 않아 대화를 읽지 못했습니다. 이어지면 다시 읽습니다.'; return false; }
    // 대화가 바뀌었거나 너무 밀려 끝에서부터 새로 읽어 온 것이면 처음부터 그린다
    const first = r.sid !== this.#sid || r.from !== this.#to;
    if (first) { this.#list.replaceChildren(); [this.#parts, this.#from] = [[], r.from]; }
    [this.#sid, this.#to] = [r.sid, r.to];
    // 위를 읽고 계시면 보시던 줄을 지킨다
    const low = !first && this.low;
    this.#add(r.items);
    const more = this.#hold(r.waiting ?? []);
    if (low && (r.items.length || more)) this.bottom();
    this.#more.hidden = this.#from <= 0;
    this.#state.hidden = this.read;
    this.#state.textContent = r.sid ? '아직 나눈 대화가 없습니다.' : '';
    return first && this.read;
  }
  async #back(): Promise<void> {
    if (this.#busy) return;
    this.#more.disabled = true;
    const r = await this.#get(`&before=${this.#from}`);
    this.#more.disabled = false;
    if (!r || r.error || r.sid !== this.#sid || r.to !== this.#from) return;
    const b = this.#box, up = b.scrollHeight - b.scrollTop, all = [...r.items, ...this.#parts.flatMap((p) => p.items)];
    [this.#parts, this.#from] = [[], r.from === r.to ? 0 : r.from];
    this.#list.replaceChildren();
    this.#add(all);
    this.#more.hidden = this.#from <= 0;
    b.scrollTop = b.scrollHeight - up;
  }
  /** 막 읽혀 대화에 올라온 말은 뺀다. 새로 그렸으면 true */
  #hold(all: Waiting[]): boolean {
    const flat = (s: string) => s.replace(/\s+/g, ''), said = this.#parts.flatMap((p) => p.items).filter((s) => s.who === 'me');
    // 같은 말을 두 번 보내셨으면 하나씩 짝짓는다
    const left = all.filter((w) => { const i = said.findIndex((s) => s.at >= w.at && flat(s.text) === flat(w.text)); return i < 0 || !said.splice(i, 1); }), key = JSON.stringify(left);
    if (key === (this.#wait.dataset.key ?? '[]')) return false;
    this.#wait.dataset.key = key;
    this.#wait.replaceChildren(...left.map((w) => el('div', { class: 'me waiting' }, el('p', {}, w.text), el('time', {}, '하던 일을 마치면 읽습니다'))));
    return true;
  }
  #add(items: Said[]): void {
    for (const s of items) {
      const last = this.#parts.at(-1), join = s.who === 'tool' && last?.items[0].who === 'tool';
      if (join) { last.items.push(s); const now = this.#draw(last.items, (last.el as HTMLDetailsElement).open); last.el.replaceWith(now); last.el = now; continue; }
      const p = { items: [s], el: this.#draw([s]) };
      this.#parts.push(p);
      this.#list.append(p.el);
    }
  }
  #draw(items: Said[], open = false): HTMLElement {
    const [s] = items, time = el('time', {}, kst(s.at));
    if (s.who === 'tool') return el('details', { class: 'tool', open }, el('summary', {}, items.length > 1 ? `도구 ${items.length}번 · ${items.at(-1)!.text}` : s.text), ...(items.length > 1 ? items.map((x) => el('p', {}, x.text)) : []));
    if (s.who === 'note') return el('p', { class: 'aside' }, s.text);
    return s.who === 'me' ? el('div', { class: 'me' }, el('p', {}, s.text), time) : el('div', { class: 'claude' }, markdown(s.text), time);
  }
}

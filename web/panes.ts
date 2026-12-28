// 탭 하나를 칸으로 나눠 그린다. 보이는 터미널만 만들고, 떠나면 버린다(되살리는 것은 상주 프로세스가 한다).
import type { Row } from '../src/hub.ts';
import type { Layout, Tab } from '../src/tabs.ts';
import { el } from './dom.ts';
import { termsIn } from './model.ts';
import { openTerm, type TermHooks, type TermView } from './term.ts';
import type { Wire } from './wire.ts';

export type PaneHooks = {
  focused(term: string): void;
  /** 대화가 덮은 칸의 크기가 바뀌었다 */
  moved(): void;
  resize(tab: string, path: number[], at: number): void;
  revive(term: string): void;
  close(term: string): void;
};
type Pane = { box: HTMLElement; name: HTMLElement; dead: HTMLElement; view: TermView };

export class Panes {
  readonly el = el('div', { class: 'panes' });
  #wire: Wire;
  #hooks: TermHooks;
  #on: PaneHooks;
  #panes = new Map<string, Pane>();
  #tab: Tab | null = null;
  #shape = '';
  #splits = new Map<string, HTMLElement>();
  #px: number;
  focus = '';
  /** 한 칸만 크게 보는 중이면 그 터미널 */
  big = '';
  /** 대화가 덮고 있는 칸 */
  #veil = '';
  #under?: HTMLElement;
  #watch = new ResizeObserver(() => this.#on.moved());

  constructor(wire: Wire, hooks: TermHooks, on: PaneHooks, px: number) {
    this.#wire = wire;
    this.#hooks = hooks;
    this.#on = on;
    this.#px = px;
    let frame = 0;
    new ResizeObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { for (const p of this.#panes.values()) p.view.fit(); }); }).observe(this.el);
  }
  get terms(): string[] { return this.#tab ? termsIn(this.#tab.layout) : []; }
  view(term = this.focus): TermView | undefined { return this.#panes.get(term)?.view; }
  /** 그 터미널에 이어 치시게 한다 */
  enter(term = this.focus): void { this.view(term)?.focus(); }
  /** 대화가 이 칸을 덮는다. 보이지 않는 터미널에 치시게 되지 않도록 초점이 아예 들어가지 않게 한다. '' 이면 걷는다 */
  veil(term: string): void {
    this.#veil = term;
    const box = this.#panes.get(term)?.box;
    for (const p of this.#panes.values()) p.box.inert = p.box === box;
    if (box === this.#under) return;
    this.#watch.disconnect();
    this.#under = box;
    if (box) this.#watch.observe(box);
  }
  /** 지금 칸이 화면에서 차지하는 자리. 나눠 두셨을 때 칸마다 적힌 이름은 뺀다 */
  spot(): DOMRect | null {
    const p = this.#panes.get(this.focus), b = p?.box.getBoundingClientRect(), n = p?.name.offsetHeight ?? 0;
    return b?.width ? new DOMRect(b.x, b.y + n, b.width, b.height - n) : null;
  }

  #make(term: string): Pane {
    const view = openTerm(term, this.#wire, this.#hooks, this.#px);
    const name = el('div', { class: 'pane-name' }), dead = el('div', { class: 'pane-dead', hidden: true }), box = el('div', { class: 'pane', 'data-term': term }, name, el('div', { class: 'pane-term' }, view.el), dead);
    box.addEventListener('focusin', () => this.#set(term));
    box.addEventListener('mousedown', () => this.#set(term));
    return { box, name, dead, view };
  }
  #set(term: string): void {
    if (this.focus !== term) { this.focus = term; this.#on.focused(term); }
    for (const [t, p] of this.#panes) p.box.classList.toggle('on', t === term);
  }

  /** 탭을 보인다. 배치가 그대로면 크기만 고치고 터미널은 건드리지 않는다 */
  show(tab: Tab | null, focus = ''): void {
    const moved = this.#tab?.id !== tab?.id;
    this.#tab = tab;
    const terms = this.terms;
    if (!terms.includes(this.big) || moved) this.big = '';
    const shape = tab ? JSON.stringify([tab.id, this.big, tab.layout], (k, v) => (k === 'at' ? undefined : v)) : '';
    const held = this.el.contains(document.activeElement);
    if (shape !== this.#shape) {
      this.#shape = shape;
      for (const [t, p] of this.#panes) if (!terms.includes(t)) { p.view.dispose(); this.#panes.delete(t); }
      for (const t of terms) if (!this.#panes.has(t)) this.#panes.set(t, this.#make(t));
      this.#splits.clear();
      this.el.replaceChildren(...(tab ? [this.big ? this.#panes.get(this.big)!.box : this.#build(tab.layout, [])] : []));
      this.el.classList.toggle('split', terms.length > 1);
      this.veil(this.#veil);
      for (const p of this.#panes.values()) p.view.fit();
    }
    if (tab) this.#sizes(tab.layout, []);
    const next = focus || (terms.includes(this.focus) ? this.focus : terms[0] ?? '');
    this.#set(next);
    // 칸을 옮겨 붙이면 초점이 풀린다. 치던 자리에서 이어 치실 수 있게 돌려준다
    if (focus || moved || (held && !this.el.contains(document.activeElement))) this.enter(next);
  }
  #build(l: Layout, path: number[]): HTMLElement {
    if ('term' in l) return this.#panes.get(l.term)!.box;
    const bar = el('div', { class: 'bar-drag' }), box = el('div', { class: `cut ${l.dir === 'row' ? 'across' : 'down'}` }, this.#build(l.kids[0], [...path, 0]), bar, this.#build(l.kids[1], [...path, 1]));
    this.#splits.set(path.join(), box);
    bar.addEventListener('pointerdown', (e) => {
      bar.setPointerCapture(e.pointerId);
      const r = box.getBoundingClientRect();
      let at = l.at;
      const move = (m: PointerEvent) => { at = Math.min(0.9, Math.max(0.1, l.dir === 'row' ? (m.clientX - r.left) / r.width : (m.clientY - r.top) / r.height)); this.#at(box, at); for (const p of this.#panes.values()) p.view.fit(); };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('lostpointercapture', () => { bar.removeEventListener('pointermove', move); if (this.#tab) this.#on.resize(this.#tab.id, path, at); }, { once: true });
      e.preventDefault();
    });
    return box;
  }
  #at(box: HTMLElement, at: number): void { box.style.setProperty('--a', String(at)); box.style.setProperty('--b', String(1 - at)); }
  #sizes(l: Layout, path: number[]): void {
    if ('term' in l) return;
    const box = this.#splits.get(path.join());
    if (box && !box.querySelector(':scope > .bar-drag:active')) this.#at(box, l.at);
    l.kids.forEach((k, i) => this.#sizes(k, [...path, i]));
  }
  /** 되살린 터미널은 번호만 같은 새것이다. 끝난 것을 그리던 칸은 버리고 처음부터 받는다 */
  #renew(t: string, p: Pane): void {
    const held = p.box.contains(document.activeElement);
    p.view.dispose();
    p.view = openTerm(t, this.#wire, this.#hooks, this.#px);
    p.box.querySelector('.pane-term')!.append(p.view.el);
    p.view.fit();
    if (held) this.enter(t);
  }
  /** 칸마다 이름을 적고, 끊기거나 끝난 칸에는 까닭과 할 수 있는 일을 덮어 보인다 */
  label(rows: Row[]): void {
    for (const [t, p] of this.#panes) {
      const r = rows.find((x) => x.term === t), cut = r?.state === 'cut', dead = cut || r?.state === 'lost' || r?.state === 'ended';
      p.name.textContent = r?.name ?? '';
      if (r && !dead && !p.dead.hidden && !p.dead.classList.contains('cut')) this.#renew(t, p);
      if (p.dead.hidden === dead || p.dead.dataset.line !== r?.line) {
        p.dead.hidden = !dead;
        p.dead.classList.toggle('cut', cut);
        p.dead.dataset.line = r?.line ?? '';
        p.dead.replaceChildren(el('p', {}, r?.line), el('p', { class: 'bar' }, el('button', { type: 'button', class: 'go', onclick: () => this.#on.revive(t) }, r?.sid ? '이어서 되살리기' : '새 셸 열기'), el('button', { type: 'button', onclick: () => this.#on.close(t) }, '칸 닫기')));
      }
    }
  }
  /** 이웃 칸으로 */
  step(by: 1 | -1): void {
    const ts = this.terms;
    if (ts.length < 2) return;
    const next = ts[(ts.indexOf(this.focus) + by + ts.length) % ts.length];
    if (this.big) { this.big = next; this.show(this.#tab, next); } else { this.#set(next); this.enter(next); }
  }
  enlarge(): void { this.big = this.big || this.terms.length < 2 ? '' : this.focus; this.show(this.#tab, this.focus); }
  zoom(px: number): void { this.#px = px; for (const p of this.#panes.values()) p.view.zoom(px); }
}

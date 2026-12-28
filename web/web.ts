// 세션이 브라우저로 보고 있는 화면. 보시기만 해도 되고, 직접 눌러 로그인하셔도 된다. 세션이 쓰는 그 탭이라 로그인은 세션에도 통한다.
import type { Act } from '../src/browser/stream.ts';
import type { Web } from '../src/web.ts';
import { el, post } from './dom.ts';
import { request } from './key.ts';
import { ask, note } from './model.ts';

const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
const KEYS = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'End', 'Home', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'PageUp', 'PageDown']);

export class WebView {
  /** 지금 보이는 세션. '' 이면 닫혀 있다 */
  term = '';
  readonly el: HTMLElement;
  #changed: () => void;
  #run = 0;
  /** 고르신 탭. '' 이면 세션이 지금 쓰는 탭을 따라간다 */
  #want = '';
  #now: Web | null = null;
  #acts: Act[] = [];
  #sending = false;
  #sent = 0;
  #wheel = { x: 0, y: 0, dx: 0, dy: 0, timer: 0 };
  #poke = () => {};
  #img = el('img', { alt: '세션이 보는 웹 화면', draggable: 'false' });
  // 누르신 뒤의 자판을 받는 자리. 한글은 다 맺은 글자만 보낸다
  #keys = el('textarea', { class: 'keys', 'aria-label': '웹 화면에 글자 치기', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
  #shot = el('div', { class: 'shot' }, this.#img, this.#keys);
  #url = el('input', { type: 'text', 'aria-label': '주소', placeholder: '주소를 넣고 Enter', spellcheck: 'false' });
  #tabs = el('div', { class: 'webtabs', role: 'tablist' });
  #say = el('div', { class: 'empty', role: 'status' });

  constructor(box: HTMLElement, changed: () => void) {
    this.el = box;
    this.#changed = changed;
    const b = (text: string, title: string, act: () => void) => el('button', { type: 'button', title, 'aria-label': title, onclick: act }, text);
    box.append(el('div', { class: 'webbar' }, b('‹', '뒤로 (⌘[)', () => void this.#go('back')), b('›', '앞으로 (⌘])', () => void this.#go('forward')), b('↻', '다시 읽기 (⌘R)', () => void this.#go('reload')), this.#url,
      b('창으로 열기', '진짜 크롬 창으로 엽니다. 파일을 올리거나 받으실 때 쓰십시오', () => void this.#go('window')), b('닫기', '이 칸을 닫습니다 (⌘W). 세션의 탭은 그대로 있습니다', () => this.close())), this.#tabs, this.#say, this.#shot);
    this.#url.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && this.#url.value.trim()) { e.preventDefault(); void this.#go(this.#now?.page ? 'goto' : 'open', this.#url.value.trim()).then((ok) => { if (ok) this.#keys.focus({ preventScroll: true }); }); } });
    this.#img.addEventListener('mousedown', (e) => { e.preventDefault(); this.#keys.focus({ preventScroll: true }); });
    this.#img.addEventListener('click', (e) => this.#do({ kind: 'click', ...this.#spot(e), n: e.detail }));
    this.#img.addEventListener('wheel', (e) => {
      e.preventDefault();
      const w = this.#wheel;
      Object.assign(w, this.#spot(e), { dx: w.dx + e.deltaX, dy: w.dy + e.deltaY });
      w.timer ||= window.setTimeout(() => { const { x, y, dx, dy } = w; Object.assign(w, { dx: 0, dy: 0, timer: 0 }); this.#do({ kind: 'wheel', x, y, dx, dy }); }, 80);
    }, { passive: false });
    this.#keys.addEventListener('keydown', (e) => {
      if (e.isComposing || e.ctrlKey || e.altKey) return;
      const all = e.metaKey && e.code === 'KeyA';
      if (!all && (e.metaKey || !KEYS.has(e.key))) return;
      e.preventDefault();
      this.#do({ kind: 'key', key: all ? 'SelectAll' : e.key, shift: e.shiftKey });
    });
    this.#keys.addEventListener('input', (e) => { if (!(e as InputEvent).isComposing) this.#take(); });
    this.#keys.addEventListener('compositionend', () => setTimeout(() => this.#take()));
    this.#keys.addEventListener('blur', () => this.#wipe());
  }

  show(term: string): void {
    if (this.term === term) return;
    this.#reset(term);
    this.el.hidden = false;
    void this.#loop(this.#run);
    this.#changed();
  }
  close(): void { if (!this.term) return; this.#reset(''); this.el.hidden = true; this.#changed(); }
  /** 이 칸에 계실 때의 단축키 */
  key(code: string): boolean {
    const act = { KeyW: () => this.close(), KeyR: () => void this.#go('reload'), BracketLeft: () => void this.#go('back'), BracketRight: () => void this.#go('forward') }[code];
    act?.();
    return !!act;
  }
  #reset(term: string): void {
    this.#run++;
    [this.term, this.#want, this.#now, this.#acts] = [term, '', null, []];
    this.#wipe();
    this.#url.value = '';
    this.#img.removeAttribute('src');
    this.#draw('웹 화면을 받는 중입니다…');
  }
  async #loop(run: number): Promise<void> {
    while (this.#run === run) {
      if (!document.hidden) await this.#pull(run);
      await Promise.race([wait(1200), new Promise<void>((ok) => { this.#poke = ok; })]);
    }
  }
  async #pull(run: number): Promise<void> {
    const r = await request(`/api/web?term=${this.term}&page=${this.#want}`, { signal: AbortSignal.timeout(15_000) }).then((x) => x.json() as Promise<Web & { error?: string }>).catch(() => ({ error: '서버와 이어지지 않습니다. 다시 잇는 중입니다.' }) as Web & { error?: string });
    if (this.#run !== run) return;
    if (r.error) return this.#draw(r.error);
    // 고르신 탭이 닫혔으면 세션이 쓰는 탭으로 돌아간다
    if (this.#want && r.page !== this.#want) this.#want = '';
    // 창이 떴는지 묻지 못했으면 앞서 안 것을 둔다. 답하시려는데 단추가 사라지면 안 된다
    if (!r.jpeg && r.dialog === undefined && r.page === this.#now?.page) r.dialog = this.#now.dialog;
    this.#now = r;
    if (document.activeElement !== this.#url) this.#url.value = /^about:blank$/.test(r.url) ? '' : r.url;
    if (r.jpeg) this.#img.src = `data:image/jpeg;base64,${r.jpeg}`;
    this.#draw(!r.page ? '이 세션이 열어 둔 웹 화면이 없습니다. 위에 주소를 넣으시면 엽니다.' : r.jpeg ? '' : r.dialog ? `이 페이지가 확인창을 띄웠습니다: 「${r.dialog.message}」` : '화면을 받지 못했습니다. 다시 받는 중입니다.');
  }
  #draw(say: string): void {
    const tabs = this.#now?.tabs ?? [];
    this.#shot.hidden = !this.#now?.page || !this.#img.hasAttribute('src');
    this.#shot.classList.toggle('stuck', !!say);
    this.#say.hidden = !say;
    if (this.#say.dataset.say !== say) {
      this.#say.dataset.say = say;
      const d = this.#now?.jpeg ? null : this.#now?.dialog, input = d?.type === 'prompt' ? el('input', { type: 'text', 'aria-label': '확인창에 넣을 말' }) : null;
      this.#say.replaceChildren(el('p', {}, say), ...(d ? [el('p', { class: 'bar' }, input, el('button', { type: 'button', class: 'go', onclick: () => void this.#go('accept', input?.value) }, '확인'), d.type === 'alert' ? null : el('button', { type: 'button', onclick: () => void this.#go('dismiss') }, '취소'))] : []));
    }
    this.#tabs.hidden = tabs.length < 2;
    const key = JSON.stringify([tabs, this.#now?.page]);
    if (this.#tabs.dataset.key === key) return;
    this.#tabs.dataset.key = key;
    this.#tabs.replaceChildren(...tabs.map((t) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(t.page === this.#now?.page), title: t.url, onclick: () => { this.#want = t.page; this.#poke(); } }, t.title || t.url)));
  }
  async #go(go: string, text = ''): Promise<boolean> {
    const run = this.#run, r = await ask<{ page: string; note: string }>('web', { term: this.term, go, page: this.#now?.page ?? '', text });
    if (r?.note) note(r.note);
    if (this.#run === run) this.#poke();
    return !!r;
  }
  #spot(e: MouseEvent): { x: number; y: number } {
    const b = this.#img.getBoundingClientRect(), { wide = 0, high = 0 } = this.#now ?? {};
    return { x: Math.round((e.clientX - b.left) / b.width * wide), y: Math.round((e.clientY - b.top) / b.height * high) };
  }
  /** 맺은 글자까지만 보낸다. 조합하는 중에 칸을 비우면 한글이 깨져, 보낸 데까지 적어 두고 나중에 비운다 */
  #take(): void {
    const text = this.#keys.value.slice(this.#sent);
    this.#sent = this.#keys.value.length;
    if (text) this.#do({ kind: 'text', text });
  }
  #wipe(): void { this.#keys.value = ''; this.#sent = 0; }
  #do(a: Act): void { this.#acts.push(a); if (!this.#sending) void this.#flush(); }
  /** 누르고 치신 차례대로 하나씩 보낸다 */
  async #flush(): Promise<void> {
    this.#sending = true;
    while (this.#acts.length) {
      const r = await post('hand', { term: this.term, page: this.#now?.page ?? '', acts: this.#acts.splice(0, 100) });
      if (r.error) { note(r.error); this.#acts = []; }
      this.#poke();
    }
    this.#sending = false;
  }
}

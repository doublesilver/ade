// 카드 한 장: 세션이 무엇을 묻는지, 원문은 무엇인지, 답을 고르고 보내는 자리.
// 단추는 답 칸을 채우거나 고르신 표시를 하기만 한다. 나가는 것은 은석님이 「보내기」를 누르신 때뿐이다.
import type { Card } from '../src/cards.ts';
import type { Item } from '../src/check.ts';
import type { Choice } from '../src/pick.ts';
import type { Sent } from '../src/send.ts';
import { called, choices, LEAD, lead as leadOf, plain, read, say } from '../src/words.ts';
import { before, deliver, due, el, isOutside, kst, link, markdown, onPhone, post, today } from './dom.ts';
import { answer, answers, carry, drafts, picks, type Going } from './draft.ts';
import { filesIn, pathsOf, type FileHooks } from './files.ts';
import { ask, note, rowOf } from './model.ts';

export type CardHooks = FileHooks & {
  /** 그 세션의 터미널로 간다 */
  open(term: string): void;
  /** 답이 나갔을 때(접수되지 않았거나 모르는 것 포함) */
  sent(c: Card, r: Sent): void;
  /** 보일 카드가 없을 때 */
  empty(): Node[];
  /** 꺼진 칸이면 되살리는 일 */
  revive(term: string): (() => void) | null;
};
export const mine = (c: Card) => c.lane === '답할 것' || c.lane === '손이 필요한 것';
export const kindTag = (k: string) => el('span', { class: `tag ${k}` }, k === '손' ? '직접' : k);
/** 계정이 바뀌면 대화 번호는 달라져도 터미널 번호는 그대로다 */
export const keyOf = (c: Card) => c.terminal || c.id;
/** 어느 카드의 어느 창인가. 이것이 같으면 앞에 보신 것과 같은 자리에 답하신다 */
export const faceOf = (c: Card | null) => (c ? `${keyOf(c)} ${c.by === 'window' ? c.key : ''}` : '');
const idsOf = (items: { id: string }[]) => items.map((i) => i.id).join();
/** 결재함의 두 묶음. 앞엣것은 펴 두고 뒤엣것은 접는다 */
export const SHOWN = ['답할 것', '손이 필요한 것', '묵은 물음'], REST = ['읽는 중', '도는 중', '끝남'];
/** 세션이 하던 일을 멈춘다 */
export async function halt(term: string, sid: string): Promise<void> { const r = await ask<{ note: string }>('halt', { term, sid }); if (r) note(r.note || '멈췄습니다. 이어서 시키실 것이 있으면 쓰시면 됩니다.'); }
/** 결재함의 한 줄 */
export function entry(c: Card, now: boolean, go: () => void): HTMLElement {
  const first = c.items.find((i) => i.kind !== '손') ?? c.items[0], hot = c.items.map((i) => i.deadline).filter(Boolean).sort()[0], r = rowOf(c.terminal);
  // 물음이 없는 줄은 이름을 앞에 두고, 아래 줄에 지금 어떤지를 적는다
  const name = r?.name ?? (c.by === 'window' ? c.name : c.title), doing = c.by === 'failed' ? '요약하지 못했습니다. 원문을 봐 주세요' : r?.line || c.now || c.running || c.done, line = first ? first.ask : mine(c) && doing ? doing : name;
  return el('button', { type: 'button', class: `entry${mine(c) ? '' : ' calm'}`, 'data-id': c.id, 'data-key': keyOf(c), 'aria-current': String(now), onclick: go },
    el('strong', {}, first ? kindTag(first.kind) : null, line),
    el('small', {}, hot ? el('span', { class: hot <= today() ? 'warn' : '' }, `${due(hot)} · `) : null,
      [before(c.at), c.items.length > 1 && `모두 ${c.items.length}건`, c.plans.length && '스스로 할 일을 예고함', c.halted && '직접 멈추심', c.stuck && '멈춰 있음', c.sent && (c.sent.how === 'sent' ? '답 보냄' : c.sent.how === 'left' ? '고르다 멈춤' : '받았는지 모름'), drafts.get(keyOf(c))?.text && '쓰던 글 있음', line === name ? doing : name, !c.terminal && '오르카'].filter(Boolean).join(' · ')));
}

/** 답 칸의 글에 단추 표시를 맞추는 일. but 은 지금 치시는 칸이라 건드리지 않는다 */
type Mark = (said: Map<string, string>, but?: Node) => void;
type Attach = (box: HTMLTextAreaElement | HTMLInputElement, then: () => void) => (files: File[]) => Promise<void>;
/** 보내기 번호를 서버가 하루 동안 기억한다. 그보다 오래된 것을 같은 번호로 보내면 두 번 나갈 수 있다 */
const STALE = 20 * 3600_000;
const LINES = /[\u2028\u2029]/g;
const GONE = '그사이 창이 닫혔거나 다른 창으로 바뀌었습니다. 쓰시던 글이 필요하시면 복사해 두신 뒤에 눌러 주세요.';
const blank = (p: Choice) => !p.at.length && !p.text.trim();
/** 남은 물음이 무엇인지 다 아는가. 보고를 읽는 중이거나, 일하는 중이거나, 요약하지 못했거나, 창이 떠 있거나, Claude 가 꺼져 있는 동안은 물음이 잠깐 비어 있다. 그때 쓰시던 답을 옮기면 곧 돌아올 물음의 답까지 빠진다 */
const settled = (c: Card) => !!c.pid && (c.by === 'model' || (c.by === 'none' && c.lane !== '도는 중'));

/** 카드 아래에 붙은 앞 보고의 제목 */
const origin = (r: Card['origin'][number]) => (r.raw ? '요약하지 못한 앞 보고' : '남은 물음을 한 보고');
export class CardView {
  readonly el = el('article', { class: 'card', tabindex: '-1' });
  #hooks: CardHooks;
  #card: Card | null = null;
  #drawn = '';
  /** 보내는 중인 카드와, 그동안 온 새 모양. 결과를 알고 나서 그린다 */
  #busy = new Map<string, Card | null>();
  /** 은석님이 여신 것이 아니라 스스로 바뀐 카드라 아직 손대지 않으셨다. 바뀐 때 */
  #strange = 0;
  /** 쓰시는 사이에 온 다른 물음. 새로 보시기 전에는 보내지 않는다 */
  #next: Card | null = null;
  /** 쓰시는 사이에 다른 말씀으로 일하기 시작한 세션의 카드. 물음이 비어 있어 그리지 않고 쥐고 있다 */
  #away: Card | null = null;
  #lost = false;
  #banner = el('p', { class: 'fresh', role: 'status', hidden: true });
  #meta = el('p', { class: 'meta' });
  #text = el('textarea');
  #note = el('span', { role: 'status' });
  #halt: HTMLButtonElement | null = null;
  #live = false;
  /** 대화 아래에 붙어 있다. 늘 답 칸에 계시므로, 빈 칸이면 새로 그리고 그 칸으로 돌려놓는다 */
  get live(): boolean { return this.#live; }
  set live(on: boolean) { this.#live = on; if (this.#drawn) this.#seat(); }
  /** 대화에서는 답 칸이 바닥에 붙어 있다. 위를 읽으시는 동안에도 보이게 알림을 그 안에 둔다 */
  #seat(): void { (this.#live && this.el.querySelector('.out') || this.el).prepend(this.#banner); }
  /** 다시 그리지 않는 동안에도 단추는 지금 상태를 따른다 */
  #stops(): void { if (this.#halt) this.#halt.hidden = !this.#card || rowOf(this.#card.terminal)?.state !== 'working'; }
  #label = () => {};
  /** 선택지 창의 카드에서 숫자를 누르셨다. 고를 것이 없는 번호면 false */
  digit: (n: number) => boolean = () => false;
  /** 쓰시다가 찾아가기나 찾기를 잠깐 여셨다. 닫으시면 쓰시던 칸으로 돌아오셔야 하므로 그동안은 치시는 중으로 친다 */
  held = false;
  constructor(hooks: CardHooks) {
    this.#hooks = hooks;
    let composing = false, soon = 0;
    this.el.addEventListener('compositionstart', () => { composing = true; });
    this.el.addEventListener('compositionend', () => { composing = false; });
    const go = () => this.el.querySelector<HTMLButtonElement>('.go')?.click();
    this.el.addEventListener('keydown', (e) => {
      // 칸에서 나오면 화살표로 다른 카드에 가실 수 있다. 쓰시던 글은 그대로 둔다
      if (e.key === 'Escape' && !e.isComposing && /^(TEXTAREA|INPUT)$/.test((e.target as Element).tagName)) return (this.live ? this.el.parentElement! : this.el).focus({ preventScroll: true });
      if (e.code !== 'Enter' && e.key !== 'Enter') return;
      if (!e.metaKey) return;
      clearTimeout(soon);
      // 한글을 조합하던 중이면 입력기가 글자를 맺고 같은 키를 한 번 더 준다. 주지 않는 입력기도 있어 잠깐 기다렸다가 대신 보낸다
      if (e.isComposing) { soon = window.setTimeout(() => (composing ? this.#say('글자를 맺는 중이라 보내지 않았습니다. ⌘⏎ 를 한 번 더 눌러 주세요.') : go()), 80); return; }
      e.preventDefault();
      if (!e.repeat) go();
    });
    this.el.addEventListener('input', () => { this.#strange = 0; });
    // 자판으로 고르시면 click 만 온다
    for (const ev of ['pointerdown', 'click']) this.el.addEventListener(ev, () => { if (Date.now() - this.#strange > 1000) this.#strange = 0; });
  }
  /** 보시던 세션이 닫혀 다른 카드가 보인다 */
  startle(): void { this.#strange = Date.now(); }
  /** 답을 보내면 다음 카드로 넘어오고, 폰에서 답하시면 창이 다른 창으로 바뀐다. 앞의 것에 누르신 ⌘⏎ 나 단추가 여기 고르신 것이나 쓰다 두신 글을 보내면 안 된다 */
  #sure(): boolean {
    if (!this.#strange) return true;
    this.#strange = 0;
    this.#say('방금 바뀐 카드입니다. 여기에 하시려던 것이 맞으면 한 번 더 눌러 주세요.');
    return false;
  }
  get card(): Card | null { return this.#card; }
  /** 시각만 흐른 것은 다시 그리지 않는다 */
  #keyOf = (c: Card) => JSON.stringify([c.id, c.lane, c.by, c.title, c.key, c.put, c.sent, c.stuck, c.halted, c.done, c.running, c.closed, c.past, c.maybe, c.report, c.origin.map((r) => r.at), c.seen, c.items]);
  /** 글자를 치는 중인가. 이때 다시 그리면 조합하던 한글과 초점을 잃는다 */
  get typing(): boolean { return this.held || (/^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName ?? '') && this.el.contains(document.activeElement) && !this.#bare); }
  /** 보이는 칸에 쓰시던 것이 있는가. 창이 떠 있는 동안은 답 칸이 없다 */
  get begun(): boolean { return !!this.#card && (this.typing || (this.#text.isConnected && !!this.#text.value.trim())); }
  /** 빈 답 칸에 초점만 있다 */
  get #bare(): boolean { return this.live && document.activeElement === this.#text && !this.#text.value; }
  /** 이어 쓰실 칸으로. 답 칸이 없으면(고르는 창) false */
  focus(): boolean { if (!this.#text.isConnected) return false; this.#text.focus({ preventScroll: true }); return true; }
  /** lost: 목록을 제대로 읽었는데 이 세션이 없다 · next: 답을 보낸 뒤 스스로 넘어왔다 */
  show(c: Card | null, o: { lost?: boolean; next?: boolean } = {}): void {
    const was = this.#card, same = !!c && !!was && keyOf(c) === keyOf(was);
    this.#stops();
    if (same && this.#busy.has(keyOf(c))) { this.#busy.set(keyOf(c), c); return; }
    if (!c) {
      if (this.begun) {
        if (o.lost) { this.#lost = true; this.#say('이 세션은 목록에서 빠졌습니다. 닫혔을 수 있습니다. 쓰시던 글은 그대로 두었습니다.'); }
        return;
      }
      this.#card = null;
      this.#drawn = '';
      this.digit = () => false;
      return this.el.replaceChildren(...this.#hooks.empty());
    }
    const key = this.#keyOf(c);
    if (same && key === this.#drawn) {
      this.#card = c;
      this.#time();
      if (this.#lost) this.#banner.hidden = !(this.#lost = false);
      return;
    }
    if (same && this.begun) {
      // Claude 가 꺼졌거나 아직 뜨지 않았다. 물음은 되살아난 뒤에 안다
      if (!c.pid) { this.#next = c; return this.#changed(`${c.title}. 쓰시던 글은 그대로입니다.`); }
      if (this.#next && !this.#next.pid) this.#banner.hidden = !(this.#next = null);
      // 새 보고를 판정하는 몇 초나 일하는 동안은 물음이 비어 온다. 바뀐 것으로 알리면 쓰시던 답이 막히고 「새로 보기」에는 빈 카드가 나온다
      const asked = was.by === 'window' ? was.items : drafts.get(keyOf(c))?.items ?? was.items;
      if (was.by === 'window' && idsOf(asked) !== idsOf(c.items)) { this.#next = c; return this.#changed(GONE); }
      if (c.by === 'pending' || (c.by === 'none' && !settled(c))) { this.#away = c.by === 'none' ? c : null; return; }
      this.#away = null;
      // 글과 함께 적어 둔 물음과 견준다. 요약이 잠깐 실패해 물음 없이 보이던 카드도 물음이 돌아오면 그대로 잇는다
      if (idsOf(asked) !== idsOf(c.items)) { this.#next = c; return this.#changed(`${c.by === 'window' ? '그사이 고르는 창이 떴습니다' : '그사이 새 보고가 와서 물음이 바뀌었습니다'}. 쓰시던 글은 그대로입니다.`); }
      if (this.#next) this.#banner.hidden = !(this.#next = null);
      if (this.typing) { this.#card = c; this.#time(); return; }
    }
    const top = same ? this.el.scrollTop : 0, bare = this.#bare;
    if (!same) this.#strange = o.next ? Date.now() : 0;
    else if (faceOf(was) !== faceOf(c)) this.startle();
    this.#card = c;
    this.#drawn = key;
    this.#draw(c);
    this.el.scrollTop = top;
    if (bare) this.focus();
  }
  #say(text: string, button = '', act?: () => void): void {
    this.#banner.hidden = false;
    this.#banner.replaceChildren(text, ...(button ? [' ', el('button', { type: 'button', onclick: act }, button)] : []));
  }
  /** 새로 보신 뒤에도 쓰시던 칸에 계신다 */
  #changed(text: string): void { this.#say(text, '새로 보기', () => { const c = this.#next; this.#card = null; this.show(c); this.#text.focus({ preventScroll: true }); }); }
  #time(): void {
    const c = this.#card!;
    this.#stops();
    this.#meta.textContent = [c.name !== c.title && `세션 「${c.name}」`, c.folder, c.at && `${kst(c.at)} (${before(c.at)})`, c.working && '지금 일하는 중', !c.terminal && '오르카에서 연 세션'].filter(Boolean).join(' · ');
  }

  #draw(c: Card): void {
    const key = keyOf(c), d = drafts.get(key), window = c.by === 'window';
    const back = !c.pid && c.terminal ? this.#hooks.revive(c.terminal) : null;
    this.#lost = false;
    this.#next = this.#away = null;
    this.#banner = el('p', { class: 'fresh', role: 'status', hidden: true });
    // 폰에서는 「보내기」 옆에 두면 잘못 누르시기 쉬워 「⋯」 안에 있다
    this.#halt = onPhone || !c.terminal ? null : el('button', { type: 'button', title: '하던 일을 멈춥니다. 터미널의 Esc 와 같습니다', onclick: () => {
      const b = this.#halt!;
      // 단추가 잠기거나 숨으면 초점도 사라져 이어 쓰시는 글이 아무 데도 들어가지 않는다
      this.focus();
      b.disabled = true;
      // 쓰시는 동안에는 다시 그리지 않아, 그사이 /clear 로 바뀐 대화 번호를 이 카드는 모른다
      void halt(c.terminal, rowOf(c.terminal)?.sid ?? c.sid).finally(() => { b.disabled = false; });
    } }, '멈추기');
    this.#time();
    const text = this.#text = el('textarea', { 'aria-label': '보낼 글', rows: '3', placeholder: c.items.length ? '위에서 고르시면 여기에 답이 만들어집니다. 바로 쓰셔도 됩니다.' : '이 세션에 하실 말을 쓰세요.' });
    const go = el('button', { class: 'go', type: 'button' }), note = this.#note = el('span', { role: 'status' }), lead = el('p', { class: 'src lead', hidden: true }, `여러 줄이라 맨 앞에 「${LEAD.trim()}」 한 줄을 붙여 보냅니다. 없으면 Claude 가 남의 글로 읽습니다.`);
    const marks: Mark[] = [];
    const items = settled(c) || !d ? c.items : d.items;
    const label = this.#label = () => {
      const t = text.value.trim(), busy = this.#busy.has(key);
      lead.hidden = !c.terminal || leadOf(t) !== LEAD;
      go.textContent = c.terminal ? onPhone ? '보내기' : '보내기 ⌘⏎' : t ? '답 복사하고 오르카에서 열기' : '오르카에서 열기';
      go.disabled = busy || (!!c.terminal && !t);
      text.readOnly = busy;
      if (busy) note.textContent = '보내는 중입니다…';
    };
    /** 답 칸의 글이 바뀔 때마다 적어 두고, 단추 표시를 글에 맞춘다 */
    const sync = (but?: Node) => { drafts.set(key, { text: text.value, items }); const { said } = read(c.items, text.value); for (const m of marks) m(said, but); label(); };
    const pick = (i: Item, v: string, but?: Node) => { if (text.readOnly) return; text.value = answer(c.items, text.value, i.id, v); sync(but); };
    text.addEventListener('input', () => {
      // 여기서는 한 줄로 보이는데 나갈 때는 줄이 바뀌는 글자다. 보이는 그대로 나가게 미리 바꾼다
      const t = text.value.replace(LINES, '\n'), at = text.selectionEnd;
      if (t !== text.value) { text.value = t; text.setSelectionRange(at, at); }
      sync();
    });
    /** 그림은 글 칸에 담을 수 없어 저장한 자리를 적는다. Claude 가 그 파일을 읽는다 */
    const attach: Attach = (box, then) => {
      const take = (e: Event, data: DataTransfer | null) => { const files = filesIn(data, this.#hooks); if (files.length) { e.preventDefault(); void add(files); } };
      const add = async (files: File[]) => {
        const paths = text.readOnly ? [] : await pathsOf(files, this.#hooks);
        if (!paths.length) return;
        if (!box.isConnected || text.readOnly) return this.#hooks.note('그사이 카드가 바뀌어 붙이지 못했습니다. 다시 붙여 주세요.');
        for (const path of paths) box.setRangeText(`${path} `, box.selectionStart!, box.selectionEnd!, 'end');
        this.#strange = 0;
        then();
      };
      box.addEventListener('paste', (e) => take(e, (e as ClipboardEvent).clipboardData));
      box.addEventListener('drop', (e) => take(e, (e as DragEvent).dataTransfer));
      box.addEventListener('dragover', (e) => { if ((e as DragEvent).dataTransfer?.types.includes('Files')) e.preventDefault(); });
      return add;
    };
    const add = attach(text, sync);
    // 폰에는 끌어다 놓거나 붙여 넣을 길이 마땅치 않다
    const file = !onPhone ? null : el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { void add([...file!.files!]); file!.value = ''; } });
    const picture = onPhone ? el('button', { type: 'button', class: 'picture', onclick: () => { if (!text.readOnly) file!.click(); } }, '그림') : null;
    go.addEventListener('click', async () => {
      if (go.disabled || !this.#sure()) return;
      if (this.#away && c.items.length) { this.#next = this.#away; return this.#changed('그 뒤에 하신 다른 말씀으로 세션이 일하는 중이라 보내지 않았습니다. 「새로 보기」를 누르시면 쓰신 글을 그대로 보내실 수 있습니다.'); }
      if (this.#next) return this.#changed(this.#next.pid ? '물음이 바뀌어 보내지 않았습니다. 새로 보신 뒤에 보내 주세요.' : `보내지 않았습니다. ${this.#next.title}. 쓰시던 글은 그대로입니다.`);
      const t = text.value.trim();
      if (c.terminal) void this.#send(this.#card!, t); else note.textContent = await this.#toOrca(c, t);
    });
    const choosing = window && !back && c.terminal && c.items.length > 0 && c.items.every((i) => i.options.length);
    const open = c.terminal ? el('button', { type: 'button', class: window && !back && !onPhone && !choosing ? 'go' : '', onclick: () => this.#sure() && this.#hooks.open(c.terminal) }, window && !back && !onPhone ? '터미널에서 고르기' : '터미널 보기') : null;
    const again = c.stuck && c.terminal && !c.items.length ? el('button', { type: 'button', onclick: () => { text.value = [text.value.trimEnd(), '끊긴 곳부터 이어서 해 주세요.'].filter(Boolean).join('\n'); sync(); text.focus(); } }, '이어서 해 달라고 쓰기') : null;
    this.digit = () => false;
    const picker = choosing ? this.#picker(c, open, attach) : null;
    const facts = [c.done && el('li', {}, `끝난 것: ${c.done}`), c.running && el('li', {}, `도는 중: ${c.running}`), ...([['하신 말씀으로 정해진 것으로 본 물음', c.closed], ['세션이 이미 했거나 새로 물은 것으로 본 앞 물음', c.past]] as const).map(([t, qs]) => qs.length > 0 && el('li', {}, `${t}: ${qs.map((q) => `「${q}」`).join(' ')}`))].filter(Boolean) as Node[];
    this.el.replaceChildren(
      el('h2', {}, c.title), this.#meta,
      ...(isOutside(c.link) ? [el('p', { class: 'meta' }, link(c.link, '처음 요청 열기'))] : []),
      ...(c.stuck ? [el('p', { class: 'warn' }, `세션이 멈춰 있습니다: ${c.stuck.split('\n')[0]}`)] : []),
      ...(c.halted ? [el('p', { class: 'meta' }, '하던 일을 직접 멈추신 세션입니다. 이어서 시키실 것이 있으면 아래에 쓰시면 됩니다.')] : []),
      ...(c.sent ? [el('p', { class: c.sent.how === 'sent' ? 'meta' : 'warn' }, c.sent.how === 'sent' ? `${kst(c.sent.t)}에 답을 보냈습니다. 하던 일을 마치면 읽습니다.` : c.sent.why)] : []),
      ...(c.lane === '묵은 물음' ? [el('p', { class: 'warn' }, `${before(c.at)}에 물은 것입니다. 그사이 다른 세션에서 처리됐을 수 있으니 세션에 먼저 확인해 주세요.`)] : []),
      ...(c.after ? [el('p', { class: 'src' }, `이 물음 뒤에 보고가 ${c.after}번 더 있었습니다. 그사이 상황이 달라졌을 수 있습니다.`)] : []),
      ...(c.unread ? [el('p', { class: 'warn' }, `보고가 많아 앞쪽 ${c.unread}개는 읽지 못했습니다. 그 안의 물음은 여기에 없습니다.`)] : []),
      ...(c.by === 'pending' ? [el('p', {}, '보고를 읽고 있습니다. 몇 초 뒤 정리됩니다.')] : []),
      ...(c.by === 'failed' ? [el('p', { class: 'warn' }, '요약하지 못했습니다. 답할 것이 있는지 원문에서 확인해 주세요.')] : []),
      ...(c.origin.some((r) => r.raw) ? [el('p', { class: 'warn' }, `앞 보고를 요약하지 못했습니다. ${c.maybe ? `이런 물음이 있었을 수 있습니다: 「${c.maybe}」. ` : ''}답할 것이 있는지 아래 「요약하지 못한 앞 보고」에서 확인해 주세요.`)] : []),
      ...(c.plans.length ? [el('section', { class: 'plan' }, el('h3', {}, '답을 기다리지 않고 하겠다고 한 일'), ...c.plans.map((p) => el('p', {}, `“${plain(p)}”`)))] : []),
      ...(picker ? [picker.list] : c.items.length ? [el('ol', { class: 'items' }, ...c.items.map((i) => this.#item(c, i, pick, marks, attach)))] : []),
      ...(facts.length ? [el('ul', { class: 'facts' }, ...facts)] : []),
      back ? el('p', { class: 'bar' }, el('button', { type: 'button', class: 'go', onclick: () => this.#sure() && back() }, '이어서 되살리기'), open)
        : picker ? picker.out
        : window ? el('p', { class: 'bar' }, open ?? go, el('span', {}, onPhone ? '이 창은 맥에서 직접 골라 주세요. 폰에서는 터미널을 보기만 합니다.' : '이 창은 터미널에서 직접 골라 주세요.'))
        : el('section', { class: 'out' }, text, lead, el('p', { class: 'bar' }, picture, file, go, onPhone ? null : open, again, this.#halt, note)),
      ...(c.put ? [el('p', { class: 'bar quiet' }, el('span', {}, `「${c.put}」로 치운 카드입니다.`), el('button', { type: 'button', onclick: () => this.#put(c, null) }, '되돌리기'))]
        : (c.items.length || c.seen.length || c.unread) && c.key && !window ? [el('p', { class: 'bar quiet' }, el('span', {}, '이 카드 치우기'), ...['이미 처리함', '물음이 아님'].map((w) => el('button', { type: 'button', onclick: () => this.#put(c, w) }, w)))] : []),
      ...(c.report ? [el('section', { class: 'body said' }, el('h3', {}, '보고 원문'), markdown(c.report))] : []),
      ...c.origin.map((r) => el('section', { class: 'body' }, el('h3', {}, `${origin(r)} · ${kst(r.at)}`), markdown(r.text))),
      ...(c.order ? [el('section', { class: 'body said' }, el('h3', {}, `마지막 지시 · ${kst(c.orderAt)}`), markdown(c.order))] : []),
    );
    this.#seat();
    if (!d) return void sync();
    const moved = settled(c) && !d.going && idsOf(d.items) !== idsOf(c.items) ? carry(d.items, c.items, d.text) : { text: d.text, lost: [] };
    text.value = moved.text;
    if (d.going) label(); else sync();
    if (moved.lost.length) this.#say(`사라진 물음에 쓰신 답은 뺐습니다: ${moved.lost.join(' / ')}`);
  }
  /** 선택지 창. 고르신 것은 적어 두기만 하고, 보내실 때 한꺼번에 창에 넣는다 */
  #picker(c: Card, open: HTMLElement | null, attach: Attach): { list: HTMLElement; out: HTMLElement } {
    const key = keyOf(c), ask = c.key.slice('window:'.length), had = picks.get(ask), mine: Choice[] = c.items.map((_, n) => had?.[n] ?? { at: [], text: '' });
    const go = el('button', { class: 'go', type: 'button' }, onPhone ? '고른 것 보내기' : '고른 것 보내기 ⌘⏎'), note = this.#note = el('span', { role: 'status' });
    const rows = c.items.map((i, n) => {
      const p = mine[n], [head, ...rest] = i.ask.split('\n'), free = el('input', { type: 'text', placeholder: '직접 쓰기', 'aria-label': `「${i.ask}」에 직접 쓰기` });
      const show = () => { bs.forEach((b, k) => b.setAttribute('aria-pressed', String(p.at.includes(k)))); if (free.value !== p.text) free.value = p.text; };
      const keep = () => { show(); picks.set(ask, mine); label(); };
      const turn = (k: number) => { if (free.readOnly) return; const on = p.at.includes(k); if (i.multi) p.at = on ? p.at.filter((x) => x !== k) : [...p.at, k]; else [p.at, p.text] = [on ? [] : [k], '']; keep(); };
      // 하나만 고르는 물음은 쓰신 글이 곧 답이다
      const write = () => { p.text = free.value.replace(LINES, ' '); if (!i.multi && p.text.trim()) p.at = []; keep(); };
      const bs = i.options.map((o, k) => el('button', { type: 'button', onclick: () => turn(k) }, el('b', {}, `${k + 1}. ${o}`), i.about?.[k] ? el('small', {}, i.about[k]) : null));
      free.addEventListener('input', write);
      attach(free, write);
      show();
      return { bs, free, el: el('li', {}, el('p', { class: 'q' }, kindTag(i.kind), head), rest.some((l) => l.trim()) && el('p', { class: 'asked' }, rest.join('\n').trim()), i.multi && el('p', { class: 'src' }, '여러 개를 고르실 수 있습니다.'), el('div', { class: 'picks tall' }, ...bs, free)) };
    });
    const label = this.#label = () => {
      const busy = this.#busy.has(key), left = mine.filter(blank).length;
      go.disabled = busy || left > 0;
      for (const r of rows) r.free.readOnly = busy;
      note.textContent = busy ? '창에 넣는 중입니다…' : left && left < mine.length ? `아직 고르지 않으신 물음이 ${left}개 있습니다.` : '';
    };
    label();
    go.addEventListener('click', () => {
      if (go.disabled || !this.#sure()) return;
      if (this.#next) return this.#changed(GONE);
      void this.#deliver(this.#card!, 'pick', { n: crypto.randomUUID(), term: c.terminal, sid: c.sid, ask, picks: mine }, (r) => { if (r.how === 'sent') picks.drop(ask); });
    });
    this.digit = (d) => {
      const on = rows.findIndex((r) => r.el.contains(document.activeElement)), n = on >= 0 ? on : Math.max(0, mine.findIndex(blank)), b = rows[n].bs[d - 1];
      if (!b) return false;
      b.focus();
      b.click();
      // 하나만 고르는 물음이면 진짜 창처럼 다음 물음으로 간다
      if (!c.items[n].multi && !blank(mine[n])) { const next = mine.findIndex(blank); (next < 0 ? go : rows[next].bs[0]).focus(); }
      return true;
    };
    return { list: el('ol', { class: 'items' }, ...rows.map((r) => r.el)), out: el('section', { class: 'out low' }, el('p', { class: 'bar' }, go, onPhone ? null : open, note)) };
  }
  #item(c: Card, i: Item, pick: (i: Item, v: string, but?: Node) => void, marks: Mark[], attach: Attach): HTMLElement {
    const free = el('input', { type: 'text', placeholder: '직접 쓰기', 'aria-label': `「${i.ask}」에 직접 쓰기` }), set = choices(i), window = c.by === 'window';
    const from = c.origin.find((r) => r.at === i.at), where = !i.left ? `${onPhone ? '위' : '아래'} 보고를` : from ? `아래 「${origin(from)}」를` : '터미널에서 그때의 보고를';
    const bs = set.map((x) => el('button', { type: 'button', onclick: (e: Event) => pick(i, (e.currentTarget as Element).getAttribute('aria-pressed') === 'true' ? '' : say(i, x)) }, x));
    marks.push((said, but) => {
      const now = said.get(i.id)?.split('\n')[0] ?? '', at = set.findIndex((x) => say(i, x) === now);
      bs.forEach((b, j) => b.setAttribute('aria-pressed', String(j === at)));
      if (but !== free) free.value = at < 0 ? now : '';
    });
    const write = () => pick(i, free.value.replace(LINES, ' '), free);
    free.addEventListener('input', write);
    attach(free, write);
    const facts = [
      ...i.notes.map((t) => el('li', {}, window ? t : `알아 둘 것: “${t}”`)),
      i.recommend && el('li', {}, `세션의 추천: “${plain(i.recommend)}”`),
      i.deadline && el('li', { class: i.deadline <= today() ? 'warn' : '' }, due(i.deadline)),
      i.left ? el('li', {}, `${kst(i.at)}에 물었고, 아직 정하지 않으신 것으로 보입니다.`) : i.at && c.at - i.at > 60_000 && el('li', {}, `${kst(i.at)} 보고에서 처음 물은 것입니다.`),
      i.dropped && el('li', {}, `세션이 낸 선택지를 원문에서 다 찾지 못해 단추로 만들지 않았습니다. ${where} 보고 골라 주세요.`),
    ].filter((x): x is HTMLLIElement => !!x);
    return el('li', {},
      el('p', { class: 'q' }, kindTag(i.kind), c.items.length > 1 && i.no && `${i.no}. `, i.ask),
      !window && plain(i.quote) !== i.ask && i.verified && el('p', { class: 'src' }, `“${plain(i.quote)}”`),
      i.vague && el('p', { class: 'warn' }, `${i.verified ? '세션이 똑똑히 물은 문장은 아닙니다' : '이 물음과 같은 문장을 원문에서 찾지 못했습니다'}. ${where} 보고 답해 주세요.`),
      facts.length > 0 && el('ul', { class: 'facts' }, ...facts),
      window ? el('ul', { class: 'opts' }, ...i.options.map((o) => el('li', {}, o))) : el('div', { class: 'picks' }, ...bs, free));
  }

  /** 다시 읽히기 전에 보내던 것이 있으면 같은 번호로 이어 묻는다 */
  resume(all: Card[]): void {
    for (const [key, d] of drafts.all()) {
      const c = d.going && all.find((x) => keyOf(x) === key);
      if (!c || this.#busy.has(key)) continue;
      if (Date.now() - d.t < STALE) { void this.#send(c, d.text, d.going); continue; }
      drafts.set(key, { text: d.text, items: d.items });
      this.#hooks.note(`「${c.name}」에 보내다 끊긴 글이 남아 있습니다. 이미 갔는지 대화에서 확인하신 뒤 보내거나 지워 주세요.`);
    }
  }
  async #send(c: Card, text: string, old?: Going): Promise<void> {
    const key = keyOf(c), d = drafts.get(key), items = d && (old || !settled(c)) ? d.items : c.items;
    // 새 보고를 읽는 동안에는 카드의 물음이 비어 있다. 쓰실 때 보신 물음을 적어 보내야, 그사이 달라진 일의 허락이 나가지 않게 서버가 막는다
    const going = old ?? { n: crypto.randomUUID(), term: c.terminal, sid: c.sid, ids: answers(c.by === 'pending' ? items : c.items, text) };
    drafts.set(key, { text, items, going });
    // 나간 글이 칸에 남아 있으면 두 번 보내시게 된다. 받았는지 모르는 때(left·unknown)의 까닭은 카드 소식에 실려 온다
    await this.#deliver(c, 'send', { ...going, text }, (r) => (r.how === 'refused' ? drafts.set(key, { text, items }) : drafts.drop(key)));
  }
  /** 보내고, 결과대로 done 이 적어 둔 것을 고친 뒤에 다시 그린다 */
  async #deliver(c: Card, what: 'send' | 'pick', body: { n: string; term: string; sid: string } & Record<string, unknown>, done: (r: Sent) => void): Promise<void> {
    const key = keyOf(c), here = () => !!this.#card && keyOf(this.#card) === key;
    this.#busy.set(key, null);
    if (here()) this.#label();
    const r = await deliver(what, body, () => { if (onPhone && here()) this.#note.textContent = '맥과 끊겼습니다. 이어지면 한 번만 보냅니다.'; }), later = this.#busy.get(key) ?? null;
    this.#busy.delete(key);
    done(r);
    if (r.how === 'refused') {
      if (!here()) return this.#hooks.note(`「${c.name}」에 보내지 못했습니다: ${r.why}`);
      if (later) this.show(later);
      this.#label();
      this.#note.textContent = r.why;
      return;
    }
    if (here()) { [this.#card, this.#drawn] = [null, '']; this.show(later ?? c); }
    this.#hooks.sent(c, r);
  }
  async #put(c: Card, why: string | null): Promise<void> {
    const r = await post('put', { id: c.id, key: c.key, why, ids: c.items.flatMap(called), seen: c.seen, stuck: !!c.stuck });
    if (r.error) return this.#say(r.error);
    // 물음이 없는 카드에 쓰시던 글은 답이 아니라 새로 시키실 말이다
    if (why && c.items.length) drafts.drop(keyOf(c));
  }
  async #toOrca(c: Card, text: string): Promise<string> {
    const copied = !text || await navigator.clipboard.writeText(text).then(() => true, () => false);
    if (!copied) return '복사하지 못했습니다.';
    const r = await post<{ open: boolean }>('orca', { pid: c.pid });
    return `${text ? '복사했습니다. ' : ''}${r.open ? (text ? '오르카에서 붙여넣어 주세요.' : '오르카에서 열었습니다.') : `오르카에서 열지 못했습니다${r.error ? `(${r.error})` : ''}.`}`;
  }
}

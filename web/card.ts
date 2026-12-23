// 카드 한 장: 세션이 무엇을 묻는지, 원문은 무엇인지, 답을 고르고 보내는 자리.
// 단추는 답 칸을 채우기만 한다. 나가는 것은 은석님이 「보내기」를 누르신 때뿐이다.
import type { Card } from '../src/cards.ts';
import type { Item } from '../src/check.ts';
import type { Sent } from '../src/send.ts';
import { HOLD, LEAD, needsLead } from '../src/words.ts';
import { before, due, el, isOutside, kst, link, markdown, post, today } from './dom.ts';

type Draft = { pick: Record<string, string>; edited: string | null };
/** 묻고 이만큼 지난 승인은 그사이 상황이 달라졌을 수 있다 */
const OLD = 3600_000;
const plain = (s: string) => s.replace(/\*\*|`/g, '');
const NO = ['보류', '하지 않음', '지금은 못 함'];

/** 뜻이 분명하지 않은 물음에는 허락 단추를 주지 않는다. 한 번 눌러 엉뚱한 것을 허락하는 일을 막는다 */
export const choices = (i: Item): string[] => [...new Set(i.kind === '손' ? ['했음', '지금은 못 함'] : i.vague ? ['보류']
  : [...(i.recommend ? ['추천대로'] : []), ...i.options, ...(i.options.length || i.dropped || i.recommend ? [] : ['진행', '하지 않음']), '보류'])];
const say = (i: Item, v: string) => (v === '추천대로' ? `추천대로 (${plain(i.recommend)})` : v === '보류' ? '보류. 진행하지 말고 기다려 주세요.' : v);
/** 세션에 돌려줄 답. 풀어 쓴 말이 아니라 세션이 물은 문장을 그대로 붙여, 무엇에 대한 답인지 어긋나지 않게 한다 */
export function compose(items: Item[], pick: Record<string, string>, now = Date.now()): string {
  const of = (i: Item) => pick[i.id]?.trim() ?? '', asked = (i: Item) => plain(i.verified ? i.said : i.ask), no = (n: number) => (items.length > 1 ? `${n + 1}. ` : '');
  if (!items.some(of)) return '';
  const done = items.flatMap((i, n) => (of(i) ? [`${no(n)}「${asked(i)}」 → ${say(i, of(i))}`] : [])), rest = items.flatMap((i, n) => (of(i) ? [] : [`${n + 1}. 「${asked(i)}」`]));
  const old = items.filter((i) => i.kind === '승인' && of(i) && !NO.includes(of(i)) && i.at && now - i.at > OLD);
  return [
    ...done,
    ...(old.length ? ['', `이 물음은 ${kst(Math.min(...old.map((i) => i.at)))}에 하신 것입니다. 실행하기 전에 그사이 바뀐 것이 없는지 확인하고, 달라졌으면 멈추고 알려 주세요.`] : []),
    // 고르지 않은 것을 조용히 빼면 「전부 승인」으로 읽힐 수 있다
    ...(rest.length ? ['', HOLD, ...rest] : []),
  ].join('\n');
}

const KEEP = 'drafts';
const drafts: Record<string, Draft> = JSON.parse(sessionStorage.getItem(KEEP) ?? '{}');
const save = () => sessionStorage.setItem(KEEP, JSON.stringify(drafts));

export type CardHooks = {
  /** 그 세션의 터미널로 간다 */
  open(term: string): void;
  note(text: string): void;
  /** 답이 접수되었을 때 */
  sent?(c: Card): void;
};
export const mine = (c: Card) => c.lane === '답할 것' || c.lane === '손이 필요한 것';
export const kindTag = (k: string) => el('span', { class: `tag ${k}` }, k === '손' ? '직접' : k);

export class CardView {
  readonly el = el('article', { class: 'card', tabindex: '-1' });
  #hooks: CardHooks;
  #card: Card | null = null;
  #drawn = '';
  #sending = false;
  /** 보내는 동안 온 소식. 결과를 알고 나서 그린다 */
  #later: [Card | null, boolean] | null = null;
  #banner = el('p', { class: 'fresh', role: 'status', hidden: true });
  #meta = el('p', { class: 'meta' });
  constructor(hooks: CardHooks) {
    this.#hooks = hooks;
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.metaKey && !e.isComposing) { e.preventDefault(); this.el.querySelector<HTMLButtonElement>('.go')?.click(); } });
  }
  get card(): Card | null { return this.#card; }
  /** 시각만 흐른 것은 다시 그리지 않는다 */
  #keyOf = (c: Card) => JSON.stringify([c.id, c.lane, c.by, c.title, c.key, c.put, c.sent, c.stuck, c.done, c.running, c.report, c.items]);
  /** 글자를 치는 중인가. 이때 다시 그리면 조합하던 한글과 초점을 잃는다 */
  #typing = () => /^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName ?? '') && this.el.contains(document.activeElement);
  /** 고르거나 쓴 것이 있는가 */
  #begun(): boolean {
    const d = this.#card && drafts[this.#card.id];
    return this.#typing() || (!!d && (!!d.edited || Object.values(d.pick).some(Boolean)));
  }
  /** lost: 목록을 제대로 읽었는데 이 세션이 없다 */
  show(c: Card | null, lost = false): void {
    if (this.#sending) { this.#later = [c, lost]; return; }
    if (!c) {
      if (this.#card && lost && this.#begun()) return this.#say('이 세션은 목록에서 빠졌습니다. 닫혔을 수 있습니다. 쓰시던 글은 그대로 두었습니다.');
      this.#card = null;
      this.#drawn = '';
      return this.el.replaceChildren(el('p', { class: 'empty' }, '지금 답하실 것이 없습니다.'));
    }
    const key = this.#keyOf(c);
    if (key === this.#drawn) { this.#card = c; this.#time(); return; }
    if (this.#card?.id === c.id && this.#begun()) {
      const ids = (x: Card) => x.items.map((i) => i.id).join();
      if (ids(this.#card) !== ids(c)) return this.#say('그사이 새 보고가 와서 물음이 바뀌었습니다. 쓰시던 글은 그대로입니다.', '새로 보기', () => { this.#card = null; this.show(c); });
      if (this.#typing()) { this.#card = c; this.#time(); return; }
    }
    const top = this.#card?.id === c.id ? this.el.scrollTop : 0;
    this.#card = c;
    this.#drawn = key;
    this.#draw(c);
    this.el.scrollTop = top;
  }
  #say(text: string, button = '', act?: () => void): void {
    this.#banner.hidden = false;
    this.#banner.replaceChildren(text, ...(button ? [' ', el('button', { type: 'button', onclick: act }, button)] : []));
  }
  #time(): void {
    const c = this.#card!;
    this.#meta.textContent = [c.name !== c.title && `세션 「${c.name}」`, c.folder, c.at && `${kst(c.at)} (${before(c.at)})`, c.working && '지금 일하는 중', !c.terminal && '오르카에서 연 세션'].filter(Boolean).join(' · ');
  }

  #draw(c: Card): void {
    const d = drafts[c.id] ??= { pick: {}, edited: null }, window = c.by === 'window' || (c.by === 'none' && c.lane === '손이 필요한 것' && !c.stuck && !c.items.length);
    // 사라진 물음에 골라 둔 답이 새 물음에 붙지 않게 버린다
    for (const k of Object.keys(d.pick)) if (!c.items.some((i) => i.id === k)) delete d.pick[k];
    this.#banner = el('p', { class: 'fresh', role: 'status', hidden: true });
    this.#time();
    const text = el('textarea', { 'aria-label': '보낼 글', rows: '3', placeholder: c.items.length ? '위에서 고르시면 여기에 답이 만들어집니다. 바로 쓰셔도 됩니다.' : '이 세션에 하실 말을 쓰세요.' });
    const go = el('button', { class: 'go', type: 'button' }), note = el('span', { role: 'status' }), lead = el('p', { class: 'src lead', hidden: true }, `여러 줄이라 맨 앞에 「${LEAD.trim()}」 한 줄을 붙여 보냅니다. 없으면 Claude 가 남의 글로 읽습니다.`);
    const sync = () => { text.value = d.edited ?? compose(c.items, d.pick); label(); save(); };
    /** 답을 고른다. 손으로 덧붙여 두신 줄은 새로 짠 답 아래에 남긴다 */
    const pick = (i: Item, v: string) => {
      const was = compose(c.items, d.pick).split('\n'), more = (d.edited ?? '').split('\n').filter((l) => l.trim() && !was.includes(l));
      d.pick[i.id] = v;
      d.edited = more.length ? [compose(c.items, d.pick), ...more].filter(Boolean).join('\n') : null;
      sync();
    };
    const label = () => {
      const some = !!text.value.trim();
      lead.hidden = !c.terminal || !needsLead(text.value.trim());
      go.textContent = c.terminal ? '보내기 ⌘⏎' : some ? '답 복사하고 오르카에서 열기' : '오르카에서 열기';
      go.disabled = this.#sending || (!!c.terminal && !some);
    };
    text.addEventListener('input', () => { d.edited = text.value || null; label(); save(); });
    go.addEventListener('click', async () => {
      if (go.disabled) return;
      const body = text.value.trim();
      if (!c.terminal) { note.textContent = await this.#toOrca(c, body); return; }
      // 손으로 쓰신 글은 카드의 물음 전부에 대한 답으로 본다. 「아직 답하지 않았습니다」가 남아 있으면 고르신 것만이다
      const ids = (d.edited && !body.includes(HOLD) ? c.items : c.items.filter((i) => d.pick[i.id]?.trim())).map((i) => i.id);
      this.#sending = true;
      label();
      note.textContent = '보내는 중입니다…';
      const r = await post<Sent>('send', { term: c.terminal, sid: c.sid, ids, text: body });
      const later = this.#later;
      [this.#sending, this.#later] = [false, null];
      label();
      if (!r.how || r.how === 'refused') { note.textContent = r.why || r.error || '보내지 못했습니다.'; if (later) this.show(...later); return; }
      // 나간 글이 칸에 남아 있으면 두 번 보내시게 된다. 반드시 새로 그린다. 받았는지 모르는 때(left·unknown)의 까닭은 카드 소식에 실려 온다
      delete drafts[c.id];
      save();
      [this.#card, this.#drawn] = [null, ''];
      this.show(...(later ?? [c, false] as const));
      if (r.how === 'sent') this.#hooks.sent?.(c); else this.#hooks.note(r.why);
    });
    const open = c.terminal ? el('button', { type: 'button', onclick: () => this.#hooks.open(c.terminal) }, window ? '터미널에서 고르기' : '터미널 보기') : null;
    const again = c.stuck && c.terminal && !c.items.length ? el('button', { type: 'button', onclick: () => { d.edited = '끊긴 곳부터 이어서 해 주세요.'; sync(); text.focus(); } }, '이어서 해 달라고 쓰기') : null;
    const facts = [c.done && el('li', {}, `끝난 것: ${c.done}`), c.running && el('li', {}, `도는 중: ${c.running}`)].filter(Boolean) as Node[];
    this.el.replaceChildren(
      this.#banner, el('h2', {}, c.title), this.#meta,
      ...(isOutside(c.link) ? [el('p', { class: 'meta' }, link(c.link, '처음 요청 열기'))] : []),
      ...(c.stuck ? [el('p', { class: 'warn' }, `세션이 멈춰 있습니다: ${c.stuck.split('\n')[0]}`)] : []),
      ...(c.sent ? [el('p', { class: c.sent.how === 'sent' ? 'meta' : 'warn' }, c.sent.how === 'sent' ? `${kst(c.sent.t)}에 답을 보냈습니다. 하던 일을 마치면 읽습니다.` : c.sent.why)] : []),
      ...(c.lane === '묵은 물음' ? [el('p', { class: 'warn' }, `${before(c.at)}에 물은 것입니다. 그사이 다른 세션에서 처리됐을 수 있으니 세션에 먼저 확인해 주세요.`)] : []),
      ...(c.after ? [el('p', { class: 'src' }, `이 물음 뒤에 보고가 ${c.after}번 더 있었습니다. 그사이 상황이 달라졌을 수 있습니다.`)] : []),
      ...(c.unread ? [el('p', { class: 'warn' }, `보고가 많아 앞쪽 ${c.unread}개는 읽지 못했습니다. 그 안의 물음은 여기에 없습니다.`)] : []),
      ...(c.by === 'pending' ? [el('p', {}, '보고를 읽고 있습니다. 몇 초 뒤 정리됩니다.')] : []),
      ...(c.by === 'failed' ? [el('p', { class: 'warn' }, '요약하지 못했습니다. 답할 것이 있는지 원문에서 확인해 주세요.')] : []),
      ...(c.plans.length ? [el('section', { class: 'plan' }, el('h3', {}, '답을 기다리지 않고 하겠다고 한 일'), ...c.plans.map((p) => el('p', {}, `“${plain(p)}”`)))] : []),
      ...(c.items.length ? [el('ol', { class: 'items' }, ...c.items.map((i, n) => this.#item(c, i, n, d, pick)))] : []),
      ...(facts.length ? [el('ul', { class: 'facts' }, ...facts)] : []),
      window ? el('p', { class: 'bar' }, open ?? go, el('span', {}, '이 창은 터미널에서 직접 골라 주세요.'))
        : el('section', { class: 'out' }, text, lead, el('p', { class: 'bar' }, go, open, again, note)),
      ...(c.put ? [el('p', { class: 'bar quiet' }, el('span', {}, `「${c.put}」로 치운 카드입니다.`), el('button', { type: 'button', onclick: () => this.#put(c, null) }, '되돌리기'))]
        : c.items.length && c.key && !window ? [el('p', { class: 'bar quiet' }, el('span', {}, '이 카드 치우기'), ...['이미 처리함', '물음이 아님'].map((w) => el('button', { type: 'button', onclick: () => this.#put(c, w) }, w)))] : []),
      ...(c.report ? [el('section', { class: 'body' }, el('h3', {}, '보고 원문'), markdown(c.report))] : []),
      ...(c.order ? [el('section', { class: 'body' }, el('h3', {}, `은석님의 마지막 지시 · ${kst(c.orderAt)}`), markdown(c.order))] : []),
    );
    sync();
  }
  #item(c: Card, i: Item, n: number, d: Draft, pick: (i: Item, v: string) => void): HTMLElement {
    const free = el('input', { type: 'text', placeholder: '직접 쓰기', 'aria-label': `${n + 1}번 직접 쓰기` }), set = choices(i), now = () => d.pick[i.id] ?? '';
    const bs = set.map((x) => el('button', { type: 'button', onclick: () => { pick(i, now() === x ? '' : x); free.value = ''; mark(); } }, x));
    const mark = () => bs.forEach((b, j) => b.setAttribute('aria-pressed', String(now() === set[j])));
    free.addEventListener('input', () => { pick(i, free.value); mark(); });
    if (now() && !set.includes(now())) free.value = now();
    mark();
    const window = c.by === 'window', facts = [
      ...i.notes.map((t) => el('li', {}, window ? t : `알아 둘 것: “${t}”`)),
      i.recommend && el('li', {}, `세션의 추천: “${plain(i.recommend)}”`),
      i.deadline && el('li', { class: i.deadline <= today() ? 'warn' : '' }, due(i.deadline)),
      i.left ? el('li', {}, `${kst(i.at)}에 답을 미루신 물음입니다.`) : i.at && c.at - i.at > 60_000 && el('li', {}, `${kst(i.at)} 보고에서 처음 물은 것입니다.`),
      i.dropped && el('li', {}, '세션이 낸 선택지를 원문에서 다 찾지 못해 단추로 만들지 않았습니다. 아래 보고를 보고 골라 주세요.'),
    ].filter((x): x is HTMLLIElement => !!x);
    return el('li', {},
      el('p', { class: 'q' }, kindTag(i.kind), c.items.length > 1 && `${n + 1}. `, i.ask),
      !window && plain(i.quote) !== i.ask && i.verified && el('p', { class: 'src' }, `“${plain(i.quote)}”`),
      i.vague && el('p', { class: 'warn' }, i.verified ? '세션이 똑똑히 물은 문장은 아닙니다. 아래 보고를 보고 답해 주세요.' : '이 물음과 같은 문장을 원문에서 찾지 못했습니다. 아래 보고로 확인해 주세요.'),
      facts.length > 0 && el('ul', { class: 'facts' }, ...facts),
      window ? el('ul', { class: 'opts' }, ...i.options.map((o) => el('li', {}, o))) : el('div', { class: 'picks' }, ...bs, free));
  }
  async #put(c: Card, why: string | null): Promise<void> {
    const r = await post('put', { id: c.id, key: c.key, why });
    if (r.error) return this.#say(r.error);
    if (why) { delete drafts[c.id]; save(); }
  }
  async #toOrca(c: Card, text: string): Promise<string> {
    const copied = !text || await navigator.clipboard.writeText(text).then(() => true, () => false);
    if (!copied) return '복사하지 못했습니다.';
    const r = await post<{ open: boolean }>('orca', { pid: c.pid });
    return `${text ? '복사했습니다. ' : ''}${r.open ? (text ? '오르카에서 붙여넣어 주세요.' : '오르카에서 열었습니다.') : `오르카에서 열지 못했습니다${r.error ? `(${r.error})` : ''}.`}`;
  }
}

// 화면 전체: 왼쪽 세션 목록, 가운데 결재함이나 터미널, 단축키. 무엇이 어떤 상태인지는 서버가 정하고 여기는 보이기만 한다.
import type { Card } from '../src/cards.ts';
import type { Row } from '../src/hub.ts';
import { botHead, pressBot, sleeping } from './bots.ts';
import { CardView, entry, faceOf, keyOf, mine, REST, SHOWN } from './card.ts';
import { $, ago, el, fill, post } from './dom.ts';
import { drafts } from './draft.ts';
import { drag, moved } from './drag.ts';
import { finder } from './find.ts';
import { enter, request } from './key.ts';
import { ask, board, BOTS, broken, cardOf, groups, lost, MARK, nav, note, nothing, rowOf, S, shell, store, tabIds } from './model.ts';
import { heard, phones } from './pair.ts';
import { Panes } from './panes.ts';
import { sess } from './row.ts';
import { TalkView } from './talk.ts';
import { auto, autoLine, close, menu, moving, palette, rename, reopen, revive, reviveAll, reviving, shutting, sweep, theirs } from './windows.ts';
import { WebView } from './web.ts';
import { Wire } from './wire.ts';
import './app.css';

// 브라우저로 여셨으면 열쇠부터 받는다. 받지 못하면 붙어 보지 않고 그렇다고 알린다
const shut = await enter(!!shell);
if (shut) { fill($('asks'), el('p', { class: 'empty' }, shut)); await new Promise(() => {}); }

/** 지금 보는 탭. '' 이면 결재함 */
let tab = '';
/** 결재함에서 고른 카드(keyOf). 화면이 다시 읽혀도 쓰시던 카드로 돌아온다 */
let picked = store.get('picked', '');
/** 고른 카드 뒤로 답을 기다리는 카드들. 답하면 그 카드는 목록에서 자리를 옮기므로 미리 적어 둔다 */
let queue: string[] = [];
/** px: 터미널 글자 크기 · scale: 결재함과 카드의 배율 */
let px = store.get('px', 14), scale = store.get('scale', 1);
/** 터미널 위에 편 것. card 는 옆에 카드만, talk 은 대화 전체다 */
let drawer: '' | 'card' | 'talk' = '';
/** 세션을 대화로 보시는 중인가. 셸이나 결재함에 다녀오셔도 접으실 때까지 그대로다 */
let chat = store.get('chat', false);
/** 최근에 본 순서. Ctrl+Tab 이 이 차례로 넘긴다 */
let recent = store.get<string[]>('recent', []), cycling = -1;

const wire = new Wire();
const here = () => rowOf(panes.focus);
const files = {
  note,
  savePicture: async (p: Blob) => {
    const r = await request('/api/picture', { method: 'POST', headers: { 'content-type': p.type }, body: p }).then((x) => x.json() as Promise<{ path?: string; error?: string }>);
    if (!r.path) throw new Error(r.error ?? '저장하지 못했습니다');
    return r.path;
  },
  pathOf: (f: File) => shell?.pathOf?.(f) ?? '',
};

// ── 터미널 칸과 카드
const panes = new Panes(wire, {
  ...files,
  link: (url, at) => menu(at, [['열기', () => (shell ? shell.openExternal(url) : void window.open(url, '_blank', 'noopener'))], ['주소 복사', () => void navigator.clipboard.writeText(url).then(() => note('주소를 복사했습니다.'))]]),
}, {
  focused: () => { endFind(); typed = ''; place(); head(); side(); look(); if (drawer) drawDrawer(); follow(); },
  moved: () => cover(),
  resize: (t, path, at) => void post('resize', { tab: t, path, at }),
  revive: (term) => void revive(term),
  close: (term) => void close(term, true),
}, px);
/** 카드는 하나뿐이고 결재함과 터미널 옆을 오간다. 둘이면 한쪽에서 고치거나 보내신 글이 다른 쪽에 옛것으로 남아 또 나간다 */
const card = new CardView({
  ...files,
  open: (t) => { turn(''); goTerm(t); },
  sent: (c, r) => {
    const here = drawer === 'talk' && panes.focus === c.terminal;
    // 대화를 보고 계시면 하신 말씀이 거기에 바로 보인다
    if (r.how !== 'sent' || !here) note(r.how === 'sent' ? `「${c.name}」에 답을 보냈습니다.` : `「${c.name}」: ${r.why}`);
    if (r.how !== 'sent') return;
    if (here) { if (loose()) home(); talk.bottom(); void pull(); } else if (drawer === 'talk') return; else if (tab) { if (drawer && panes.focus === c.terminal) openDrawer(''); } else if (picked === keyOf(c) && mine(c)) next();
    wary(faceOf(c));
  },
  empty: () => (S.view.rows.length ? [el('p', { class: 'empty' }, '왼쪽에서 고르시면 그 세션의 보고가 보입니다.')]
    : [el('div', { class: 'empty' }, el('p', {}, '열린 세션이 없습니다.'), el('p', { class: 'bar' }, el('button', { type: 'button', class: 'go', onclick: () => void palette('claude') }, '새 Claude 세션'), el('button', { type: 'button', onclick: () => void palette('shell') }, '새 터미널')))]),
  revive: (t) => (broken(rowOf(t)) ? () => void revive(t) : null),
});
const dock = (id: string) => { if (card.el.parentElement?.id !== id) $(id).append(card.el); };
/** 세션이 브라우저로 보는 화면. 카드와 같은 자리라 하나만 편다 */
const web = new WebView($('web'), () => { if (web.term) openDrawer(''); head(); if (!web.term && tab) { home(); follow(); } });
const talk = new TalkView($('talk'), $('drawer'));
/** 연 칸에 초점을 준다. 터미널에 남아 있으면 바로 누르신 ⌘W 가 칸이 아니라 세션을 닫는다 */
const peek = () => { web.show(panes.focus); $('web').focus({ preventScroll: true }); };
const openWeb = () => { if (web.term) return web.close(); if (tab) peek(); };
$('stage').append(panes.el);
dock('ask-card');

// ── 보는 곳 옮기기
function go(id: string, focus = '', keep = false): void {
  endFind();
  tab = S.view.tabs.some((t) => t.id === id) ? id : '';
  if (!keep) { recent = [tab, ...recent.filter((x) => x !== tab)].slice(0, 40); store.set('recent', recent); }
  document.body.classList.toggle('inbox', !tab);
  panes.show(S.view.tabs.find((t) => t.id === tab) ?? null, focus);
  panes.label(S.view.rows);
  place();
  if (!tab) {
    lay('');
    dock('ask-card');
    // 답할 것이 아닌 카드를 보다 나가셨으면, 돌아오실 때는 답할 것부터 보인다
    const c = board().find((x) => keyOf(x) === picked), first = board().find(mine);
    if (first && c && !mine(c) && !drafts.get(picked)?.text) choose(keyOf(first));
    drawInbox();
    if (!card.typing) card.el.focus({ preventScroll: true });
  }
  side();
  head();
  look();
  if (drawer) drawDrawer();
  follow();
  if (drawer === 'talk') home();
}
/** 초점이 답 칸이나 대화에 있거나, 거기 있던 칸이 없어져 아무 데도 없다. 찾기 칸이나 터미널에 계시면 옮기지 않는다 */
const loose = () => { const a = document.activeElement; return !a || a === document.body || $('drawer').contains(a); };
/** 치시던 글이 아무 데도 들어가지 않게 한다. 초점만 떼면 커서가 칸에 남아 입력기가 맺은 글이 그리로 들어간다. 떠 있는 창에 쓰시는 중이면 그대로 둔다 */
const adrift = () => { if (document.querySelector('dialog[open]')) return; (document.activeElement as HTMLElement | null)?.blur(); getSelection()?.removeAllRanges(); };
/** 이어 쓰실 자리로 */
const home = () => { if (drawer !== 'talk') panes.enter(); else if (!card.focus()) $('drawer').focus({ preventScroll: true }); };
/** 다른 세션으로 옮기시면 그 세션의 웹 화면으로 바뀌고, 없으면 접는다. 대화로 보시던 중이면 그 세션의 대화를 편다 */
function follow(): void {
  if (web.term && web.term !== (tab && panes.focus)) { if (tab && here()?.web) web.show(panes.focus); else web.close(); }
  if (chat && tab && !drawer && !web.term && cardOf(panes.focus)) openDrawer('talk');
}
/** 다시 읽어도 보던 칸으로 돌아오게 주소에 적어 둔다 */
function place(): void { history.replaceState(null, '', tab ? `/s/${panes.focus}` : '/'); }
function goTerm(term: string): void { const r = rowOf(term); if (r) go(r.tab, term); }
function look(): void { wire.look(tab ? panes.terms : [], document.hasFocus() && !document.hidden); }
/** 막 연 터미널은 다음 소식에 실려 온다. 오는 대로 그리로 간다 */
let coming = '';
const come = (term: string | null | undefined) => { if (!term) return; if (rowOf(term)) goTerm(term); else coming = term; };
const folder = () => (tab ? here()?.folder : board().find((c) => keyOf(c) === picked)?.folder) ?? S.view.rows.at(-1)?.folder ?? '~';
async function open(run: 'shell' | 'claude', at = folder(), extra: object = {}): Promise<void> { come((await ask<{ term: string }>('new', { folder: at, run, ...extra }))?.term); }
Object.assign(nav, { term: goTerm, come, open: (run: 'shell' | 'claude', at?: string) => void open(run, at), theirs: () => void theirs(side), folder, web: () => (tab ? peek() : note('웹 화면은 세션을 여신 뒤에 보실 수 있습니다.')),
  // 카드에 쓰시다 여신 창이면 브라우저가 이미 쓰시던 칸으로 돌려놓았다
  back: () => { card.held &&= !!document.querySelector('dialog[open]'); if (tab && !card.el.contains(document.activeElement) && !$('web').contains(document.activeElement)) home(); renew(); },
  talk: () => (tab ? turn('talk') : note('대화는 세션을 여신 뒤에 보실 수 있습니다.')),
  hold: () => { card.held = card.typing; } });

// ── 왼쪽 목록
/** 줄(탭)이나 폴더를 끌어 놓은 뒤의 순서를 적는다. 화면에 보이는 차례 그대로 적어야 폴더 순서까지 뜻대로 된다 */
type Group = [folder: string, tabs: string[]];
function arrange(f: (all: Group[]) => Group[]): void {
  void ask('order', { tabs: f([...groups()].map(([k, rs]) => [k, [...new Set(rs.map((r) => r.tab))]])).flatMap(([, tabs]) => tabs) });
}
function grab(e: PointerEvent, tabId: string): void {
  const sec = (e.currentTarget as HTMLElement).closest('section')!;
  drag(e, [...sec.querySelectorAll<HTMLElement>('.sess')], (to, after) => {
    const t = to?.dataset.tab;
    if (t && t !== tabId) arrange((all) => all.map(([k, g]) => [k, g.includes(tabId) ? moved(g, tabId, t, after) : g]));
    side();
  });
}
function grabFolder(e: PointerEvent, name: string): void {
  if ((e.target as Element).closest('.plus')) return;
  drag(e, [...$('sessions').querySelectorAll<HTMLElement>('section[data-folder]')], (to, after) => {
    // 끄시는 사이에 목록이 바뀌어도 맞도록 차례가 아니라 이름으로 찾는다
    if (to && to.dataset.folder !== name) arrange((all) => { const a = all.find(([k]) => k === name), b = all.find(([k]) => k === to.dataset.folder); return a && b ? moved(all, a, b, after) : all; });
    side();
  });
}
const raise = () => (reviving ? '되살리는 중입니다' : el('button', { type: 'button', onclick: () => { void reviveAll(lost()).then(draw); draw(); } }, '모두 되살리기'));
const line = (r: Row): HTMLElement => sess(r, {
  'data-term': r.term, 'data-tab': r.tab, 'aria-current': String(!!tab && r.term === panes.focus), onclick: () => (r.bot ? pressBot(r) : goTerm(r.term)), ondblclick: () => rename(r.term), onpointerdown: r.bot ? undefined : (e: PointerEvent) => grab(e, r.tab),
}, S.view.rows.filter((x) => x.tab === r.tab).length > 1);
/** 왼쪽 목록이 마지막으로 짚은 칸 */
let pointed = '';
function side(): void {
  const now = tab ? panes.focus : '', byFolder = groups(), bots = byFolder.get(BOTS) ?? [], all = [...byFolder].filter(([f]) => f !== BOTS), short = (f: string) => f.split('/').at(-1)!, twin = (f: string) => all.some(([x]) => x !== f && short(x) === short(f));
  // 봇마다 줄은 하나다. 띄운 적이 없으면 꺼진 줄, 나눠 둔 칸이 있으면 첫 칸
  const top = el('section', { class: 'bots' }, botHead(), ...S.view.bots.map((b) => { const r = bots.find((x) => x.bot === b.name); return r ? line(r) : sleeping(b); }));
  fill($('sessions'), top, ...all.map(([name, rows]) => { const branch = S.view.branches[name]; return el('section', { 'data-folder': name },
    el('h2', { onpointerdown: (e: PointerEvent) => grabFolder(e, name) }, el('span', { title: name }, twin(name) ? name.split('/').slice(-2).join('/') : short(name)), branch && !/^(main|master)$/.test(branch) ? el('small', { title: `브랜치 ${branch}` }, branch) : null, el('button', { type: 'button', class: 'plus', 'data-key': `+${name}`, title: `${name} 에 새 터미널 (⌘T)`, onclick: () => void open('shell', name) }, '+')),
    ...rows.map(line)); }));
  // 단축키로 옮기시면 고른 줄이 목록 밖에 있을 수 있다. 보시는 칸이 바뀐 때만 따라간다
  if (now !== pointed) $('sessions').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  pointed = now;
  const n = board().filter(mine).length, cut = lost().length;
  $('inbox-count').textContent = n ? String(n) : '';
  $('to-inbox').setAttribute('aria-current', String(!tab));
  $('autos').hidden = !S.view.autos.length;
  fill($('autos'), ...S.view.autos.map((a) => { const { bad, text } = autoLine(a); return el('button', { type: 'button', class: bad ? 'warn' : '', 'data-key': a.id, title: a.why, onclick: () => auto(a.id) }, a.name, el('small', {}, text)); }));
  const there = board().filter((c) => !c.terminal).length;
  $('theirs').hidden = !there && !moving;
  $('theirs').replaceChildren(moving || `오르카에 세션 ${there}개 `, moving ? '' : el('button', { type: 'button', onclick: () => void theirs(side) }, '옮겨 오기'));
  $('lost').hidden = !cut;
  $('lost').replaceChildren(`끊긴 세션 ${cut}개 `, raise());
}

// ── 터미널 위 한 줄
function head(): void {
  const r = here(), c = r && cardOf(r.term);
  $('head').replaceChildren(...(r ? [
    el('button', { type: 'button', class: 'name', title: '이름 바꾸기 (⌘R)', onclick: () => rename(r.term) }, r.name),
    el('span', { class: 'where', title: r.folder }, [r.folder, S.view.branches[r.folder]].filter(Boolean).join(' · ')), el('span', { class: 'line' }, r.asks ? '' : r.line),
    r.web || web.term === r.term ? el('button', { type: 'button', class: 'tool web', 'aria-expanded': String(web.term === r.term), title: '이 세션이 브라우저로 보는 화면', onclick: openWeb }, '웹 화면') : null,
    c ? el('button', { type: 'button', class: 'tool', 'aria-expanded': String(drawer === 'talk'), title: '터미널 대신 나눈 대화를 글로 봅니다 (⇧⌘J)', onclick: () => turn(drawer === 'talk' ? '' : 'talk') }, '대화') : null,
    r.state === 'shell' && r.sid ? el('button', { type: 'button', class: 'more', onclick: () => void revive(r.term) }, '하던 대화 잇기')
      : c && (c.order || c.report || c.items.length) ? el('button', { type: 'button', class: `more${r.asks ? ' asks' : ''}`, 'aria-expanded': String(drawer === 'card'), onclick: () => turn(drawer === 'card' ? '' : 'card') }, r.asks ? `물음 ${r.asks} · ${r.line}` : '보고 보기', el('kbd', {}, '⌘J')) : null,
  ].filter((x): x is HTMLButtonElement | HTMLSpanElement => !!x) : []));
}
function drawDrawer(): void {
  const c = cardOf(panes.focus), box = $('drawer'), low = talk.low, at = document.activeElement, held = box.contains(at);
  // 고르는 창에는 답 칸이 없어 대화 자신에 계신다. 창이 닫히면 답 칸으로 모셔야 바로 치시는 글이 들어간다
  const waited = at === box && card.card?.by === 'window';
  if (c) {
    card.show(c);
    if (drawer !== 'talk') return;
    cover();
    if (talk.term !== c.terminal) void pull(); else if (low) talk.bottom();
    if (held && ((waited && c.by !== 'window') || !box.contains(document.activeElement))) home();
    return;
  }
  // 카드가 없는 터미널로 옮기셨는데 앞 세션의 카드가 남아 있으면, 지금 보는 터미널에 하는 말인 줄 아신다
  if (card.card?.terminal !== panes.focus) return openDrawer('', true);
  if (!card.begun) return S.error ? undefined : openDrawer('', true);
  card.show(null, { lost: S.ready && !S.error });
}
/** 지금 보이는 카드와 창 */
const facing = () => (tab && !drawer ? '' : faceOf(card.card));
/** 글자를 쓰는 칸인가. 터미널도 그렇다 */
const writes = (e: EventTarget | null) => /^(TEXTAREA|INPUT)$/.test((e as Element | null)?.tagName ?? '');
/** 이때까지는 누르신 숫자를 창의 선택으로 치지 않는다 */
let hush = 0;
/** 은석님이 여신 것이 아니라 소식으로 다른 카드나 창이 되었다. 앞의 것을 보고 누르신 숫자나 쓰시던 글의 숫자가 이 창의 답이 되면 안 된다 */
const wary = (was: string) => { if (facing() && facing() !== was) hush = Date.now() + 1000; };
/** 대화는 그 세션의 칸만 덮는다. 나눠 두신 옆 칸은 그대로 보인다 */
function cover(): void {
  const r = drawer === 'talk' ? panes.spot() : null, w = $('work').getBoundingClientRect(), at = r && { left: r.left - w.left, top: r.top - w.top, width: r.width, height: r.height };
  panes.veil(r ? panes.focus : '');
  for (const k of ['left', 'top', 'width', 'height'] as const) $('drawer').style[k] = at ? `${at[k]}px` : '';
}
/** 펴거나 접은 모양 */
function lay(to: typeof drawer): void {
  drawer = to;
  card.live = to === 'talk';
  [$('drawer').hidden, $('talk').hidden] = [!to, !card.live];
  $('drawer').classList.toggle('talking', card.live);
  if (!card.live) $('drawer').classList.remove('read');
  cover();
}
/** alone: 누르신 것이 아니라 볼 것이 없어져 저절로 접힌다 */
function openDrawer(to: typeof drawer, alone = false): void {
  endFind();
  // 답을 보내시면 쓰시던 칸이 먼저 없어져 초점이 아무 데도 없다. 대화가 저절로 접힌 것이면 치시던 글이 터미널로 이어지지 않게 초점을 두지 않는다
  const c = tab ? cardOf(panes.focus) : undefined, lost = alone && drawer === 'talk', held = drawer === 'talk' ? !alone : loose() || $('head').contains(document.activeElement);
  if (c && to) web.close();
  lay(c ? to : '');
  if (drawer) { dock('drawer'); card.show(c!); }
  if (drawer === 'card') card.el.focus({ preventScroll: true });
  else if (drawer) { typed = ''; home(); void pull(); }
  else if (to) note('이 칸에는 볼 보고가 없습니다.');
  else if (held) panes.enter(); else if (lost) adrift();
  head();
}
/** 은석님이 펴거나 접으신다 */
function turn(to: typeof drawer): void { store.set('chat', chat = to === 'talk'); openDrawer(to); }
/** 대화를 펴 둔 동안 새로 붙은 말을 받는다 */
let pulling = 0;
async function pull(): Promise<void> {
  clearTimeout(pulling);
  if (drawer !== 'talk' || document.hidden) return;
  const at = panes.focus;
  if (talk.term !== at) { $('drawer').classList.remove('read'); talk.open(at); }
  const first = await talk.pull();
  if (drawer !== 'talk' || at !== panes.focus) return;
  $('drawer').classList.toggle('read', talk.read);
  // 물음이 있으면 물음부터, 없으면 마지막 글의 첫머리부터 보인다
  if (first) { const c = cardOf(at); (c && mine(c) ? card.el.querySelector('h2') : talk.start)?.scrollIntoView({ block: 'start' }); }
  clearTimeout(pulling);
  pulling = window.setTimeout(() => void pull(), 2000);
}
/** 새로 뜬 세션의 터미널에 이미 치기 시작하셨으면, 대화로 보시던 중이라도 덮지 않는다. done: 마지막에 Enter 나 ⌃D 를 누르셨다. 셸을 스스로 끝내신 것일 수 있다 */
let typed = '', done = false;
// xterm 이 Enter 와 ⌃D 를 위로 올려 보내지 않아 내려가는 길에서 듣는다
$('stage').addEventListener('keydown', (e) => { if (/^(Shift|Control|Alt|Meta|CapsLock)$/.test(e.key)) return; typed = panes.focus; done = e.key === 'Enter' || (e.ctrlKey && e.code === 'KeyD'); }, true);
// 답 칸으로 옮겨 쓰시는 동안 닫힌 것은 스스로 끝내신 것이 아니다
addEventListener('focusin', (e) => { if (!$('stage').contains(e.target as Node)) done = false; });

// ── 결재함
const item = (c: Card) => entry(c, keyOf(c) === picked, () => pick(keyOf(c)));
const choose = (key: string) => { picked = key; store.set('picked', key); };
function drawInbox(o: { next?: boolean } = {}): void {
  const box = $('asks'), all = board(), of = (ls: string[]) => all.filter((c) => ls.includes(c.lane)), rest = of(REST), blind = lost().some((r) => r.sid), shut = !box.querySelector('details')?.open;
  let auto = o.next;
  // 쓰시던 글이 있으면 그 세션이 목록에서 빠져도 다른 카드로 바꾸지 않는다
  if (!all.some((c) => keyOf(c) === picked) && !(card.begun && card.card && keyOf(card.card) === picked)) { const c = all.find(mine); if (c || S.ready) choose(c ? keyOf(c) : ''); auto = true; }
  const asks = all.filter(mine).map(keyOf), i = asks.indexOf(picked);
  if (i >= 0) queue = [...asks.slice(i + 1), ...asks.slice(0, i)];
  fill(box,
    ...SHOWN.flatMap((l) => { const cs = of([l]); return cs.length ? [el('h2', {}, `${l} ${cs.length}`), ...cs.map(item)] : []; }),
    ...(of(SHOWN).length ? [] : [el('p', { class: 'empty' }, nothing(), S.ready && blind ? raise() : null)]),
    ...(rest.length ? [el('details', { open: !shut }, el('summary', { 'data-key': 'rest' }, REST.map((l) => [l, of([l]).length] as const).filter(([, n]) => n).map(([l, n]) => `${l} ${n}`).join(' · ')), ...rest.map(item))] : []));
  card.show(all.find((c) => keyOf(c) === picked) ?? null, { lost: S.ready && !S.error, next: auto });
}
function pick(key: string, o: { next?: boolean } = {}): void { endFind(); choose(key); drawInbox(o); card.el.scrollTop = 0; card.el.focus({ preventScroll: true }); }
/** 답한 뒤에는 다음 물음으로 */
function next(): void { const c = queue.map((k) => board().find((x) => keyOf(x) === k)).find((x) => x && mine(x)); if (c) pick(keyOf(c), { next: true }); }

// ── 화면에서 찾기
let finding: { input: HTMLInputElement; card: boolean; end(): void } | null = null;
/** 터미널이 아니라 결재함이나 카드를 보고 계신가. 찾기 칸에 계시면 찾고 계신 쪽이다 */
const reading = () => !tab || (finding?.input === document.activeElement ? finding!.card : drawer === 'talk' ? !$('stage').contains(document.activeElement) : $('drawer').contains(document.activeElement));
function endFind(): void { finding?.end(); }
function find(): void {
  const on = reading();
  if (finding?.card === on) return finding.input.select();
  endFind();
  const v = on ? finder(drawer === 'talk' ? $('drawer') : card.el) : panes.view();
  if (!v) return;
  const input = el('input', { type: 'text', placeholder: '화면에서 찾기', 'aria-label': '화면에서 찾기' }), none = el('span', { role: 'status', hidden: true }, '없습니다'), box = el('div', { class: 'find' }, input, none);
  /** 답을 쓰시다 찾으시면 닫은 뒤에 이어 쓰신다 */
  const from = on && card.typing ? document.activeElement as HTMLElement : null;
  card.held = !!from;
  const miss = (on: boolean) => { input.classList.toggle('none', on); none.hidden = !on; };
  finding = { input, card: on, end: () => { finding = null; card.held = false; box.remove(); v.endFind(); } };
  input.addEventListener('input', () => miss(false));
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.stopPropagation(); endFind(); if (from?.isConnected) from.focus({ preventScroll: true }); else if (on && drawer === 'talk') home(); else v.focus(); }
    if (e.key === 'Enter') miss(!v.find(input.value, e.shiftKey));
  });
  $(tab ? 'work' : 'inbox').append(box);
  input.focus();
}

// ── 단축키. 은석님 손에 익은 오르카 그대로다
const cmd = (e: KeyboardEvent, code: string, shift = false, alt = false) => e.metaKey && !e.ctrlKey && e.code === code && e.shiftKey === shift && e.altKey === alt;
const step = (by: number) => { const ids = tabIds(), i = ids.indexOf(tab); if (ids.length) go(ids[(i + by + ids.length) % ids.length]); };
const hop = (by: number) => { const gs = [...groups().values()], i = gs.findIndex((g) => g.some((r) => r.tab === tab)); if (gs.length) go(gs[(i + by + gs.length) % gs.length][0].tab); };
/** 보고 계신 쪽의 글자만 바꾼다. 0 이면 처음 크기로 */
const zoom = (by: number) => {
  if (reading()) { scale = by ? Math.min(2, Math.max(.8, Math.round((scale + by / 10) * 10) / 10)) : 1; store.set('scale', scale); return rescale(); }
  px = by ? Math.min(28, Math.max(9, px + by)) : 14;
  store.set('px', px);
  panes.zoom(px);
};
const rescale = () => document.body.style.setProperty('--scale', String(scale));
rescale();
const split = (dir: 'row' | 'col') => { if (tab) void open('shell', undefined, { near: panes.focus, dir }); };
const KEYS: [(e: KeyboardEvent) => boolean, () => void][] = [
  [(e) => cmd(e, 'KeyT'), () => void open('shell')], [(e) => cmd(e, 'KeyT', false, true), () => void open('claude')], [(e) => cmd(e, 'KeyT', true), () => void reopen()],
  [(e) => cmd(e, 'KeyD'), () => split('row')], [(e) => cmd(e, 'KeyD', true), () => split('col')],
  [(e) => cmd(e, 'BracketLeft'), () => panes.step(-1)], [(e) => cmd(e, 'BracketRight'), () => panes.step(1)],
  [(e) => cmd(e, 'BracketLeft', true), () => step(-1)], [(e) => cmd(e, 'BracketRight', true), () => step(1)],
  [(e) => cmd(e, 'ArrowUp', true), () => hop(-1)], [(e) => cmd(e, 'ArrowDown', true), () => hop(1)],
  [(e) => cmd(e, 'Enter', true), () => panes.enlarge()],
  // 결재함에서 ⌘W 는 창을 가린다. 세션은 하나도 닫히지 않는다
  [(e) => cmd(e, 'KeyW'), () => (tab ? void close(panes.focus) : shell?.hide())],
  [(e) => cmd(e, 'KeyR'), () => rename(panes.focus)], [(e) => cmd(e, 'KeyK'), () => void palette('all')], [(e) => cmd(e, 'KeyN'), () => void palette('shell')],
  [(e) => cmd(e, 'KeyB'), () => store.set('narrow', document.body.classList.toggle('narrow'))], [(e) => cmd(e, 'KeyF'), () => find()],
  [(e) => cmd(e, 'KeyI'), () => (tab ? go('') : recent.find((x) => x) && go(recent.find((x) => x)!))], [(e) => cmd(e, 'KeyJ'), () => (tab ? turn(drawer === 'card' ? '' : 'card') : undefined)], [(e) => cmd(e, 'KeyJ', true), () => (tab ? turn(drawer === 'talk' ? '' : 'talk') : undefined)],
  [(e) => cmd(e, 'Equal') || cmd(e, 'Equal', true), () => zoom(1)], [(e) => cmd(e, 'Minus'), () => zoom(-1)], [(e) => cmd(e, 'Digit0'), () => zoom(0)],
];
addEventListener('keydown', (e) => {
  const box = document.querySelector<HTMLDialogElement>('dialog[open]'), pop = document.querySelector('.menu');
  // 그대로 두면 터미널에도 들어가, 일하던 Claude 가 멈춘다
  if (e.key === 'Escape' && pop) { pop.remove(); e.preventDefault(); return e.stopImmediatePropagation(); }
  if (box) { if (cmd(e, 'KeyW')) box.close(); if (cmd(e, 'KeyW') || cmd(e, 'KeyR')) e.preventDefault(); return; }
  if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && $('web').contains(document.activeElement) && web.key(e.code)) { e.preventDefault(); return e.stopImmediatePropagation(); }
  const hit = KEYS.find(([on]) => on(e));
  // 앞의 것을 보고 이어 쓰시는 글이면 다 쓰실 때까지 숫자를 받지 않는다. 숫자를 다시 누르시는 것은 오래 막지 않는다
  const early = Date.now() < hush && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !writes(e.target);
  if (early) hush = Math.max(hush, Date.now() + (/^Digit/.test(e.code) ? 500 : 1500));
  const digit = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey ? /^Digit([1-9])$/.exec(e.code)?.[1] : undefined;
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'Tab') {
    const ids = ['', ...tabIds()], list = [...recent.filter((x) => ids.includes(x)), ...ids.filter((x) => !recent.includes(x))];
    cycling = ((cycling < 0 ? Math.max(0, list.indexOf(tab)) : cycling) + (e.shiftKey ? -1 : 1) + list.length) % list.length;
    go(list[cycling], '', true);
  } else if (digit) { const id = tabIds()[Number(digit) - 1]; if (id) go(id); }
  // 누르고 계시면 같은 키가 되풀이된다. 옮기기와 글자 크기만 되풀이한다
  else if (hit) { if (!e.repeat || /^(Bracket|Arrow|Equal|Minus)/.test(e.code)) hit[1](); }
  else if (!tab && !e.metaKey && !e.ctrlKey && !e.altKey && !writes(e.target) && /^(Arrow(Up|Down)|Key[JK])$/.test(e.code)) {
    const keys = [...$('asks').querySelectorAll<HTMLElement>('.entry')].filter((x) => x.checkVisibility({ contentVisibilityAuto: true })).map((x) => x.dataset.key!), to = keys[keys.indexOf(picked) + (/Down|J/.test(e.code) ? 1 : -1)];
    if (to) { pick(to); $('asks').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }); }
  } else if (early) { if (/^Digit/.test(e.code) && card.card?.by === 'window') note('방금 바뀐 창이라 누르신 숫자를 받지 않았습니다. 보시고 다시 눌러 주세요.'); }
  else if (/^Digit[1-9]$/.test(e.code) && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && (!tab || $('drawer').contains(e.target as Node)) && !writes(e.target)) {
    if (!card.digit(Number(e.code.slice(5)))) return;
  } else return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
const settle = () => { if (cycling >= 0) { cycling = -1; go(tab); } };
addEventListener('keyup', (e) => { if (e.key === 'Control') settle(); }, true);
addEventListener('blur', settle);
for (const ev of ['focus', 'blur'] as const) addEventListener(ev, look);
document.addEventListener('visibilitychange', () => { look(); void pull(); });
$('to-inbox').onclick = () => go('');
$('new-claude').onclick = () => void palette('claude');
$('new').onclick = () => void palette('shell');
$('closed').onclick = () => void palette('closed');
$('sweep').onclick = sweep;
$('phones').onclick = phones;

// 받는 칸 밖에 놓으신 파일은 브라우저가 이 화면 대신 열어 버린다
for (const ev of ['dragover', 'drop'] as const) addEventListener(ev, (e) => { if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return; e.preventDefault(); e.dataTransfer.dropEffect = 'none'; });

// ── 서버에서 온 소식
function alert(): void {
  const bad = S.view.error || S.error, why = !wire.up ? '서버와 끊겼습니다. 다시 붙는 중이며, 그동안 치신 글자는 들어가지 않습니다.' : bad ? `세션을 읽지 못했습니다. 아래는 마지막으로 읽은 것입니다. (${bad})` : '';
  $('alert').hidden = !why;
  $('alert').textContent = why;
  // 확인을 누르신 말은 사라졌다가 다시 생길 때까지 보이지 않는다
  const all = store.get<string[]>('noticed', []), seen = all.filter((x) => S.view.notice.includes(x)), left = S.view.notice.filter((x) => !seen.includes(x));
  if (wire.up && seen.length !== all.length) store.set('noticed', seen);
  $('notice').hidden = !left.length;
  $('notice').replaceChildren(...left.map((x) => el('p', {}, x, el('button', { type: 'button', onclick: () => { store.set('noticed', [...seen, x]); alert(); } }, '확인'))));
}
/** 주소가 터미널을 가리키면(알림을 누르심) 그 칸과 카드를 연다 */
function goPath(path: string, withCard = true): void {
  const term = /^\/s\/(term_[\w-]+)$/.exec(path)?.[1];
  if (!term || !rowOf(term)) return go(term ? tab : '');
  goTerm(term);
  if (withCard && rowOf(term)!.asks && !drawer) openDrawer('card');
}
let first = true;
function draw(): void {
  // 글을 쓰시거나 창을 보시던 중이 아니면 앞의 것을 보고 누르실 숫자가 없다
  const was = facing(), engaged = !first && (was.includes(' window:') || writes(document.activeElement));
  if (first) { first = false; goPath(location.pathname, false); shell?.onGoto((path) => goPath(path)); }
  else if (coming && rowOf(coming)) { const t = coming; coming = ''; goTerm(t); }
  else if (tab) {
    const t = S.view.tabs.find((x) => x.id === tab), gone = !rowOf(panes.focus), own = gone && (shutting.delete(panes.focus) || (typed === panes.focus && done));
    if (t) panes.show(t); else go(recent.slice(1).find((x) => S.view.tabs.some((y) => y.id === x)) ?? '');
    // 폰이나 다른 세션이 닫은 것이면, 쓰시던 글이 옮겨 간 칸의 세션으로 이어지지 않게 초점을 뗀다
    if (gone && !own) { adrift(); card.startle(); }
  }
  panes.label(S.view.rows);
  alert();
  side();
  head();
  if (!tab) drawInbox(); else if (drawer) drawDrawer(); else if (typed !== panes.focus) follow();
  if (engaged) wary(was);
  card.resume(board());
  renew();
}
// 누르고 계신 동안 온 소식은 떼신 뒤에 그린다. 그 사이에 새로 그리면 누르신 단추가 사라져 클릭이 오지 않는다
let pressed = false, late = false, lift = 0;
const letGo = () => { lift = window.setTimeout(() => { pressed = false; if (late) { late = false; draw(); } }); };
addEventListener('pointerdown', (e) => { if (e.button || e.ctrlKey) return; clearTimeout(lift); pressed = true; }, true);
for (const ev of ['pointerup', 'pointercancel', 'contextmenu', 'dragend'] as const) addEventListener(ev, letGo, true);
addEventListener('blur', letGo);
/** 화면 묶음이 바뀌면 스스로 다시 읽는다. 글을 쓰시는 중이거나 창이 떠 있으면 끝나기를 기다린다 */
let build = '', stale = false;
function renew(): void { if (stale && !pressed && !card.typing && !document.querySelector('dialog[open]')) location.reload(); }
card.el.addEventListener('focusout', () => setTimeout(renew));
wire.on = (e) => {
  if (e.ev === 'phone') return heard(e.phone);
  if (e.ev === 'hello') { stale = !!build && build !== e.build; build ||= e.build; return renew(); }
  if (e.ev === 'board') {
    for (const c of e.cards) S.cards.set(c.id, c);
    S.cards = new Map(e.order.map((id) => [id, S.cards.get(id)!]));
    [S.order, S.error, S.ready] = [e.order, e.error, true];
  } else { S.view = e.view; if (e.more) return; }
  if (first && e.ev === 'board') return; // 목록이 와야 어디를 보일지 안다
  if (pressed) late = true; else draw();
};
wire.state = alert;
document.body.classList.toggle('narrow', store.get('narrow', false));
// 「3분 전」 같은 말이 멈춰 있지 않게
setInterval(() => { if (!document.hidden && !pressed && !first) draw(); }, 30_000);

// 폰 화면: 결재함과 세션 목록, 세션 하나의 대화와 답 칸. 물음과 답의 규칙은 맥 화면과 같은 부품(card·draft·model)이 정한다.
import type { Row } from '../src/hub.ts';
import { bell, rejoin } from './bell.ts';
import { pressBot, sleeping } from './bots.ts';
import { CardView, entry, halt, mine, REST, SHOWN } from './card.ts';
import { $, el, fill } from './dom.ts';
import { request } from './key.ts';
import { ask, board, BOTS, broken, cardOf, groups, lost, MARK, nav, note, nothing, rowOf, S } from './model.ts';
import { face, sess } from './row.ts';
import { TalkView } from './talk.ts';
import { auto, autoLine, close, dialog, palette, rename, revive, reviveAll, reviving } from './windows.ts';
import { Wire } from './wire.ts';
import './phone.css';

type Me = { name: string; push: boolean; vapid: string };
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js').catch(() => {});

// ── 연결. 열쇠는 이 폰의 이 브라우저에만 있다
const gate = (...kids: (Node | null)[]) => { for (const id of ['home', 'tools', 'work', 'alert']) $(id).hidden = true; $('gate').hidden = false; $('gate').replaceChildren(...kids.filter((x): x is Node => !!x)); };
const how = () => el('p', {}, '맥의 ADE 왼쪽 아래 「폰」에서 QR 을 띄우고, 이 폰의 카메라로 찍어 주세요.');
/** 끊으신 기기인지 묻는다. 신호가 없어 모르면 null */
const me = (): Promise<Me | false | null> => request('/api/me', { signal: AbortSignal.timeout(8000) }).then(async (r) => (r.status === 401 ? false : r.ok ? await r.json() as Me : null)).catch(() => null);
async function pair(k: string): Promise<void> {
  const send = async (path: string, body: object) => { const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) }); return { ok: r.ok, ...await r.json() as { error?: string; wait?: string; code?: string; state?: string; key?: string } }; };
  const fail = (why: string) => { gate(el('h1', {}, '연결하지 못했습니다'), el('p', {}, why), how()); return new Promise<void>(() => {}); };
  gate(el('h1', {}, '맥에 묻는 중입니다'));
  const a = await send('/pair', { k }).catch(() => null);
  if (!a?.wait) return fail(a?.error ?? '맥과 이어지지 않습니다. 폰의 Tailscale 이 켜져 있는지 봐 주세요.');
  gate(el('h1', {}, '맥에서 허락해 주세요'), el('p', { class: 'code', 'aria-label': `확인 숫자 ${a.code}` }, a.code!), el('p', {}, '맥 화면에 같은 숫자가 보이면 「연결하기」를 눌러 주세요.'));
  for (let cut = 0; ; await wait(1200)) {
    const r = await send('/pair/wait', { wait: a.wait }).catch(() => null);
    if (r?.key) { localStorage.setItem('device', r.key); return; }
    if (r && !r.ok) return fail(r.error ?? '');
    if (!r && ++cut > 30) return fail('맥과 이어지지 않습니다.');
  }
}
const k = new URLSearchParams(location.hash.slice(1)).get('k');
// 표가 주소창과 방문 기록에 남지 않게 바로 지운다
if (location.hash) history.replaceState(null, '', location.pathname);
let who = localStorage.getItem('device') ? await me() : false;
if (who === false) {
  localStorage.removeItem('device');
  if (!k) { gate(el('h1', {}, '연결되지 않은 폰입니다'), how()); await new Promise(() => {}); }
  await pair(k!);
  who = await me();
} else if (k) note('이미 연결된 폰입니다.');
$('gate').hidden = true;

// ── 화면 두 장: 첫 화면과 세션. 뒤로 가기로 오간다
/** 지금 보는 세션. '' 이면 첫 화면 */
let term = '';
/** 이 화면에서 세션으로 들어왔는가. 그러면 뒤로 단추가 브라우저의 뒤로와 같다 */
const inside = () => history.state?.in === true;
const wire = new Wire();
const files = {
  note, pathOf: () => '',
  savePicture: async (p: Blob) => {
    const b = await small(p), r = await request('/api/picture', { method: 'POST', headers: { 'content-type': b.type }, body: b }).then((x) => x.json() as Promise<{ path?: string; error?: string }>);
    if (!r.path) throw new Error(r.error ?? '저장하지 못했습니다');
    return r.path;
  },
};
/** 폰 사진은 한 장에 열 MB 를 넘고, 갤럭시는 HEIC 로 찍기도 한다. Claude 가 읽는 크기로 줄여 보낸다 */
async function small(p: Blob): Promise<Blob> {
  if (p.size < 1.5e6 && /^image\/(png|jpeg|gif|webp)$/.test(p.type)) return p;
  const img = await createImageBitmap(p).catch(() => { throw new Error('이 폰의 브라우저가 읽지 못하는 그림입니다'); }), by = Math.min(1, 2400 / Math.max(img.width, img.height)), c = new OffscreenCanvas(Math.round(img.width * by), Math.round(img.height * by));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.convertToBlob({ type: 'image/jpeg', quality: .88 });
}
const talk = new TalkView($('talk'), $('scroll'));
const card = new CardView({
  ...files,
  open: (t) => void screen(t),
  sent: (c, r) => { note(r.how === 'sent' ? `「${c.name}」에 답을 보냈습니다.` : `「${c.name}」: ${r.why}`); void pull(); },
  empty: () => [],
  revive: (t) => (broken(rowOf(t)) ? () => void revive(t) : null),
});
$('scroll').append(card.el, el('div', { id: 'plain' }));

function show(to: string): void {
  term = to && rowOf(to) ? to : '';
  $('home').hidden = $('tools').hidden = !!term;
  $('work').hidden = !term;
  talk.open(term);
  if (term) { $('work').classList.remove('read'); $('scroll').scrollTop = 0; void pull(); }
  look();
  draw();
}
const go = (to: string) => { if (to === term) return; if (term) history.replaceState(history.state, '', `/s/${to}`); else history.pushState({ in: true }, '', `/s/${to}`); show(to); };
const home = () => { if (inside()) history.back(); else { history.replaceState(null, '', '/'); show(''); } };
const path = () => /^\/s\/(term_[\w-]+)$/.exec(location.pathname)?.[1] ?? '';
addEventListener('popstate', () => { document.querySelector<HTMLDialogElement>('dialog[open]')?.close(); show(path()); });
let coming = '';
Object.assign(nav, {
  term: go, come: (t: string | null | undefined) => { if (!t) return; if (rowOf(t)) go(t); else coming = t; },
  open: async (_: string, folder: string) => nav.come((await ask<{ term: string }>('new', { folder }))?.term),
  folder: () => rowOf(term)?.folder ?? S.view.rows.find((r) => r.sid)?.folder ?? '~',
  hold: () => { card.held = card.typing; }, back: () => { card.held = false; renew(); },
});
function look(): void { wire.look(term ? [term] : [], !document.hidden); }

// ── 첫 화면
function drawHome(): void {
  const all = board().filter((c) => c.terminal), of = (ls: string[]) => all.filter((c) => ls.includes(c.lane)), rest = of(REST), gone = lost().filter((r) => r.sid), open = $('asks').querySelector('details')?.open;
  const line = (c: (typeof all)[number]) => entry(c, false, () => go(c.terminal));
  fill($('asks'),
    ...(gone.length ? [el('p', { class: 'lost' }, `끊긴 세션 ${gone.length}개 `, reviving ? '되살리는 중입니다' : el('button', { type: 'button', onclick: () => { void reviveAll(gone).then(draw); draw(); } }, '모두 되살리기'))] : []),
    ...SHOWN.flatMap((l) => { const cs = of([l]); return cs.length ? [el('h2', {}, `${l} ${cs.length}`), ...cs.map(line)] : []; }),
    ...(of(SHOWN).length ? [] : [el('p', { class: 'empty' }, nothing())]),
    ...(rest.length ? [el('details', { open: !!open }, el('summary', {}, REST.map((l) => [l, of([l]).length] as const).filter(([, n]) => n).map(([l, n]) => `${l} ${n}`).join(' · ')), ...rest.map(line))] : []));
  const row = (r: Row) => sess(r, { onclick: () => (r.bot ? pressBot(r) : go(r.term)) }), byFolder = groups(), bots = byFolder.get(BOTS) ?? [];
  fill($('sessions'), el('h1', {}, `세션 ${S.view.rows.length}`),
    // 만들고 옮겨 오는 일은 맥에서 하신다
    ...(S.view.bots.length ? [el('section', { class: 'bots' }, el('h2', {}, el('span', {}, '봇')), ...S.view.bots.map((b) => { const r = bots.find((x) => x.bot === b.name); return r ? row(r) : sleeping(b); }))] : []),
    ...[...byFolder].filter(([f]) => f !== BOTS).map(([name, rows]) => el('section', {}, el('h2', {}, el('span', {}, name)), ...rows.map(row))));
  $('autos').hidden = !S.view.autos.length;
  $('autos').classList.toggle('warn', S.view.autos.some((a) => autoLine(a).bad));
}

// ── 세션
function drawWork(): void {
  const r = rowOf(term), c = cardOf(term);
  if (!r) {
    if (card.begun && card.card?.terminal === term) return card.show(null, { lost: S.ready && !S.error });
    note('이 세션은 목록에서 빠졌습니다.');
    return home();
  }
  $('head').replaceChildren(el('button', { type: 'button', class: 'back', 'aria-label': '결재함으로', onclick: home }, '‹'),
    el('div', {}, el('b', {}, r.name), el('small', {}, [face(r)[1], r.folder].join(' · '))), el('button', { type: 'button', class: 'more', 'aria-label': '이 세션에 할 일', onclick: () => sheet(r.term) }, '⋯'));
  card.el.hidden = !c;
  if (c) card.show(c); else if (card.card) card.show(null);
  const word = r.twin ? '이 대화는 다른 칸에 열려 있습니다.' : r.state === 'starting' ? '세션을 띄우는 중입니다.' : broken(r) ? `${MARK[r.state][1]}. 되살리시면 이어집니다.` : '셸에 넣은 글은 맥에서 그대로 명령으로 실행되어, 폰에서는 셸에 글을 넣지 않습니다. 맥에서 해 주세요.';
  $('plain').replaceChildren(...(c ? [] : [el('p', {}, word), el('p', { class: 'bar' }, broken(r) && r.sid && !r.twin ? el('button', { type: 'button', class: 'go', onclick: () => void revive(r.term) }, '이어서 되살리기') : null, el('button', { type: 'button', onclick: () => void screen(r.term) }, '터미널 보기'))]));
}
let pulling = 0;
async function pull(): Promise<void> {
  clearTimeout(pulling);
  if (!term || document.hidden) return;
  const at = term, first = await talk.pull();
  if (at !== term) return;
  $('work').classList.toggle('read', talk.read);
  // 물음이 있으면 물음부터, 없으면 마지막 글의 첫머리부터 보인다
  if (first) { const c = cardOf(term); (c && mine(c) ? card.el.querySelector('h2') : talk.start)?.scrollIntoView({ block: 'start' }); }
  clearTimeout(pulling);
  pulling = window.setTimeout(() => void pull(), 4000);
}
/** 아래에서 올라오는 할 일 목록 */
function choices(title: string, all: [string, () => void, string?][]): void {
  const d = dialog(title, el('div', { class: 'acts' }, ...all.map(([t, f, cls]) => el('button', { type: 'button', class: cls ?? '', onclick: () => { d.close(); f(); } }, t))));
}
function sheet(t: string): void {
  const r = rowOf(t);
  if (r) choices(r.name, [...(r.state === 'working' ? [['하던 일 멈추기', () => void halt(t, r.sid)] as [string, () => void]] : []), ['터미널 보기', () => void screen(t)], ...(r.bot ? [] : [['이름 바꾸기', () => rename(t)] as [string, () => void]]), ...(broken(r) && r.sid && !r.twin ? [['이어서 되살리기', () => void revive(t)] as [string, () => void]] : []), ['세션 닫기', () => shutDown(r), 'warn']]);
}
/** 도는 일이나 물음이 있으면 맥이 무엇이 남았는지 되묻는다. 조용한 세션은 묻지 않고 닫히므로 여기서 한 번 여쭙는다 */
function shutDown(r: Row): void {
  if (r.asks || !['idle', 'shell', 'ended', 'lost', 'cut'].includes(r.state)) return void close(r.term);
  const d = dialog(`「${r.name}」 세션을 닫을까요?`, el('p', {}, r.bot ? '대화는 남아 「봇」에서 누르시면 이어집니다.' : r.sid ? '대화는 남아 「닫은 세션」에서 되살릴 수 있습니다.' : '셸에서 하던 것은 되살릴 수 없습니다.'),
    el('p', { class: 'bar' }, el('button', { type: 'button', class: 'go', onclick: () => { d.close(); void close(r.term); } }, '세션 닫기'), el('button', { type: 'button', onclick: () => d.close() }, '그대로 두기')));
}
/** 지금 화면을 읽기 전용으로. 맥 화면의 크기는 건드리지 않아, 넓으면 옆으로 굴려 보신다 */
async function screen(t: string): Promise<void> {
  const pre = el('pre', { tabindex: '0' }, '읽는 중입니다…'), d = dialog(`「${rowOf(t)?.name ?? ''}」 터미널`, pre, el('p', { class: 'bar' }, el('button', { type: 'button', class: 'go', onclick: () => d.close() }, '닫기'), el('span', {}, '보기만 됩니다.')));
  d.classList.add('screen');
  for (let first = true; d.isConnected; await wait(2000)) {
    if (document.hidden) continue;
    const r = await request(`/api/screen?term=${t}`, { signal: AbortSignal.timeout(8000) }).then((x) => x.json() as Promise<{ text?: string; error?: string }>).catch(() => ({ text: undefined, error: '맥과 이어지지 않습니다. 다시 읽는 중입니다.' }));
    const text = r.text?.trimEnd() ?? (first ? r.error ?? '' : pre.textContent!), low = first || pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
    // 고르고 계신 글이 풀리지 않게, 바뀐 때만 새로 쓴다
    if (text !== pre.textContent) { pre.textContent = text; if (low) pre.scrollTop = pre.scrollHeight; }
    if (r.text !== undefined) first = false;
  }
}

$('new').onclick = () => void palette('claude');
$('closed').onclick = () => void palette('closed');
$('autos').onclick = () => { const all = S.view.autos; if (all.length === 1) auto(all[0].id); else choices('자동 처리', all.map((a) => [`${a.name} · ${autoLine(a).text}`, () => auto(a.id), autoLine(a).bad ? 'warn' : ''])); };
$('bell').onclick = () => { if (who) void bell(who.vapid); else note('맥과 이어진 뒤에 눌러 주세요.'); };

// ── 맥에서 온 소식
let first = true, pressed = false, late = false, down = 0;
function alert(): void {
  const bad = S.view.error || S.error, why = !wire.up ? '맥과 끊겼습니다. 다시 잇는 중입니다. 쓰시던 글은 이 폰에 남습니다.' : bad ? `세션을 읽지 못했습니다. 아래는 마지막으로 읽은 것입니다. (${bad})` : '';
  $('alert').hidden = !why;
  $('alert').textContent = why;
}
function draw(): void {
  if (first) return;
  if (coming && rowOf(coming)) { const t = coming; coming = ''; return go(t); }
  if (term) drawWork(); else drawHome();
  card.resume(board());
  renew();
}
let build = '', stale = false;
function renew(): void { if (stale && !pressed && !card.typing && !document.querySelector('dialog[open]')) location.reload(); }
wire.on = (e) => {
  if (e.ev === 'phone') return;
  if (e.ev === 'hello') { stale = !!build && build !== e.build; build ||= e.build; return renew(); }
  if (e.ev === 'board') {
    for (const c of e.cards) S.cards.set(c.id, c);
    S.cards = new Map(e.order.map((id) => [id, S.cards.get(id)!]));
    [S.order, S.error, S.ready] = [e.order, e.error, true];
    // 목록과 카드가 다 와야 어디를 보일지 안다. 그 전에 그리면 「답하실 것이 없습니다」가 비친다
    if (first) { first = false; alert(); return show(path()); }
  } else { S.view = e.view; if (e.more) return; }
  alert();
  if (pressed) late = true; else draw();
};
/** 줄이 끊기면 까닭이 신호인지, 맥에서 끊으신 것인지 본다 */
async function check(again = false): Promise<void> {
  const m = await me();
  if (m === false) { localStorage.removeItem('device'); wire.end(); document.querySelector<HTMLDialogElement>('dialog[open]')?.close(); return gate(el('h1', {}, '이 폰의 연결이 끊겼습니다'), el('p', {}, '맥에서 끊으셨거나 이 폰의 Tailscale 주소가 바뀌었습니다.'), how()); }
  // 묻는 말이 안 돌아오면 붙어 있는 듯 보여도 죽은 줄이다. 거꾸로 말은 통하는데 줄이 안 붙으면 잇다가 멈춘 것이다
  // 신호 없이 여셨으면 이제야 안다
  if (m) { if (!who) void rejoin(m).catch(() => {}); who = m; }
  if (m ? again && !wire.up : wire.up) wire.again();
}
// 엘리베이터에서 잠깐 끊긴 것까지 알리면 화면이 자꾸 밀린다. 다시 붙어 보다 실패할 때마다 새로 재면 영영 안 뜬다
wire.state = (up) => { if (up) { clearTimeout(down); down = 0; alert(); void pull(); if (!who) void check(); } else { down ||= window.setTimeout(alert, 1500); void check(); } };
setInterval(() => { if (!document.hidden) void check(true); }, 20_000);
setInterval(() => { if (!document.hidden && !pressed) draw(); }, 30_000);
let away = 0;
document.addEventListener('visibilitychange', () => {
  look();
  if (document.hidden) { away = Date.now(); return; }
  // 잠들었던 폰의 줄은 죽어 있기 쉽다. 붙어 있는 듯 보이는 옛 화면에 답하시게 하지 않는다
  if (Date.now() - away > 5000) wire.again();
  void pull();
});
addEventListener('online', () => wire.again());
// 누르고 계신 동안 새로 그리면 누르신 단추가 사라져 클릭이 오지 않는다. 구르는 중이면 pointercancel 이 온다
addEventListener('pointerdown', () => { pressed = true; }, true);
for (const ev of ['pointerup', 'pointercancel'] as const) addEventListener(ev, () => setTimeout(() => { pressed = false; if (late) { late = false; draw(); } }), true);
card.el.addEventListener('focusout', () => setTimeout(renew));
navigator.serviceWorker?.addEventListener('message', (e) => { const t = /^\/s\/(term_[\w-]+)$/.exec((e.data as { path?: string })?.path ?? '')?.[1]; document.querySelector<HTMLDialogElement>('dialog[open]')?.close(); if (t) nav.come(t); else if (term) home(); });
if (who) void rejoin(who).catch(() => {});

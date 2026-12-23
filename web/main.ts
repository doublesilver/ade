// 화면 전체: 왼쪽 세션 목록, 가운데 결재함이나 터미널, 단축키. 무엇이 어떤 상태인지는 서버가 정하고 여기는 보이기만 한다.
import type { Card } from '../src/cards.ts';
import type { CloseAsk, Row, View } from '../src/hub.ts';
import { CardView, kindTag, mine } from './card.ts';
import { $, ago, before, due, el, post, today } from './dom.ts';
import { drag, moved } from './drag.ts';
import { Panes, termsIn } from './panes.ts';
import { Wire } from './wire.ts';
import './app.css';

type Shell = { contract: number; hide(): void; onGoto(cb: (path: string) => void): void; openExternal(url: string): void; pathOf?(f: File): string };
const shell = (window as unknown as { ade?: Shell }).ade;
const store = {
  get: <T>(k: string, none: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? none; } catch { return none; } },
  set: (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v)),
};

let view: View = { tabs: [], rows: [], closed: [], branches: {}, autos: [], error: '' };
let cards = new Map<string, Card>(), order: string[] = [], boardError = '', ready = false;
/** 지금 보는 탭. '' 이면 결재함 */
let tab = store.get('tab', '');
let picked = '', drawer = false, px = store.get('px', 14);
/** 최근에 본 순서. Ctrl+Tab 이 이 차례로 넘긴다 */
let recent = store.get<string[]>('recent', []), cycling = -1;

const wire = new Wire();
const rowOf = (term: string) => view.rows.find((r) => r.term === term);
const board = () => order.map((id) => cards.get(id)!).filter(Boolean);
const cardOf = (term: string) => board().find((c) => c.terminal === term);
/** 왼쪽 목록에 보이는 순서: 폴더별로 묶고, 묶음 안에서는 연 순서 */
const groups = () => {
  const out = new Map<string, Row[]>();
  for (const t of view.tabs) { const rs = termsIn(t.layout).map(rowOf).filter((r): r is Row => !!r); if (rs.length) out.set(rs[0].folder, [...(out.get(rs[0].folder) ?? []), ...rs]); }
  return out;
};
const tabIds = () => [...new Set([...groups().values()].flat().map((r) => r.tab))];
const here = () => rowOf(panes.focus);
const folderNow = () => (tab ? here()?.folder : board().find((c) => c.id === picked)?.folder) ?? view.rows.at(-1)?.folder ?? '~';

let quiet = 0;
function note(text: string): void {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(quiet);
  quiet = window.setTimeout(() => { t.hidden = true; }, 6000);
}
async function ask<T extends object>(what: string, body: object = {}): Promise<T | null> {
  const r = await post<T>(what, body);
  if (r.error) { note(r.error); return null; }
  return r;
}

// ── 터미널 칸
const panes = new Panes(wire, {
  link: (url, at) => menu(at, [['열기', () => (shell ? shell.openExternal(url) : void window.open(url, '_blank', 'noopener'))], ['주소 복사', () => void navigator.clipboard.writeText(url).then(() => note('주소를 복사했습니다.'))]]),
  note,
  savePicture: async (p) => {
    const r = await fetch('/api/picture', { method: 'POST', headers: { 'content-type': p.type }, body: p }).then((x) => x.json() as Promise<{ path?: string; error?: string }>);
    if (!r.path) throw new Error(r.error ?? '저장하지 못했습니다');
    return r.path;
  },
  pathOf: (f) => shell?.pathOf?.(f) ?? '',
}, {
  focused: () => { place(); head(); side(); look(); if (drawer) drawDrawer(); },
  resize: (t, path, at) => void post('resize', { tab: t, path, at }),
  revive: (term) => void ask('revive', { term }),
  close: (term) => void close(term, true),
}, px);
const inboxCard = new CardView({ open: (t) => goTerm(t), note, sent: (c) => { note(`「${c.title}」에 답을 보냈습니다.`); next(c.id); } });
const sideCard = new CardView({ open: (t) => { openDrawer(false); panes.view(t)?.focus(); }, note, sent: () => { note('답을 보냈습니다.'); openDrawer(false); } });

$('stage').append(panes.el);
$('ask-card').append(inboxCard.el);
$('drawer').append(sideCard.el);

// ── 보는 곳 옮기기
function go(id: string, focus = '', keep = false): void {
  tab = view.tabs.some((t) => t.id === id) ? id : '';
  if (!keep) { recent = [tab, ...recent.filter((x) => x !== tab)].slice(0, 40); store.set('recent', recent); }
  store.set('tab', tab);
  document.body.classList.toggle('inbox', !tab);
  panes.show(view.tabs.find((t) => t.id === tab) ?? null, focus);
  panes.label(view.rows);
  place();
  if (!tab) { openDrawer(false); drawInbox(); inboxCard.el.focus({ preventScroll: true }); }
  side();
  head();
  look();
  if (drawer) drawDrawer();
}
/** 다시 읽어도 보던 칸으로 돌아오게 주소에 적어 둔다 */
function place(): void { history.replaceState(null, '', tab ? `/s/${panes.focus}` : '/'); }
const goTerm = (term: string) => { const r = rowOf(term); if (r) go(r.tab, term); };
function look(): void { wire.look(tab ? panes.terms : [], document.hasFocus() && !document.hidden); }
/** 막 연 터미널은 다음 소식에 실려 온다. 오는 대로 그리로 간다 */
let coming = '';
const come = (term: string | null | undefined) => { if (!term) return; if (rowOf(term)) goTerm(term); else coming = term; };

// ── 왼쪽 목록
const MARK: Record<Row['state'], [string, string]> = {
  window: ['wants', '고르는 창이 떠 있음'], working: ['work', '일하는 중'], background: ['back', '뒤에서 도는 것이 있음'], idle: ['idle', '쉬는 중'],
  shell: ['shell', '셸'], starting: ['back', '띄우는 중'], ended: ['dead', '끝남'], lost: ['dead', '끊김'],
};
/** 줄(탭)이나 폴더를 끌어 놓은 뒤의 순서를 적는다. 화면에 보이는 차례 그대로 적어야 폴더 순서까지 뜻대로 된다 */
function arrange(f: (tabs: string[][]) => string[][]): void {
  void ask('order', { tabs: f([...groups().values()].map((rs) => [...new Set(rs.map((r) => r.tab))])).flat() });
}
function grab(e: PointerEvent, tabId: string): void {
  const sec = (e.currentTarget as HTMLElement).closest('section')!;
  drag(e, [...sec.querySelectorAll<HTMLElement>('.sess')], (to, after) => {
    const t = to?.dataset.tab;
    if (t && t !== tabId) arrange((all) => all.map((g) => (g.includes(tabId) ? moved(g, tabId, t, after) : g)));
    side();
  });
}
function grabFolder(e: PointerEvent, at: number): void {
  if ((e.target as Element).closest('.plus')) return;
  const all = [...$('sessions').querySelectorAll<HTMLElement>('section')];
  drag(e, all, (to, after) => { if (to && to !== all[at]) arrange((gs) => moved(gs, gs[at], gs[all.indexOf(to)], after)); side(); });
}
function side(): void {
  const box = $('sessions'), top = box.scrollTop, now = tab ? panes.focus : '';
  const all = [...groups()], short = (f: string) => f.split('/').at(-1)!, twin = (f: string) => all.some(([x]) => x !== f && short(x) === short(f));
  box.replaceChildren(...all.map(([folder, rows], at) => { const branch = view.branches[folder]; return el('section', {},
    el('h2', { onpointerdown: (e: PointerEvent) => grabFolder(e, at) }, el('span', { title: folder }, twin(folder) ? folder.split('/').slice(-2).join('/') : short(folder)), branch && !/^(main|master)$/.test(branch) ? el('small', { title: `브랜치 ${branch}` }, branch) : null, el('button', { type: 'button', class: 'plus', title: `${folder} 에 새 터미널 (⌘T)`, onclick: () => void open('shell', folder) }, '+')),
    ...rows.map((r) => {
      const [cls, word] = r.asks ? ['wants', '답을 기다림'] : MARK[r.state], mates = view.rows.filter((x) => x.tab === r.tab).length > 1;
      return el('button', { type: 'button', class: `sess ${cls}${r.fresh ? ' fresh' : ''}${mates ? ' mate' : ''}`, 'data-term': r.term, 'data-tab': r.tab, 'aria-current': String(r.term === now), onclick: () => goTerm(r.term), ondblclick: () => rename(r.term), onpointerdown: (e: PointerEvent) => grab(e, r.tab) },
        el('i', { title: word, 'aria-label': word }), el('b', {}, r.name), r.asks ? el('em', {}, String(r.asks)) : null,
        el('small', {}, r.line || (r.state === 'shell' ? '빈 셸' : word)), r.state === 'shell' ? null : el('time', {}, ago(r.since)));
    })); }));
  box.scrollTop = top;
  const n = board().filter(mine).length;
  $('inbox-count').textContent = n ? String(n) : '';
  $('to-inbox').setAttribute('aria-current', String(!tab));
  $('autos').hidden = !view.autos.length;
  $('autos').replaceChildren(...view.autos.map((a) => {
    const bad = a.bad >= 3 || (!a.on && !!a.why);
    return el('button', { type: 'button', class: bad ? 'warn' : '', title: a.why, onclick: () => auto(a.id) }, a.name, el('small', {}, bad ? (a.on ? '살피지 못함' : '멈춤') : a.on ? (a.at ? ago(a.at) : '곧') : '꺼짐'));
  }));
  const lost = view.rows.filter((r) => r.state === 'lost');
  $('lost').hidden = !lost.length;
  $('lost').replaceChildren(`끊긴 세션 ${lost.length}개 `, el('button', { type: 'button', onclick: () => void reviveAll(lost) }, '모두 되살리기'));
}
async function reviveAll(rows: Row[]): Promise<void> {
  for (const r of rows) { const x = await post('revive', { term: r.term }); if (x.error) note(`「${r.name}」: ${x.error}`); await new Promise((ok) => setTimeout(ok, 1500)); }
}

// ── 터미널 위 한 줄
function head(): void {
  const r = here(), c = r && cardOf(r.term);
  $('head').replaceChildren(...(r ? [
    el('button', { type: 'button', class: 'name', title: '이름 바꾸기 (⌘R)', onclick: () => rename(r.term) }, r.name),
    el('span', { class: 'where', title: r.folder }, [r.folder, view.branches[r.folder]].filter(Boolean).join(' · ')), el('span', { class: 'line' }, r.asks ? '' : r.line),
    c && (c.order || c.report || c.items.length) ? el('button', { type: 'button', class: r.asks ? 'asks' : '', 'aria-expanded': String(drawer), onclick: () => openDrawer(!drawer) }, r.asks ? `물음 ${r.asks} · ${r.line}` : '보고 보기', el('kbd', {}, '⌘J')) : null,
  ].filter((x): x is HTMLButtonElement | HTMLSpanElement => !!x) : []));
}
function drawDrawer(): void { const c = cardOf(panes.focus) ?? null; if (c || !boardError) sideCard.show(c, true); }
function openDrawer(on: boolean): void {
  drawer = on && !!tab && !!cardOf(panes.focus);
  $('drawer').hidden = !drawer;
  if (drawer) { drawDrawer(); sideCard.el.focus({ preventScroll: true }); } else if (on) note('이 칸에는 볼 보고가 없습니다.');
  head();
}

// ── 결재함
const SHOWN = ['답할 것', '손이 필요한 것', '묵은 물음'], REST = ['읽는 중', '도는 중', '끝남'];
function item(c: Card): HTMLElement {
  const first = c.items.find((i) => i.kind !== '손') ?? c.items[0], hot = c.items.map((i) => i.deadline).filter(Boolean).sort()[0], r = rowOf(c.terminal);
  // 물음이 없는 줄은 이름을 앞에 두고, 아래 줄에 지금 어떤지를 적는다
  const name = r?.name ?? c.title, now = c.by === 'failed' ? '요약하지 못했습니다. 원문을 봐 주세요' : r?.line || c.now || c.running || c.done, line = first ? first.ask : mine(c) && now ? now : name;
  return el('button', { type: 'button', class: `entry${mine(c) ? '' : ' calm'}`, 'data-id': c.id, 'aria-current': String(c.id === picked), onclick: () => pick(c.id) },
    el('strong', {}, first ? kindTag(first.kind) : null, line),
    el('small', {}, hot ? el('span', { class: hot <= today() ? 'warn' : '' }, `${due(hot)} · `) : null,
      [before(c.at), c.items.length > 1 && `모두 ${c.items.length}건`, c.plans.length && '스스로 할 일을 예고함', c.stuck && '멈춰 있음', c.sent && '답 보냄', line === name ? now : name, !c.terminal && '오르카'].filter(Boolean).join(' · ')));
}
function drawInbox(): void {
  const box = $('asks'), top = box.scrollTop, all = board(), of = (ls: string[]) => all.filter((c) => ls.includes(c.lane)), rest = of(REST), open = box.querySelector('details')?.open ?? false;
  if (!all.some((c) => c.id === picked)) { const c = all.find(mine) ?? null; if (!inboxCard.card || c) picked = c?.id ?? ''; }
  box.replaceChildren(
    ...SHOWN.flatMap((l) => { const cs = of([l]); return cs.length ? [el('h2', {}, `${l} ${cs.length}`), ...cs.map(item)] : []; }),
    ...(ready && !of(SHOWN).length ? [el('p', { class: 'empty' }, '답하실 것이 없습니다.')] : []),
    ...(rest.length ? [el('details', { open }, el('summary', {}, REST.map((l) => [l, of([l]).length] as const).filter(([, n]) => n).map(([l, n]) => `${l} ${n}`).join(' · ')), ...rest.map(item))] : []));
  box.scrollTop = top;
  inboxCard.show(all.find((c) => c.id === picked) ?? null, ready && !boardError);
}
function pick(id: string): void { picked = id; drawInbox(); inboxCard.el.scrollTop = 0; inboxCard.el.focus({ preventScroll: true }); }
/** 답한 뒤에는 다음 물음으로 */
function next(after: string): void {
  const list = board().filter((c) => mine(c) || c.id === after), at = list.findIndex((c) => c.id === after), c = list.filter((x) => x.id !== after)[Math.max(0, at)] ?? list.find((x) => x.id !== after);
  if (c) pick(c.id); else drawInbox();
}

// ── 여닫기
async function open(run: 'shell' | 'claude', folder = folderNow(), extra: object = {}): Promise<void> { come((await ask<{ term: string }>('new', { folder, run, ...extra }))?.term); }
async function close(term = panes.focus, sure = false): Promise<void> {
  if (!term) return;
  const r = await ask<{ ask: CloseAsk | null }>('close', { term, sure });
  if (!r?.ask) return;
  const a = r.ask, busy = a.working || a.running.length > 0, yes = el('button', { type: 'button', class: busy ? '' : 'go', onclick: () => { d.close(); void close(term, true); } }, '세션 닫기'), no = el('button', { type: 'button', class: busy ? 'go' : '', onclick: () => d.close() }, '그대로 두기');
  const d = dialog(`「${a.name}」 세션을 닫을까요?`,
    a.line ? el('p', {}, `마지막 보고: ${a.line}`) : null,
    el('ul', { class: 'facts' }, a.working ? el('li', { class: 'warn' }, '지금 일하는 중입니다. 닫으면 하던 일이 끊깁니다.') : null,
      a.running.length ? el('li', { class: 'warn' }, `뒤에서 도는 것: ${a.running.join(', ')}. 닫으면 함께 끊깁니다.`) : null,
      ...a.asks.map((x) => el('li', {}, `답을 기다리는 물음: ${x}`)), !busy && !a.asks.length ? el('li', {}, '도는 일도, 답을 기다리는 물음도 없습니다.') : null),
    el('p', { class: 'bar' }, ...(busy ? [no, yes] : [yes, no]), el('span', {}, '대화는 남아 ⌘⇧T 로 되살릴 수 있습니다.')));
  (busy ? no : yes).focus();
}
function dialog(title: string, ...kids: (Node | null)[]): HTMLDialogElement {
  const d = el('dialog', {}, el('h2', {}, title), ...kids);
  d.addEventListener('close', () => { d.remove(); if (tab) panes.view()?.focus(); });
  d.addEventListener('mousedown', (e) => { if (e.target === d) d.close(); });
  document.body.append(d);
  d.showModal();
  return d;
}
function rename(term = panes.focus): void {
  const r = rowOf(term);
  if (!r) return;
  const input = el('input', { type: 'text', value: r.named ? r.name : '', placeholder: r.name, maxlength: '60', 'aria-label': '세션 이름' });
  const d = dialog('세션 이름', input, el('p', { class: 'src' }, '비워 두고 Enter 를 누르시면 자동으로 지은 이름을 씁니다.'));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { void post('name', { term, name: input.value }); d.close(); } });
  input.select();
}
function menu(at: MouseEvent, items: [string, () => void][]): void {
  document.querySelector('.menu')?.remove();
  const m = el('div', { class: 'menu', role: 'menu' }, ...items.map(([t, f]) => el('button', { type: 'button', role: 'menuitem', onclick: () => { m.remove(); f(); } }, t)));
  document.body.append(m);
  m.style.left = `${Math.min(at.clientX, innerWidth - m.offsetWidth - 8)}px`;
  m.style.top = `${Math.min(at.clientY + 6, innerHeight - m.offsetHeight - 8)}px`;
  setTimeout(() => addEventListener('mousedown', (e) => { if (!m.contains(e.target as Node)) m.remove(); }, { once: true, capture: true }));
}

// ── 찾아가기: 열린 세션, 닫은 세션, 폴더를 한 칸에서
type Choice = { text: string; sub: string; key: string; act(): void };
async function palette(only: 'all' | 'folder' | 'closed'): Promise<void> {
  const input = el('input', { type: 'text', placeholder: only === 'folder' ? '어느 폴더에서 새 터미널을 여실지' : only === 'closed' ? '되살릴 세션' : '세션이나 폴더 찾기', 'aria-label': '찾기' }), list = el('div', { class: 'choices', role: 'listbox' });
  const d = dialog(only === 'folder' ? '새 터미널' : only === 'closed' ? '닫은 세션' : '찾아가기', input, list);
  d.classList.add('palette');
  const sessions: Choice[] = only !== 'all' ? [] : view.rows.map((r) => ({ text: r.name, sub: `${r.folder}${r.line ? ` · ${r.line}` : ''}`, key: `${r.name} ${r.folder} ${r.line}`, act: () => goTerm(r.term) }));
  const closed: Choice[] = only === 'folder' ? [] : view.closed.map((c) => ({ text: c.name, sub: `${before(c.at)}에 ${c.term.startsWith('other_') ? '오르카에서 ' : ''}닫음 · ${c.folder}`, key: `${c.name} ${c.folder} 닫은`, act: () => void ask<{ term: string }>('reopen', { term: c.term }).then((r) => come(r?.term)) }));
  let folders: Choice[] = [], at = 0, shown: Choice[] = [];
  const draw = () => {
    const words = input.value.toLowerCase().normalize('NFC').split(/\s+/).filter(Boolean);
    shown = [...sessions, ...closed.slice(0, words.length || only === 'closed' ? 200 : 5), ...folders].filter((c) => words.every((w) => c.key.toLowerCase().normalize('NFC').includes(w))).slice(0, 60);
    at = Math.min(at, Math.max(0, shown.length - 1));
    list.replaceChildren(...shown.map((c, n) => el('button', { type: 'button', role: 'option', 'aria-selected': String(n === at), onclick: () => { d.close(); c.act(); } }, el('b', {}, c.text), el('small', {}, c.sub))), ...(shown.length ? [] : [el('p', { class: 'empty' }, '맞는 것이 없습니다.')]));
    list.children[at]?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { at = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (by) { e.preventDefault(); at = Math.max(0, Math.min(shown.length - 1, at + by)); draw(); }
    if (e.key === 'Enter' && shown[at]) { e.preventDefault(); const c = shown[at]; d.close(); c.act(); }
  });
  draw();
  input.focus();
  if (only === 'closed') return;
  const r = await fetch('/api/folders').then((x) => x.json() as Promise<{ folders: string[] }>).catch(() => ({ folders: [] as string[] }));
  folders = r.folders.map((f) => ({ text: f.split('/').at(-1) || f, sub: only === 'folder' ? f : `새 터미널 · ${f}`, key: `${f} 폴더`, act: () => void open('shell', f) }));
  draw();
}

/** 끝난 세션을 몰아서 닫는다. 닫아도 되는지 판단할 근거를 줄마다 보인다 */
function sweep(): void {
  const rows = view.rows.map((r) => ({ r, c: cardOf(r.term), box: el('input', { type: 'checkbox', 'aria-label': r.name }) }));
  const safe = ({ r }: (typeof rows)[number]) => (r.state === 'idle' && !r.asks) || r.state === 'shell' || r.state === 'ended' || r.state === 'lost';
  const go = el('button', { type: 'button', class: 'go', disabled: true, onclick: async () => { const terms = rows.filter((x) => x.box.checked).map((x) => x.r.term); d.close(); for (const term of terms) await ask('close', { term, sure: true }); } }, '고른 것 닫기');
  const count = () => { const n = rows.filter((x) => x.box.checked).length; go.disabled = !n; go.textContent = n ? `${n}개 닫기` : '고른 것 닫기'; };
  const d = dialog('세션 정리', el('div', { class: 'sweep' }, ...rows.map((x) => el('label', {}, x.box, el('b', {}, x.r.name), el('span', { class: safe(x) ? '' : 'warn' }, x.r.asks ? `물음 ${x.r.asks}` : MARK[x.r.state][1]), el('small', {}, x.c?.done || x.r.line), el('time', {}, before(x.r.since))))),
    el('p', { class: 'bar' }, go, el('button', { type: 'button', onclick: () => { for (const x of rows) x.box.checked = safe(x); count(); } }, '물음도 도는 일도 없는 것 고르기'), el('span', {}, '닫은 대화는 30일 동안 되살릴 수 있습니다.')));
  d.classList.add('wide');
  d.addEventListener('change', count);
}

/** 자동 처리 하나를 보고 켜거나 끈다 */
function auto(id: string): void {
  const a = view.autos.find((x) => x.id === id)!, note = el('span', { role: 'status' });
  const turn = el('button', { type: 'button', class: a.on ? '' : 'go', onclick: async () => {
    turn.disabled = true;
    note.textContent = a.on ? '끄는 중입니다…' : '오르카 쪽을 확인하고 켜는 중입니다…';
    const r = await post('auto', { id, on: !a.on });
    if (r.error) { note.textContent = r.error; turn.disabled = false; } else d.close();
  } }, a.on ? '끄기' : '켜기');
  const d = dialog(a.name,
    el('p', {}, `${a.every}분마다 살피다가 할 일이 있으면 세션을 하나 띄워 맡깁니다. ${a.on ? (a.at ? `마지막으로 살핀 때: ${before(a.at)}.` : '곧 처음 살핍니다.') : '지금은 꺼져 있습니다.'}`),
    a.why ? el('p', { class: 'warn' }, a.why) : null,
    a.on ? null : el('p', { class: 'src' }, '켜시면 오르카에 걸린 같은 자동화를 끄고 여기서 이어받습니다. 둘이 같은 일을 집지 않게 하기 위해서입니다.'),
    el('p', { class: 'bar' }, turn, a.term ? el('button', { type: 'button', onclick: () => { d.close(); goTerm(a.term); } }, '마지막 세션 보기') : null, note));
}

function find(): void {
  const v = panes.view();
  if (!v || document.querySelector('.find')) return;
  const input = el('input', { type: 'text', placeholder: '화면에서 찾기', 'aria-label': '화면에서 찾기' }), box = el('div', { class: 'find' }, input);
  const end = () => { v.endFind(); box.remove(); v.focus(); };
  input.addEventListener('keydown', (e) => { if (e.isComposing) return; if (e.key === 'Escape') { e.stopPropagation(); end(); } if (e.key === 'Enter') input.classList.toggle('none', !v.find(input.value, e.shiftKey)); });
  $('work').append(box);
  input.focus();
}

// ── 단축키. 은석님 손에 익은 오르카 그대로다
const cmd = (e: KeyboardEvent, code: string, shift = false, alt = false) => e.metaKey && !e.ctrlKey && e.code === code && e.shiftKey === shift && e.altKey === alt;
const step = (by: number) => { const ids = tabIds(), i = ids.indexOf(tab); if (ids.length) go(ids[(i + by + ids.length) % ids.length]); };
const hop = (by: number) => { const gs = [...groups().values()], i = gs.findIndex((g) => g.some((r) => r.tab === tab)); if (gs.length) go(gs[(i + by + gs.length) % gs.length][0].tab); };
const zoom = (n: number) => { px = Math.min(28, Math.max(9, n)); store.set('px', px); panes.zoom(px); };
const KEYS: [(e: KeyboardEvent) => boolean, () => void][] = [
  [(e) => cmd(e, 'KeyT'), () => void open('shell')], [(e) => cmd(e, 'KeyT', false, true), () => void open('claude')],
  [(e) => cmd(e, 'KeyT', true), () => void ask<{ term: string | null }>('reopen').then((r) => (r?.term ? come(r.term) : r && note('되살릴 세션이 없습니다.')))],
  [(e) => cmd(e, 'KeyD'), () => tab && void open('shell', undefined, { near: panes.focus, dir: 'row' })], [(e) => cmd(e, 'KeyD', true), () => tab && void open('shell', undefined, { near: panes.focus, dir: 'col' })],
  [(e) => cmd(e, 'BracketLeft'), () => panes.step(-1)], [(e) => cmd(e, 'BracketRight'), () => panes.step(1)],
  [(e) => cmd(e, 'BracketLeft', true), () => step(-1)], [(e) => cmd(e, 'BracketRight', true), () => step(1)],
  [(e) => cmd(e, 'ArrowUp', true), () => hop(-1)], [(e) => cmd(e, 'ArrowDown', true), () => hop(1)],
  [(e) => cmd(e, 'Enter', true), () => panes.enlarge()],
  // 결재함에서 ⌘W 는 창을 가린다. 세션은 하나도 닫히지 않는다
  [(e) => cmd(e, 'KeyW'), () => (tab ? void close() : shell?.hide())],
  [(e) => cmd(e, 'KeyR'), () => rename()], [(e) => cmd(e, 'KeyK'), () => void palette('all')], [(e) => cmd(e, 'KeyN'), () => void palette('folder')],
  [(e) => cmd(e, 'KeyB'), () => toggleSide()], [(e) => cmd(e, 'KeyF'), () => find()],
  [(e) => cmd(e, 'KeyI'), () => (tab ? go('') : recent.find((x) => x) && go(recent.find((x) => x)!))], [(e) => cmd(e, 'KeyJ'), () => (tab ? openDrawer(!drawer) : undefined)],
  [(e) => cmd(e, 'Equal') || cmd(e, 'Equal', true), () => zoom(px + 1)], [(e) => cmd(e, 'Minus'), () => zoom(px - 1)], [(e) => cmd(e, 'Digit0'), () => zoom(14)],
];
const toggleSide = () => store.set('narrow', document.body.classList.toggle('narrow'));
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.querySelector('.menu')) return document.querySelector('.menu')!.remove();
  if (document.querySelector('dialog[open]')) { if (cmd(e, 'KeyW') || cmd(e, 'KeyR')) e.preventDefault(); return; }
  const hit = KEYS.find(([on]) => on(e));
  const digit = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey ? /^Digit([1-9])$/.exec(e.code)?.[1] : undefined;
  if (e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'Tab') {
    const ids = ['', ...tabIds()], list = [...recent.filter((x) => ids.includes(x)), ...ids.filter((x) => !recent.includes(x))];
    cycling = ((cycling < 0 ? Math.max(0, list.indexOf(tab)) : cycling) + (e.shiftKey ? -1 : 1) + list.length) % list.length;
    go(list[cycling], '', true);
  } else if (digit) { const id = tabIds()[Number(digit) - 1]; if (id) go(id); }
  else if (hit) hit[1]();
  else if (!tab && !e.metaKey && !e.ctrlKey && !e.altKey && !/^(TEXTAREA|INPUT)$/.test((e.target as Element).tagName) && /^(Arrow(Up|Down)|Key[JK])$/.test(e.code)) {
    const ids = [...$('asks').querySelectorAll<HTMLElement>('.entry')].filter((x) => x.offsetParent).map((x) => x.dataset.id!), i = ids.indexOf(picked) + (/Down|J/.test(e.code) ? 1 : -1);
    if (ids[i]) { pick(ids[i]); $('asks').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }); }
  } else return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
const settle = () => { if (cycling >= 0) { cycling = -1; go(tab); } };
addEventListener('keyup', (e) => { if (e.key === 'Control') settle(); }, true);
addEventListener('blur', settle);
for (const ev of ['focus', 'blur'] as const) addEventListener(ev, look);
document.addEventListener('visibilitychange', look);
$('to-inbox').onclick = () => go('');
$('new').onclick = () => void palette('folder');
$('closed').onclick = () => void palette('closed');
$('sweep').onclick = sweep;

// ── 서버에서 온 소식
let build = '', first = true;
function alert(): void {
  const why = !wire.up ? '서버와 끊겼습니다. 다시 붙는 중이며, 그동안 치신 글자는 들어가지 않습니다.' : view.error || boardError ? `세션을 읽지 못했습니다. 아래는 마지막으로 읽은 것입니다. (${view.error || boardError})` : '';
  $('alert').hidden = !why;
  $('alert').textContent = why;
}
/** 주소가 터미널을 가리키면(알림을 누르심) 그 칸과 카드를 연다 */
function goPath(path: string, card = true): void {
  const term = /^\/s\/(term_[\w-]+)$/.exec(path)?.[1];
  if (!term || !rowOf(term)) return go(term ? tab : '');
  goTerm(term);
  if (card && rowOf(term)!.asks) openDrawer(true);
}
function draw(): void {
  if (first) { first = false; if (location.pathname.startsWith('/s/')) goPath(location.pathname, false); else go(tab); shell?.onGoto((path) => goPath(path)); }
  else if (coming && rowOf(coming)) { const t = coming; coming = ''; goTerm(t); }
  else if (tab) { const t = view.tabs.find((x) => x.id === tab); if (t) panes.show(t); else go(recent.slice(1).find((x) => view.tabs.some((y) => y.id === x)) ?? ''); }
  panes.label(view.rows);
  alert();
  side();
  head();
  if (tab) { if (drawer) drawDrawer(); } else drawInbox();
}
// 누르고 계신 동안 온 소식은 떼신 뒤에 그린다. 그 사이에 새로 그리면 누르신 단추가 사라져 클릭이 오지 않는다
let pressed = false, late = false;
const letGo = () => setTimeout(() => { pressed = false; if (late) { late = false; draw(); } });
addEventListener('pointerdown', () => { pressed = true; }, true);
addEventListener('pointerup', letGo, true);
addEventListener('pointercancel', letGo, true);
addEventListener('blur', letGo);
wire.on = (e) => {
  if (e.ev === 'hello') { if (build && build !== e.build) return location.reload(); build = e.build; return; }
  if (e.ev === 'board') {
    for (const c of e.cards) cards.set(c.id, c);
    cards = new Map(e.order.map((id) => [id, cards.get(id)!]));
    [order, boardError, ready] = [e.order, e.error, true];
  } else view = e.view;
  if (first && e.ev === 'board') return; // 목록이 와야 어디를 보일지 안다
  if (pressed) late = true; else draw();
};
wire.state = alert;
document.body.classList.toggle('narrow', store.get('narrow', false));
// 「3분 전」 같은 말이 멈춰 있지 않게
setInterval(() => { if (!document.hidden) side(); }, 30_000);

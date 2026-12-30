// 덮어 뜨는 창들: 닫기 전에 묻기, 이름 바꾸기, 찾아가기, 정리, 자동 처리.
import type { CloseAsk, Coming, Row } from '../src/hub.ts';
import { botChoices } from './bots.ts';
import { mine } from './card.ts';
import { ago, before, el, onPhone, post, when } from './dom.ts';
import { request } from './key.ts';
import { ask, cardOf, MARK, nav, note, rowOf, S } from './model.ts';

export function dialog(title: string, ...kids: (Node | null)[]): HTMLDialogElement {
  // 폰에서 글 칸이 먼저 초점을 받으면 자판이 올라와 창을 반쯤 가린다
  const d = el('dialog', {}, el('h2', onPhone ? { tabindex: '-1', autofocus: true } : {}, title), ...kids);
  d.addEventListener('close', () => { d.remove(); nav.back(); });
  // 창 안쪽 여백도 dialog 자신이라, 누르신 자리로 가른다
  d.addEventListener('mousedown', (e) => { const r = d.getBoundingClientRect(); if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close(); });
  document.body.append(d);
  nav.hold();
  d.showModal();
  return d;
}
export function menu(at: MouseEvent, items: [string, () => void][]): void {
  document.querySelector('.menu')?.remove();
  const m = el('div', { class: 'menu', role: 'menu' }, ...items.map(([t, f]) => el('button', { type: 'button', role: 'menuitem', onclick: () => { m.remove(); f(); } }, t)));
  document.body.append(m);
  m.style.left = `${Math.min(at.clientX, innerWidth - m.offsetWidth - 8)}px`;
  m.style.top = `${Math.min(at.clientY + 6, innerHeight - m.offsetHeight - 8)}px`;
  setTimeout(() => addEventListener('mousedown', (e) => { if (!m.contains(e.target as Node)) m.remove(); }, { once: true, capture: true }));
}

const asking = new Set<string>();
/** 이 화면에서 은석님이 닫으시는 칸 */
export const shutting = new Set<string>();
export async function close(term: string, sure = false): Promise<void> {
  if (!term || asking.has(term)) return;
  asking.add(term);
  // 닫혔다는 소식이 이 답보다 먼저 오기도 한다
  shutting.add(term);
  const r = await ask<{ ask: CloseAsk | null }>('close', { term, sure }), a = r?.ask;
  if (!r || a) shutting.delete(term);
  if (!a) return void asking.delete(term);
  const busy = a.working || a.running.length > 0 || a.wakes.length > 0 || !!a.blind, talk = !!rowOf(term)?.sid, bot = !!rowOf(term)?.bot, set = a.wakes.filter((w) => !w.tick), tick = a.wakes.find((w) => w.tick);
  const yes = el('button', { type: 'button', class: busy ? '' : 'go', onclick: () => { asking.delete(term); d.close(); void close(term, true); } }, '세션 닫기'), no = el('button', { type: 'button', class: busy ? 'go' : '', onclick: () => d.close() }, '그대로 두기');
  const d = dialog(`「${a.name}」 세션을 닫을까요?`,
    a.line ? el('p', {}, `마지막 보고: ${a.line}`) : null,
    el('ul', { class: 'facts' }, a.blind ? el('li', { class: 'warn' }, '세션 목록을 읽지 못해 지금 일하는 중인지 모릅니다.') : null,
      a.working ? el('li', { class: 'warn' }, '지금 일하는 중입니다. 닫으면 하던 일이 끊깁니다.') : null,
      a.running.length ? el('li', { class: 'warn' }, `도는 것: ${a.running.join(', ')}. 닫으면 함께 끊깁니다.`) : null,
      set.length ? el('li', { class: 'warn' }, `세션이 걸어 둔 예약 ${set.length}개(다음 ${when(set[0].at)}). 닫아 두신 동안에는 울리지 않고, 그사이 때가 지난 것은 되살리셔도 울리지 않습니다.`) : null,
      tick ? el('li', { class: 'warn' }, `스스로 깨어나 이어서 할 세션입니다(${when(tick.at)}). 닫으면 되살리셔도 깨어나지 않습니다.`) : null,
      ...a.asks.map((x) => el('li', {}, `답을 기다리는 물음: ${x}`)), a.maybe ? el('li', { class: 'warn' }, `답을 기다리는 물음이 있을 수 있습니다: ${a.maybe}`) : a.unsure ? el('li', { class: 'warn' }, '마지막 보고를 아직 읽지 못해 물음이 있는지 모릅니다.') : null, !busy && !a.asks.length && !a.maybe && !a.unsure ? el('li', {}, '도는 일도, 답을 기다리는 물음도 없습니다.') : null),
    el('p', { class: 'bar' }, ...(busy ? [no, yes] : [yes, no]), el('span', {}, bot ? `대화는 남아 ${onPhone ? '' : '왼쪽 '}「봇」에서 누르시면 이어집니다.` : talk ? `대화는 남아 ${onPhone ? '「닫은 세션」에서' : '⇧⌘T 로'} 되살릴 수 있습니다.` : '셸에서 하던 것은 되살릴 수 없습니다.')));
  d.addEventListener('close', () => asking.delete(term));
  (busy ? no : yes).focus();
}

export function rename(term: string): void {
  const r = rowOf(term);
  // 봇의 이름은 폴더 이름이자 편지 주소다
  if (!r || r.bot) return;
  const input = el('input', { type: 'text', value: r.named ? r.name : '', placeholder: r.name, maxlength: '60', 'aria-label': '세션 이름' });
  const go = () => { void ask('name', { term, name: input.value }); d.close(); };
  const d = dialog('세션 이름', input, el('p', { class: 'src' }, `비워 두고 ${onPhone ? '「바꾸기」를' : 'Enter 를'} 누르시면 자동으로 지은 이름을 씁니다.`), onPhone ? el('p', { class: 'bar' }, el('button', { type: 'button', class: 'go', onclick: go }, '바꾸기')) : null);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) go(); });
  input.select();
}

export async function reopen(term?: string): Promise<void> {
  const r = await ask<{ term: string | null; note?: string }>('reopen', { term });
  if (!r) return;
  if (r.note) note(r.note);
  if (r.term) nav.come(r.term); else note('되살릴 세션이 없습니다.');
}
export async function revive(term: string): Promise<void> { const r = await ask<{ note: string }>('revive', { term }); if (r?.note) note(r.note); }
/** 모두 되살리는 중인가. 두 번 누르시면 같은 일을 겹쳐 한다 */
export let reviving = false;
export async function reviveAll(rows: Row[]): Promise<void> {
  if (reviving) return;
  reviving = true;
  const bad: string[] = [];
  let done = 0;
  for (const [n, r] of rows.entries()) {
    note(`되살리는 중입니다 ${n + 1}/${rows.length}: ${r.name}`);
    const x = await post<{ note: string }>('revive', { term: r.term });
    if (!x.error) done++;
    if (x.error || x.note) bad.push(`「${r.name}」 ${x.error ?? x.note}`);
    // 한꺼번에 띄우면 맥이 밀려 셸이 뜨기 전에 명령을 치게 된다
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  reviving = false;
  note([done && `${done}개를 되살리기 시작했습니다. 뜨지 않는 것은 결재함에 올라옵니다.`, done < rows.length && `${rows.length - done}개는 되살리지 못했습니다.`, ...bad].filter(Boolean).join(' '));
}

// ── 찾아가기: 열린 세션, 닫은 세션, 폴더를 한 칸에서
type Choice = { text: string; sub: string; key: string; act(): void };
const ASK = { all: ['찾아가기', '세션이나 폴더 찾기'], shell: ['새 터미널', '어느 폴더에서 새 터미널을 여실지'], claude: ['새 Claude 세션', '어느 폴더에서 Claude 를 띄우실지'], closed: ['닫은 세션', '되살릴 세션'] };
export async function palette(only: keyof typeof ASK): Promise<void> {
  const run = only === 'claude' ? 'claude' : 'shell', input = el('input', { type: 'text', placeholder: ASK[only][1], 'aria-label': '찾기' }), list = el('div', { class: 'choices', role: 'listbox' });
  const d = dialog(ASK[only][0], input, list), now = nav.folder();
  d.classList.add('palette');
  const sessions: Choice[] = only !== 'all' ? [] : S.view.rows.map((r) => ({ text: r.name, sub: `${r.folder}${r.line ? ` · ${r.line}` : ''}`, key: `${r.name} ${r.folder} ${r.line}${r.bot ? ' 봇 bot' : ''}`, act: () => nav.term(r.term) }));
  const closed: Choice[] = only !== 'all' && only !== 'closed' ? [] : S.view.closed.map((c) => ({ text: c.name, sub: `${before(c.at).replace(/전$/, '전에')} ${c.term.startsWith('other_') ? '오르카에서 ' : ''}닫음 · ${c.folder}`, key: `${c.name} ${c.folder} 닫은`, act: () => void reopen(c.term) }));
  const move: Choice[] = only !== 'all' ? [] : [{ text: '대화로 보기', sub: '지금 세션과 나눈 대화를 글로 봅니다 (⇧⌘J)', key: '대화로 보기 채팅 chat', act: () => nav.talk() }, { text: '웹 화면 열기', sub: '지금 세션이 브라우저로 보는 화면입니다. 없으면 주소를 넣어 여십니다', key: '웹 화면 열기 브라우저 로그인 web browser', act: () => nav.web() }, { text: '오르카에서 옮겨 오기', sub: '오르카에 두신 세션을 골라 여기서 잇습니다', key: '오르카에서 옮겨 오기 orca', act: () => nav.theirs() }];
  const place = (f: string): Choice => ({ text: f.split('/').at(-1) || f, sub: `${only === 'all' ? '새 터미널 · ' : ''}${f}${f === now ? ' · 지금 폴더' : ''}`, key: `${f} 폴더`, act: () => nav.open(run, f) });
  let folders: Choice[] = only === 'closed' ? [] : [place(now)], at = 0, shown: Choice[] = [];
  const draw = () => {
    const words = input.value.toLowerCase().normalize('NFC').split(/\s+/).filter(Boolean);
    shown = [...sessions, ...closed.slice(0, words.length || only === 'closed' ? 200 : 5), ...(words.length ? [...move, ...(only === 'all' ? botChoices() : [])] : []), ...folders].filter((c) => words.every((w) => c.key.toLowerCase().normalize('NFC').includes(w))).slice(0, 60);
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
  if (!onPhone) input.focus();
  if (only === 'closed') return;
  const r = await request('/api/folders').then((x) => x.json() as Promise<{ folders: string[] }>).catch(() => ({ folders: [] as string[] }));
  folders = [...new Set([now, ...r.folders])].map(place);
  draw();
}

/** 끝난 세션을 몰아서 닫는다. 닫아도 되는지 판단하실 근거를 줄마다 보인다 */
export function sweep(): void {
  const rows = S.view.rows.map((r) => ({ r, c: cardOf(r.term), box: el('input', { type: 'checkbox', 'aria-label': r.name }) }));
  type Line = (typeof rows)[number];
  // 요약하지 못했거나 읽는 중이면 물음이 있는지 모른다. 끊긴 세션도 하던 일이 있었는지 모른다
  const safe = ({ r, c }: Line) => !(c && mine(c)) && !r.wakes.length && (r.state === 'shell' || r.state === 'ended' || (r.state === 'idle' && c?.lane === '끝남' && !r.unsure && !r.maybe));
  // 예약이 있어도 일하는 중인 것을 가리지 않는다. 여기서 고르시면 다시 묻지 않고 닫는다
  const word = ({ r, c }: Line) => [r.asks ? `물음 ${r.asks}` : c?.by === 'failed' ? '요약 못 함' : c?.by === 'pending' ? '읽는 중' : r.maybe ? '앞 보고 요약 못 함' : r.wakes.length && r.state === 'idle' ? '' : MARK[r.state][1], r.wakes.length ? `예약 ${when(r.wakes[0].at)}` : ''].filter(Boolean).join(' · ');
  const go = el('button', { type: 'button', class: 'go', disabled: true, onclick: async () => {
    const picked = rows.filter((x) => x.box.checked), left: string[] = [];
    d.close();
    for (const x of picked) {
      const now = rowOf(x.r.term);
      if (!now) continue;
      // 창을 여신 뒤에 일을 시작했거나 새로 물은 세션은 닫지 않는다. 마지막 판단은 서버가 한다
      const same = now.state === x.r.state && now.asks === x.r.asks;
      const r = safe(x) || !same ? await post<{ ask: CloseAsk | null }>('close', { term: x.r.term, calm: true }) : await post<{ ask: CloseAsk | null }>('close', { term: x.r.term, sure: true });
      if (r.error || r.ask) left.push(`「${x.r.name}」${r.error ? ` ${r.error}` : ''}`);
    }
    note(`${picked.length - left.length}개를 닫았습니다.${left.length ? ` 그사이 달라져 남겨 둔 것: ${left.join(', ')}` : ''}`);
  } }, '고른 것 닫기');
  const count = () => { const n = rows.filter((x) => x.box.checked).length; go.disabled = !n; go.textContent = n ? `${n}개 닫기` : '고른 것 닫기'; };
  const d = dialog('세션 정리', el('div', { class: 'sweep' }, ...rows.map((x) => el('label', {}, x.box, el('b', {}, x.r.name), el('span', { class: safe(x) ? '' : 'warn' }, word(x)), el('small', {}, x.c?.done || x.r.line), el('time', {}, before(x.r.since))))),
    el('p', { class: 'bar' }, go, el('button', { type: 'button', onclick: () => { for (const x of rows) x.box.checked = safe(x); count(); } }, '물음도 도는 일도 예약도 없는 것 고르기'), el('span', {}, '닫은 대화는 30일 동안 되살릴 수 있습니다.')));
  d.classList.add('wide');
  d.addEventListener('change', count);
}

/** 오르카에서 옮겨 오는 중이면 어디까지 왔는지 */
export let moving = '';
/** 오르카에 두신 세션을 골라 옮겨 온다. 일하는 중이거나 창이 떠 있는 것은 끊기므로 고를 수 없다 */
export async function theirs(changed: () => void): Promise<void> {
  if (moving) return note('이미 옮기는 중입니다.');
  const STATE: Record<Coming['status'], string> = { idle: '쉬는 중', shell: '뒤에서 도는 것이 끊김', busy: '일하는 중', waiting: '고르는 창이 떠 있음', off: '꺼져 있음', gone: '기록이 지워져 이을 수 없음' };
  const set = (t: Coming) => t.wakes.filter((w) => !w.tick), tick = (t: Coming) => t.wakes.find((w) => w.tick)?.at;
  // 물음이 있어도 끊기는 것을 가리지 않는다
  const word = (t: Coming) => [t.asks ? `물음 ${t.asks}` : '', t.status === 'idle' && (t.asks || t.wakes.length) ? '' : STATE[t.status], tick(t) ? `스스로 깨우기 끊김(${when(tick(t)!)})` : '', set(t).length ? `예약 ${set(t).length}개(다음 ${when(set(t)[0].at)})` : ''].filter(Boolean).join(' · ');
  const clean = (t: Coming) => t.status === 'idle' && !tick(t);
  let rows: { t: Coming; box: HTMLInputElement }[] = [];
  const list = el('div', { class: 'sweep' }, el('p', { class: 'empty' }, '오르카를 살피는 중입니다…')), picked = () => rows.filter((x) => x.box.checked);
  const count = () => { const n = picked().length; go.disabled = !n; go.textContent = n ? `${n}개 옮겨 오기` : '고른 것 옮겨 오기'; };
  const choose = (on: (t: Coming) => boolean) => { for (const x of rows) x.box.checked = !x.box.disabled && on(x.t); count(); };
  const go = el('button', { type: 'button', class: 'go', disabled: true, onclick: () => { const all = picked().map((x) => x.t); d.close(); void bringAll(all, changed); } }, '고른 것 옮겨 오기');
  const d = dialog('오르카에서 옮겨 오기',
    el('p', {}, '고르신 세션을 오르카에서 끄고 여기서 이어 띄웁니다. 대화와 이름, 나눠 두신 칸, 때를 정해 걸어 둔 예약은 그대로이고, 오르카의 그 칸은 닫힙니다. 뒤에서 도는 것과 스스로 깨우기는 끊깁니다.'), list,
    el('p', { class: 'bar' }, go, el('button', { type: 'button', onclick: () => choose(clean) }, '끊길 것이 없는 것 모두 고르기'), el('button', { type: 'button', onclick: () => choose(() => false) }, '모두 풀기')));
  d.classList.add('wide');
  d.addEventListener('change', count);
  const r = await request('/api/theirs').then((x) => x.json() as Promise<{ theirs?: Coming[]; error?: string }>).catch(() => ({ theirs: undefined, error: '서버와 이어지지 않습니다' }));
  rows = (r.theirs ?? []).map((t) => ({ t, box: el('input', { type: 'checkbox', 'aria-label': t.name, disabled: ['busy', 'waiting', 'gone'].includes(t.status), checked: clean(t) }) }));
  list.replaceChildren(...(rows.length ? rows.map(({ t, box }) => el('label', { class: box.disabled ? 'off' : '' }, box, el('b', {}, t.name), el('span', { class: t.status === 'shell' || tick(t) ? 'warn' : '' }, word(t)), el('small', {}, t.line || t.folder), el('time', {}, before(t.since))))
    : [el('p', { class: 'empty' }, r.error ?? '오르카에 옮겨 올 세션이 없습니다.')]));
  count();
}
async function bringAll(all: Coming[], changed: () => void): Promise<void> {
  const bad: string[] = [];
  let done = 0, stop = '';
  for (const [n, t] of all.entries()) {
    moving = `옮겨 오는 중 ${n + 1}/${all.length}`;
    changed();
    note(`${moving}: ${t.name}`);
    const r = await post<{ term: string; note: string; up: boolean; tick: number }>('bring', { key: t.key, sid: t.sid });
    if (!r.error && r.up) done++;
    const lost = r.tick ? `스스로 깨우기(${when(r.tick)})가 끊겼습니다. 하던 것을 이어 가라고 해 주세요.` : '';
    if (r.error || r.note || lost) bad.push(`「${t.name}」 ${r.error ?? [r.note, lost].filter(Boolean).join(' ')}`);
    // 하나가 뜨지 않으면 나머지도 뜨지 않을 때가 많다. 오르카에 두는 편이 낫다
    if (r.up === false) { stop = n + 1 < all.length ? `나머지 ${all.length - n - 1}개는 오르카에 그대로 두었습니다.` : ''; break; }
  }
  moving = '';
  changed();
  note([`${done}개를 옮겨 왔습니다.`, stop, ...bad].filter(Boolean).join(' '));
}

/** 자동 처리 하나를 보고 켜거나 끄고, 한 번 띄우거나 지운다. 띄우기와 지우기는 맥에서만 */
export function auto(id: string): void {
  const a = S.view.autos.find((x) => x.id === id)!, say = el('span', { role: 'status' });
  const act = (cls: string, label: string, doing: string, go: () => ReturnType<typeof post<{ term?: string }>>) => el('button', { type: 'button', class: cls, onclick: async () => {
    const all = d.querySelectorAll('button');
    for (const b of all) b.disabled = true;
    say.textContent = doing;
    const r = await go();
    if (r.error) { say.textContent = r.error; for (const b of all) b.disabled = false; } else { d.close(); nav.come(r.term); }
  } }, label);
  const d = dialog(a.name,
    el('p', {}, [a.when, a.check ? '살피다가 할 일이 있으면' : '', '세션을 하나 띄워 맡깁니다.', !a.on ? '지금은 꺼져 있습니다.' : a.at ? `마지막으로 ${a.check ? '살핀' : '띄운'} 때: ${before(a.at)}.` : a.check ? '곧 처음 살핍니다.' : ''].filter(Boolean).join(' ')),
    a.why ? el('p', { class: 'warn' }, a.why) : null,
    // 무엇을 켜는지 보고 정하시게 한다
    el('div', { class: 'job' }, a.check && el('h4', {}, '살피는 명령'), a.check && el('code', {}, a.check), el('h4', {}, '세션에 맡기는 말'), el('p', {}, a.prompt)),
    a.on || !a.theirs ? null : el('p', { class: 'src' }, '켜시면 오르카에 걸린 같은 자동화를 끄고 여기서 이어받습니다. 둘이 같은 일을 집지 않게 하기 위해서입니다.'),
    el('p', { class: 'bar' },
      act(a.on ? '' : 'go', a.on ? '끄기' : '켜기', a.on ? '끄는 중입니다…' : a.theirs ? '오르카 쪽을 확인하고 켜는 중입니다…' : '켜는 중입니다…', () => post('auto', { id, on: !a.on })),
      onPhone ? null : act('', '지금 한 번 띄우기', '띄우는 중입니다…', () => post('auto-run', { id })),
      a.term ? el('button', { type: 'button', onclick: () => { d.close(); nav.term(a.term); } }, '마지막 세션 보기') : null,
      onPhone ? null : el('button', { type: 'button', onclick: () => { d.close(); drop(a); } }, '지우기'), say));
}
/** 맡기는 말과 살피는 명령은 여기에만 적혀 있다 */
function drop(a: (typeof S.view.autos)[number]): void {
  const say = el('span', { role: 'status' }), no = el('button', { type: 'button', class: 'go', onclick: () => d.close() }, '그대로 두기');
  const yes = el('button', { type: 'button', onclick: async () => { yes.disabled = true; const r = await post('auto-drop', { id: a.id }); if (r.error) { say.textContent = r.error; yes.disabled = false; } else d.close(); } }, '지우기');
  const d = dialog(`「${a.name}」 자동 처리를 지울까요?`, el('p', {}, `맡기는 말과 살피는 명령이 함께 지워지고, 되살릴 수 없습니다. 이미 띄운 세션은 그대로 남습니다.${a.theirs ? ' 오르카에 걸린 같은 자동화도 그대로입니다.' : ''}`), el('p', { class: 'bar' }, no, yes, say));
  no.focus();
}
export const autoLine = (a: (typeof S.view.autos)[number]) => { const bad = a.bad >= (a.every >= 60 ? 1 : 3) || (!a.on && !!a.why); return { bad, text: bad ? (a.on ? (a.check ? '살피지 못함' : '띄우지 못함') : '멈춤') : a.on ? (a.at ? ago(a.at) : a.check ? '곧' : '켜짐') : '꺼짐' }; };

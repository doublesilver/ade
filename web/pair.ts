// 맥의 「폰」 창: 폰에서 여는 문을 켜고 끄고, 새 폰을 연결하고, 연결된 폰을 끊는다.
import type { PhoneView } from '../src/phone.ts';
import { before, el, kst, post } from './dom.ts';
import { ask, note } from './model.ts';
import { qrSvg } from './qr.ts';
import { dialog } from './windows.ts';

let now: PhoneView = { on: false, url: '', why: '', devices: [], asking: null };
/** 열려 있는 「폰」 창을 다시 그리는 일 */
let redraw: (() => void) | null = null;
/** 허락을 여쭙는 창과 그 요청 */
let asked: { id: string; box: HTMLDialogElement } | null = null;
const OS: Record<string, string> = { android: '안드로이드', iOS: '아이폰', macOS: '맥', windows: '윈도우', linux: '리눅스' };
const os = (s: string) => OS[s] ?? s;

/** 서버에서 온 소식 */
export function heard(v: PhoneView): void {
  now = v;
  if (asked && asked.id !== v.asking?.id) { asked.box.close(); asked = null; }
  if (v.asking && !asked) allow(v.asking);
  redraw?.();
}
function allow(a: NonNullable<PhoneView['asking']>): void {
  const phone = /^(android|ios)$/i.test(a.os), say = async (ok: boolean) => { for (const b of [yes, no]) b.disabled = true; if (await ask('phone-answer', { id: a.id, ok })) note(ok ? `「${a.name}」의 연결을 허락했습니다.` : '연결하지 않았습니다.'); box.close(); };
  const yes = el('button', { type: 'button', class: phone ? 'go' : '', onclick: () => void say(true) }, '연결하기'), no = el('button', { type: 'button', class: phone ? '' : 'go', onclick: () => void say(false) }, '연결하지 않기');
  const box = dialog('이 기기를 연결할까요?',
    el('p', { class: 'code', 'aria-label': `확인 숫자 ${a.code}` }, a.code),
    el('p', {}, '폰 화면에 보이는 숫자와 같을 때만 연결해 주세요.'),
    phone ? null : el('p', { class: 'warn' }, `폰이 아니라 ${os(a.os) || '알 수 없는'} 기기입니다. 직접 여신 것이 아니면 연결하지 마세요.`),
    el('ul', { class: 'facts' }, el('li', {}, `기기: ${a.name} (${os(a.os) || '종류 모름'})`), el('li', {}, `Tailscale 주소: ${a.ip}`), el('li', {}, '연결하시면 이 기기에서 세션을 보고 답하실 수 있습니다. 언제든 「폰」 창에서 끊으실 수 있습니다.')),
    el('p', { class: 'bar' }, ...(phone ? [yes, no] : [no, yes])));
  // 터미널에 치시던 중에 뜰 수 있다. 단추에 초점을 두면 치시던 Enter 가 허락이 된다
  const h = box.querySelector('h2')!;
  h.tabIndex = -1;
  h.focus();
  asked = { id: a.id, box };
}

/** 「폰」 단추 */
export function phones(): void {
  let ticket: { url: string; until: number } | null = null, busy = '', bad = '', drawn = '';
  const box = el('div', { class: 'phones' }), d = dialog('폰에서 열기', box);
  const run = async (what: string, body: object, doing: string) => { busy = doing; bad = ''; draw(); const r = await post<PhoneView>(what, body); busy = ''; bad = r.error ?? ''; draw(); return r.error ? null : r; };
  const draw = () => {
    if (!d.isConnected) return;
    if (!now.on || now.asking || (ticket && ticket.until < Date.now())) ticket = null;
    // 누르시는 사이에 새로 그리면 단추가 바뀌어 누르신 것이 사라진다. 「3분 전」이 바뀔 때와 새 소식이 있을 때만 그린다
    const key = JSON.stringify([now, ticket, busy, bad, Math.floor(Date.now() / 60_000)]);
    if (key === drawn) return;
    drawn = key;
    const button = (text: string, act: () => void, go = false) => el('button', { type: 'button', class: go ? 'go' : '', disabled: !!busy, onclick: act }, text);
    box.replaceChildren(...[
      el('p', { class: 'switch' }, el('b', {}, now.on ? '열려 있습니다' : '닫혀 있습니다'), el('button', { type: 'button', role: 'switch', class: 'toggle', 'aria-checked': String(now.on), 'aria-label': '폰에서 여는 문', disabled: !!busy, onclick: () => void run('phone', { on: !now.on }, now.on ? '닫는 중입니다…' : 'Tailscale 을 확인하고 여는 중입니다…') })),
      busy ? el('p', { class: 'src', role: 'status' }, busy) : null,
      bad || now.why ? el('p', { class: 'warn', role: 'alert' }, bad || now.why) : null,
      now.on ? el('p', { class: 'src' }, '주소: ', el('code', {}, now.url)) : null,
      el('ul', { class: 'facts' }, el('li', {}, '켜시면 은석님의 Tailscale 안에서만 이 주소로 ADE 가 열립니다. 인터넷에는 열리지 않습니다.'), el('li', {}, '이 맥에서 허락하신 폰만 들어오고, 폰에서는 셸에 글을 넣을 수 없습니다. 끄시면 바로 닫힙니다.')),
      now.on ? el('section', {}, el('h3', {}, '폰 연결하기'), ...(ticket
        ? [qrSvg(ticket.url), el('p', {}, '폰의 카메라로 찍어 여시면, 연결할지 이 화면에서 여쭙니다.'), el('p', { class: 'src' }, `${kst(ticket.until)}까지 한 번만 쓸 수 있습니다. 폰에 Tailscale 이 켜져 있어야 합니다.`)]
        : [el('p', { class: 'bar' }, button('QR 띄우기', () => void run('phone-ticket', {}, 'QR 을 만드는 중입니다…').then((r) => { ticket = r as unknown as typeof ticket; draw(); }), !now.devices.length))])) : null,
      el('section', {}, el('h3', {}, `연결된 폰 ${now.devices.length || '없음'}`), ...now.devices.map((x) => el('div', { class: 'device' },
        el('b', {}, x.name), el('small', {}, [os(x.os), x.here ? '지금 보고 계심' : `마지막 접속 ${before(x.seen)}`, x.push ? '알림 받음' : '알림 꺼짐', `${kst(x.born)}에 연결`].join(' · ')), button('끊기', () => void run('phone-drop', { id: x.id }, '끊는 중입니다…'))))),
    ].filter((x): x is HTMLElement => !!x));
  };
  redraw = draw;
  const tick = setInterval(draw, 15_000);
  d.addEventListener('close', () => { redraw = null; clearInterval(tick); if (ticket) void ask('phone-ticket', { off: true }); });
  draw();
}

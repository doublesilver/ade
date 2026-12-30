// 화면을 만드는 작은 도구들. 세션 글은 전부 글자로만 넣는다. 보고에 섞인 태그가 화면에서 실행되면 안 된다.
import type { Sent } from '../src/send.ts';
import { request } from './key.ts';

/** 폰 화면(phone.html)인가. 단축키도, 터미널에 치는 길도 없다 */
export const onPhone = globalThis.document?.documentElement.classList.contains('phone') ?? false; // 글을 다루는 시험은 화면 없이 이 파일을 부른다

type Kid = Node | string | null | undefined | false;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = String(v);
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v as EventListener);
    else if (k in n && typeof v !== 'string') (n as unknown as Record<string, unknown>)[k] = v;
    else n.setAttribute(k, String(v));
  }
  n.append(...kids.filter((x): x is Node | string => !!x));
  return n;
}
export const $ = (id: string) => document.getElementById(id)!;
/** 다시 그린다. 스크롤과, 자판으로 짚고 계시던 자리(data-key)는 그대로 둔다 */
export function fill(box: HTMLElement, ...kids: Node[]): void {
  const top = box.scrollTop, at = box.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
  box.replaceChildren(...kids);
  box.scrollTop = top;
  if (at !== undefined) [...box.querySelectorAll<HTMLElement>('[data-key]')].find((x) => x.dataset.key === at)?.focus({ preventScroll: true });
}
export const isOutside = (url: string) => /^(https?|ingstory):\/\//i.test(url);
export const link = (href: string, text: string) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

export const kst = (t: number) => new Date(t).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
/** 앞으로 올 때. 오늘이면 시각만 */
export const when = (t: number) => { const s = kst(t); return s.slice(0, -5) === kst(Date.now()).slice(0, -5) ? s.slice(-5) : s; };
export const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
/** 좁은 자리에 쓰는 지난 시간 */
export const ago = (t: number) => {
  const m = Math.max(0, Math.floor((Date.now() - t) / 60000));
  return !t ? '' : m < 1 ? '방금' : m < 60 ? `${m}분` : m < 1440 ? `${Math.floor(m / 60)}시간` : `${Math.floor(m / 1440)}일`;
};
export const before = (t: number) => { const a = ago(t); return a && a !== '방금' ? `${a} 전` : a; };
export const due = (d: string) => (!d ? '' : d < today() ? `기한 지남(${d.slice(5).replace('-', '/')})` : d === today() ? '오늘까지' : `${d.slice(5).replace('-', '/')}까지`);

/** cut: 말이 갔는지조차 모른다 */
export type Reply<T> = T & { error?: string; cut?: boolean };
export async function post<T extends object = object>(what: string, body: object = {}): Promise<Reply<T>> {
  const none = (error: string, cut: boolean) => ({ error, cut }) as Reply<T>;
  let r: Response;
  try { r = await request(`/api/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(onPhone ? 45_000 : 600_000) }); } catch { return none('서버와 끊겼습니다', true); }
  try { return await r.json() as Reply<T>; } catch { return none(r.status === 401 ? '열쇠가 맞지 않습니다. 앱을 껐다 켜 주세요' : `서버가 이상한 답을 했습니다(${r.status})`, r.ok || (r.status >= 502 && r.status <= 504)); } // 폰 앞에는 Tailscale 이 서 있다. 말을 넘긴 뒤에 맥과 끊겨도 502 를 준다
}
/** 답(send)이나 창에서 고르신 것(pick)을 보낸다. 연결이 끊기면 같은 번호(n)로 다시 묻는다. 서버는 같은 번호를 두 번 보내지 않고 처음 결과를 준다.
 *  폰은 지하철에서 몇 분씩 끊긴다. 그때 「모름」으로 끝내면 글이 사라지거나 다시 보내시게 되므로, 이어질 때까지 묻고 그동안 off 로 알린다 */
export async function deliver(what: 'send' | 'pick', body: { n: string; term: string; sid: string } & Record<string, unknown>, off?: () => void): Promise<Sent> {
  for (let end = Date.now() + 30_000, cut = false; ; await new Promise((ok) => setTimeout(ok, 1000))) {
    const r = await post<Sent>(what, body);
    if (r.how) return r;
    // 앞서 끊긴 말이 이미 닿았을 수 있다. 그 뒤의 거절을 「못 보냄」이라 하면 두 번 보내시게 된다
    if (!r.cut) return cut ? { how: 'unknown', why: `보내다 끊겨 갔는지 모릅니다. 대화에서 확인해 주세요 (${r.error})` } : { how: 'refused', why: r.error ?? '보내지 못했습니다' };
    cut = true;
    off?.();
    if (!onPhone && Date.now() > end) return { how: 'unknown', why: '서버와 끊겨 갔는지 모릅니다. 터미널에서 확인해 주세요' };
  }
}

/** 보고 원문: 자주 나오는 꼴(제목·목록·표·굵게·코드·링크)만 그린다 */
function inline(text: string): (Node | string)[] {
  const out: (Node | string)[] = [], re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|\[([^\]\n]+)\]\(([^)\s]+)\)|((?:https?|ingstory):\/\/[^\s<>)「」]+)/g;
  let i = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > i) out.push(text.slice(i, m.index));
    if (m[1]) out.push(el('code', {}, m[1].slice(1, -1)));
    else if (m[2]) out.push(el('strong', {}, ...inline(m[2].slice(2, -2))));
    else { const href = m[4] ?? m[5], label = m[3] ?? m[5]; out.push(isOutside(href) ? link(href, label) : `${label} (${href})`); }
    i = m.index + m[0].length;
  }
  if (i < text.length) out.push(text.slice(i));
  return out;
}
export function markdown(src: string): HTMLElement {
  const box = el('div', { class: 'md' }), L = src.split('\n'), table = (s: string) => /^\s*\|.*\|\s*$/.test(s);
  let list: HTMLElement | null = null;
  for (let i = 0; i < L.length; i++) {
    const s = L[i];
    if (/^\s*```/.test(s)) {
      const code: string[] = [];
      while (++i < L.length && !/^\s*```/.test(L[i])) code.push(L[i]);
      box.append(el('pre', {}, el('code', {}, code.join('\n'))));
      list = null;
    } else if (table(s)) {
      const rows: string[][] = [];
      for (; i < L.length && table(L[i]); i++) rows.push(L[i].trim().slice(1, -1).split('|').map((x) => x.trim()));
      i--;
      const cells = rows.filter((r) => !r.every((x) => /^:?-+:?$/.test(x)));
      box.append(el('div', { class: 'wide' }, el('table', {}, ...cells.map((r, n) => el('tr', {}, ...r.map((x) => el(n ? 'td' : 'th', {}, ...inline(x))))))));
      list = null;
    } else if (/^\s*([-*•]|\d+[.)])\s+/.test(s)) {
      const ol = /^\s*\d/.test(s), text = s.replace(/^\s*([-*•]|\d+[.)])\s+/, '');
      if (!list || (list.tagName === 'OL') !== ol) box.append((list = el(ol ? 'ol' : 'ul', ol ? { start: String(parseInt(s.trim(), 10)) } : {})));
      list.append(el('li', {}, ...inline(text)));
    } else if (!s.trim()) list = null;
    else if (/^#{1,6}\s/.test(s)) { box.append(el('h4', {}, ...inline(s.replace(/^#+\s/, '')))); list = null; }
    else if (/^\s*>/.test(s)) { box.append(el('blockquote', {}, ...inline(s.replace(/^\s*>\s?/, '')))); list = null; }
    else if (/^\s*(-{3,}|_{3,})\s*$/.test(s)) list = null;
    else if (list && /^\s+/.test(s)) list.lastElementChild!.append(document.createElement('br'), ...inline(s.trim()));
    else { box.append(el('p', {}, ...inline(s))); list = null; }
  }
  return box;
}

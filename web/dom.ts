// 화면을 만드는 작은 도구들. 세션 글은 전부 글자로만 넣는다. 보고에 섞인 태그가 화면에서 실행되면 안 된다.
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
export const isOutside = (url: string) => /^(https?|ingstory):\/\//i.test(url);
export const link = (href: string, text: string) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

export const kst = (t: number) => new Date(t).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
export const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
/** 좁은 자리에 쓰는 지난 시간 */
export const ago = (t: number) => {
  const m = Math.max(0, Math.floor((Date.now() - t) / 60000));
  return !t ? '' : m < 1 ? '방금' : m < 60 ? `${m}분` : m < 1440 ? `${Math.floor(m / 60)}시간` : `${Math.floor(m / 1440)}일`;
};
export const before = (t: number) => { const a = ago(t); return a && a !== '방금' ? `${a} 전` : a; };
export const due = (d: string) => (!d ? '' : d < today() ? `기한 지남(${d.slice(5).replace('-', '/')})` : d === today() ? '오늘까지' : `${d.slice(5).replace('-', '/')}까지`);

export type Reply<T> = T & { error?: string };
export async function post<T extends object = object>(what: string, body: object = {}): Promise<Reply<T>> {
  try {
    const r = await fetch(`/api/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return await r.json() as Reply<T>;
  } catch { return { error: '서버와 끊겼습니다' } as Reply<T>; }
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

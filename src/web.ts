// 세션이 브라우저로 보는 화면을 은석님께 보이고, 주소를 넣거나 창으로 여시게 한다. 세션이 쓰는 명령과 같은 길(browser/main.ts)로 시켜, 탭의 주인과 막는 규칙이 하나다.
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { own, screen } from './browser/stream.ts';
import { sealOf } from './state.ts';

/** 화면에 보일 것. 연 화면이 없으면 page 가 비어 있다 */
export type Web = { page: string; url: string; title: string; tabs: { page: string; url: string; title: string }[];
  /** 세션이 지금 쓰는 탭 */
  current: string;
  /** 달라고 한 탭이 닫혔다 */
  gone: boolean; wide: number; high: number; jpeg: string; dialog?: { type: string; message: string } | null };
export async function web(term: string, page: string): Promise<Web> {
  const s = await screen(term, page), mine = own(term), rest = { current: mine[0]?.id ?? '', gone: !!page && !mine.some((p) => p.id === page) };
  return s ? { ...rest, page: s.page, url: s.url, title: s.title, tabs: s.tabs, wide: s.wide, high: s.high, jpeg: s.jpeg?.toString('base64') ?? '', dialog: s.dialog } : { ...rest, page: '', url: '', title: '', tabs: [], wide: 0, high: 0, jpeg: '', dialog: null };
}

const GO: Record<string, (page: string, text: string) => string[]> = {
  open: (_, url) => ['tab', 'create', '--url', url], goto: (p, url) => ['goto', '--url', url, '--page', p],
  back: (p) => ['back', '--page', p], forward: (p) => ['forward', '--page', p], reload: (p) => ['reload', '--page', p], close: (p) => ['tab', 'close', '--page', p],
  window: (p) => ['tab', 'switch', '--page', p, '--focus'],
  accept: (p, text) => ['dialog', 'accept', '--page', p, ...(text ? ['--text', text] : [])], dismiss: (p) => ['dialog', 'dismiss', '--page', p],
};
const WHY: Record<string, string> = {
  browser_dialog_opened: '페이지가 확인창을 띄웠습니다', browser_no_dialog: '지금 떠 있는 확인창이 없습니다', browser_dialog_open: '확인창이 떠 있어 먼저 그 창에 답하셔야 합니다', browser_tab_not_found: '닫힌 웹 화면입니다', browser_no_tab: '닫힌 웹 화면입니다',
};
/** note: 했지만 뜻대로 되지 않은 까닭 */
export function steer(term: string, go: string, page: string, text: string): Promise<{ page: string; note: string }> {
  if (!Object.hasOwn(GO, go)) throw new Error('없는 기능');
  const args = GO[go](page, text);
  return new Promise((ok, no) => {
    execFile(process.execPath, [join(import.meta.dirname, 'browser', 'main.ts'), ...args, '--json'], { env: { ...process.env, ORCA_TERMINAL_HANDLE: term, ADE_SEAL: sealOf(term), ...go === 'window' ? { ADE_BROWSER_BY_HAND: '1' } : {} }, timeout: 90_000, maxBuffer: 4 << 20 }, (_e, out, err) => {
      let r: { ok?: boolean; result?: { browserPageId?: string }; error?: { code: string; message: string } } = {};
      try { r = JSON.parse(out); } catch { /* 아래에서 알린다 */ }
      if (!r.ok) return no(new Error(WHY[r.error?.code ?? ''] ?? r.error?.message ?? '브라우저가 답하지 않습니다'));
      ok({ page: r.result?.browserPageId ?? page, note: /^note: (.*)$/m.exec(err)?.[1] ?? '' });
    });
  });
}

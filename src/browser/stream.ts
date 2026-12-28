// 터미널 번호 → 그 세션이 보고 있는 화면 한 장, 그리고 은석님이 거기에 직접 누르고 치신 것. 열쇠를 거친 ADE 서버만 부른다.
// agent-browser 의 stream 은 열쇠가 없어(127.0.0.1 의 아무 프로그램이 조작까지 한다) 쓰지 않고, 크롬에 바로 묻는다.
// 보는 것은 쓰는 것으로 치지 않는다. 화면을 켜 두어도 30분 뒤에는 꺼진다.
import { ab } from './agent.ts';
import { attach, BrowserError } from './cdp.ts';
import { pages, running, type Page } from './state.ts';
import { adopt, touchTab } from './tabs.ts';

export type Screen = {
  page: string; profile: string; url: string; title: string;
  /** 이 터미널의 탭들. 연 차례대로다 */
  tabs: { page: string; url: string; title: string }[];
  /** 화면의 크기(CSS px). 누르신 자리를 페이지의 자리로 바꿀 때 쓴다 */
  wide: number; high: number;
  /** 확인창이 떠 있으면 크롬이 그림을 주지 않아 null 이다 */
  jpeg: Buffer | null;
  /** 페이지가 띄운 확인창. 떴는지 묻지 못했으면 없다 */
  dialog?: { type: string; message: string } | null;
};
/** 세션이 지금 쓰는 탭이 맨 앞이다 */
export const own = (terminal: string): Page[] => pages().filter((p) => p.owner === terminal).sort((a, b) => b.at - a.at || a.seq - b.seq);

export async function screen(terminal: string, want = '', quality = 70): Promise<Screen | null> {
  const profile = (own(terminal).find((p) => p.id === want) ?? own(terminal)[0])?.profile, chrome = profile ? await running(profile) : null;
  if (!chrome) return null;
  try {
    // 누르신 링크가 새 탭으로 열렸으면 그 탭도 이 세션 것이다
    const infos = await adopt(profile!, chrome), all = own(terminal).filter((p) => infos.has(p.target)), page = all.find((p) => p.id === want) ?? all[0];
    if (!page) return null;
    const { url, title } = infos.get(page.target)!, tab = await attach(chrome.cdp, page.target);
    const [size, shot] = await Promise.all([
      tab.send('Page.getLayoutMetrics', {}, 3000).catch(() => null),
      tab.send('Emulation.setFocusEmulationEnabled', { enabled: true }, 3000).then(() => tab.send('Page.captureScreenshot', { format: 'jpeg', quality }, 3000)).catch(() => null),
    ]);
    const { clientWidth: wide = 0, clientHeight: high = 0 } = size?.cssLayoutViewport ?? {};
    // 창의 글은 그 탭에 먼저 붙어 있던 데몬만 안다
    const d = shot || !page.ab ? null : await ab(page, ['dialog', 'status'], 5000).then((r) => r.data, () => null);
    return {
      page: page.id, profile: page.profile, url, title, wide, high, jpeg: shot ? Buffer.from(shot.data, 'base64') : null, dialog: d?.hasDialog ? { type: String(d.type), message: String(d.message ?? '') } : shot || d ? null : undefined,
      tabs: all.sort((a, b) => a.seq - b.seq).map((p) => ({ page: p.id, url: infos.get(p.target)!.url, title: infos.get(p.target)!.title })),
    };
  } catch { return null; } finally { chrome.cdp.close(); }
}

export type Act = { kind: 'click'; x: number; y: number; n: number } | { kind: 'wheel'; x: number; y: number; dx: number; dy: number } | { kind: 'text'; text: string } | { kind: 'key'; key: string; shift: boolean };
const KEYS: Record<string, number> = { Enter: 13, Tab: 9, Backspace: 8, Delete: 46, Escape: 27, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, PageUp: 33, PageDown: 34 };
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-20_000, Math.min(20_000, v)) : 0);

/** 누르신 자리가 비밀번호 칸인가. 페이지의 스크립트를 거치지 않고 크롬에 묻는다. 누르신 자리는 화면 좌표, 크롬이 받는 것은 문서 좌표다 */
async function password(tab: Awaited<ReturnType<typeof attach>>, x: number, y: number): Promise<boolean> {
  try {
    const { pageX, pageY } = (await tab.send('Page.getLayoutMetrics', {}, 2000)).cssVisualViewport;
    const { backendNodeId } = await tab.send('DOM.getNodeForLocation', { x: Math.round(x + pageX), y: Math.round(y + pageY) }, 2000);
    const { node } = await tab.send('DOM.describeNode', { backendNodeId }, 2000);
    return node.nodeName === 'INPUT' && (node.attributes as string[]).some((v, i, a) => i % 2 === 1 && a[i - 1] === 'type' && v.toLowerCase() === 'password');
  } catch { return false; }
}

/** secret: 비밀번호 칸을 누르셨으면 그 탭의 프로필 */
export async function hand(terminal: string, page: string, acts: Act[]): Promise<{ secret?: string }> {
  const p = own(terminal).find((x) => x.id === page), chrome = p && await running(p.profile);
  if (!p || !chrome) throw new Error('닫힌 웹 화면입니다');
  let secret: string | undefined;
  try {
    const tab = await attach(chrome.cdp, p.target);
    // 누르신 것이 확인창을 띄우면 그 창을 닫을 때까지 답이 없다. 다음 그림에서 창이 떴다고 알린다
    const send = (method: string, params: object) => tab.send(method, params, 2000).catch((e) => { if ((e as BrowserError).code !== 'browser_timeout') throw e; });
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    for (const a of acts) {
      if (a.kind === 'click') {
        const at = { x: num(a.x), y: num(a.y), button: 'left', clickCount: Math.max(1, Math.min(3, num(a.n))) };
        await send('Input.dispatchMouseEvent', { ...at, type: 'mouseMoved', button: 'none' });
        if (await password(tab, at.x, at.y)) secret = p.profile;
        await send('Input.dispatchMouseEvent', { ...at, type: 'mousePressed', buttons: 1 });
        await send('Input.dispatchMouseEvent', { ...at, type: 'mouseReleased' });
      } else if (a.kind === 'wheel') await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: num(a.x), y: num(a.y), deltaX: num(a.dx), deltaY: num(a.dy) });
      else if (a.kind === 'text') await send('Input.insertText', { text: String(a.text).slice(0, 100_000) });
      else if (a.key === 'SelectAll') await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', modifiers: 4, commands: ['selectAll'] });
      else if (Object.hasOwn(KEYS, a.key)) {
        const e = { key: a.key, code: a.key, windowsVirtualKeyCode: KEYS[a.key], modifiers: a.shift ? 8 : 0 };
        await send('Input.dispatchKeyEvent', { ...e, ...(a.key === 'Enter' ? { type: 'keyDown', text: '\r' } : { type: 'rawKeyDown' }) });
        await send('Input.dispatchKeyEvent', { ...e, type: 'keyUp' });
      }
    }
    touchTab(p);
    return { secret };
  } finally { chrome.cdp.close(); }
}

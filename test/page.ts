// 화면 시험의 틀: 서버를 세우고 진짜 크롬으로 열어 사람처럼 누르고 친다. 서버와 상주 프로세스는 진짜이고 Claude 만 가짜다.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chrome } from './chrome.ts';
import { rig } from './rig.ts';

export const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** 카드의 답 칸 */
export const TEXT = `document.querySelector('.card .out textarea')`;
export const answer = `${TEXT}?.value`;
const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 }, NAMED: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Equal: '=', Minus: '-' };
const js = JSON.stringify;

export async function page({ args, ...o }: Parameters<typeof rig>[0] & { /** 크롬에 더 줄 인자 */ args?: string[] } = {}) {
  execFileSync(process.execPath, [new URL('../scripts/build.mjs', import.meta.url).pathname]);
  const r = await rig(o), { hub, wait, row, card } = r, web = await r.serve(), c = await chrome(args);
  hub.start();
  const size = (width: number, height: number) => c.cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await size(1440, 900);
  await c.cmd('Emulation.setFocusEmulationEnabled', { enabled: true });
  // 터미널에서 여실 때와 같은 길로 들어간다. 열쇠는 이 탭에 남는다
  await c.cmd('Page.navigate', { url: web.url() });
  await c.until(`!!sessionStorage.getItem('key')`);

  const go = async (path = '/') => { await c.cmd('Page.navigate', { url: r.at() + path }); await c.until(`document.getElementById('alert')?.hidden && document.querySelectorAll('.sess').length === ${hub.view.rows.length}`); };
  const key = async (code: string, ...mods: (keyof typeof MOD)[]): Promise<void> => {
    const k = NAMED[code] ?? code.replace(/^(Key|Digit)/, '').replace(/^[A-Z]$/, (x) => x.toLowerCase()), plain = code === 'Enter' && !mods.length;
    const e = { code, key: k, modifiers: mods.reduce((n, m) => n | MOD[m], 0), windowsVirtualKeyCode: { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38 }[code] ?? k.toUpperCase().charCodeAt(0) };
    await c.cmd('Input.dispatchKeyEvent', { type: plain ? 'keyDown' : 'rawKeyDown', ...e, ...(plain ? { text: '\r' } : {}) });
    await c.cmd('Input.dispatchKeyEvent', { type: 'keyUp', ...e });
  };
  const type = (text: string) => c.cmd('Input.insertText', { text });
  const mouse = (kind: 'Pressed' | 'Released' | 'Moved', [x, y]: number[], clickCount = 1) => c.cmd('Input.dispatchMouseEvent', { type: `mouse${kind}`, x, y, button: 'left', buttons: 1, clickCount });
  /** 요소의 가운데. 화면 밖이면 보이게 굴린다 */
  const spot = async (sel: string): Promise<number[]> => { await c.until(`!!document.querySelector(${js(sel)})`); return c.js(`(() => { const e = document.querySelector(${js(sel)}); e.scrollIntoView({ block: 'nearest' }); const q = e.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; })()`); };
  const click = async (sel: string) => { const at = await spot(sel); await mouse('Pressed', at); await mouse('Released', at); };
  const press = (text: string, at = '.card') => c.js(`[...document.querySelectorAll('${at} button')].find((b) => b.textContent.startsWith(${js(text)})).click()`);

  const say = (term: string, text: string) => hub.answer({ term, sid: row(term)!.sid, ids: [], text });
  /** 세션이 받은 말. 일하는 중이라 줄만 선 것도 받은 것이다 */
  const got = (term: string): string[] => {
    const out: string[] = [], queued: string[] = [];
    for (const l of readFileSync(join(r.home, '.claude/projects/x', `${row(term)!.sid}.jsonl`), 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x))) {
      // 여러 줄을 붙여 넣은 부분은 꼬리표로 감싸여 적힌다
      const text = (l.type === 'user' ? typeof l.message.content === 'string' ? l.message.content : '' : l.operation === 'enqueue' ? l.content as string : '').replace(/\n\n<pasted_content[^>]*>\n([\s\S]*?)\n<\/pasted_content[^>]*>/g, '$1');
      if (!text) continue;
      if (l.type === 'user' && queued.includes(text)) queued.splice(queued.indexOf(text), 1);
      else { out.push(text); if (l.type !== 'user') queued.push(text); }
    }
    return out;
  };
  const folder = join(r.home, 'projects/가나'), entry = (term: string) => `#asks .entry[data-key="${term}"]`;
  return {
    ...r, c, web, folder, size, go, key, type, mouse, spot, click, press, say, got, entry,
    /** 세션을 띄워 물음 두 개를 올린다 */
    asks: async (text = '물어봐'): Promise<string> => { const t = await r.claude(folder); await say(t, text); await wait(() => card(t)?.items.length && row(t)?.state === 'idle', `${text} 물음`); return t; },
    /** 할 말을 마치고 쉬는 세션 */
    rested: async (): Promise<string> => { const t = await r.claude(folder); await say(t, '안녕'); await wait(() => card(t)?.lane === '끝남' && row(t)?.state === 'idle', '쉼'); return t; },
    /** 결재함에서 그 카드를 고르고 답 칸에 쓴다 */
    write: async (term: string, text = '') => { await c.js(`(() => { const d = document.querySelector('#asks details'); if (d) d.open = true; })()`); await click(entry(term)); await c.until(`!!${TEXT}`); await c.js(`${TEXT}.focus(); ${TEXT}.setSelectionRange(9999, 9999)`); if (text) await type(text); },
    /** 비우고 칸에서 나온다 */
    wipe: () => c.js(`(() => { const t = ${TEXT}; t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); t.blur(); })()`),
    picked: () => c.js(`document.querySelector('#asks [aria-current="true"]')?.dataset.key ?? ''`) as Promise<string>,
    /** 지금 초점이 있는 터미널 */
    focused: () => c.js(`document.activeElement?.closest('.pane')?.dataset.term ?? ''`) as Promise<string>,
    end: async () => { c.close(); await r.close(); },
  };
}

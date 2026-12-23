// term.test.ts 가 화면 없는 크롬과 숨긴 Electron 에서 여는 쪽. 칸을 열고, 무엇이 나갔는지 적어 둔다.
import { Terminal } from '@xterm/xterm';
import { openTerm, tidy, type TermHooks, type TermView } from '../web/term.ts';
import { keyText } from '../web/keys.ts';
import { Wire, type Tell, type TermEvent } from '../web/wire.ts';

type Pane = { view: TermView; told: Tell[]; feed(e: TermEvent): void; notes: string[]; links: string[]; copies: string[]; saved: string[]; term: Terminal };
const panes: Record<string, Pane> = {};
/** 칸 안의 xterm. 바깥으로 내지 않는 것이라 여는 순간에 붙잡는다 */
let made: Terminal | null = null;
const open = Terminal.prototype.open;
Terminal.prototype.open = function (el) { made = this; open.call(this, el); };
let live: Wire | null = null;

function pane(id: string, o: { live?: boolean; style?: string; save?: 'fail' } = {}): Pane {
  const told: Tell[] = [], notes: string[] = [], links: string[] = [], copies: string[] = [], saved: string[] = [];
  let feed: (e: TermEvent) => void = () => {};
  if (o.live) live ??= new Wire();
  const real = live!;
  const wire = (o.live
    ? { get up() { return real.up; }, tell: (m: Tell) => { told.push(m); real.tell(m); }, watch: (i: string, on: (e: TermEvent) => void) => real.watch(i, (e) => { feed = on; on(e); }) }
    : { up: true, tell: (m: Tell) => { told.push(m); }, watch: (_: string, on: (e: TermEvent) => void) => { feed = on; return () => { feed = () => {}; }; } }) as unknown as Wire;
  const hooks: TermHooks = {
    link: (u) => { links.push(u); },
    note: (t) => { notes.push(t); },
    savePicture: async (b) => { if (o.save) throw new Error('디스크가 가득 찼습니다'); saved.push(b.type); return `/private/tmp/그림 ${saved.length}.png`; },
    pathOf: (f) => (f as File & { at?: string }).at ?? '',
    copied: (t) => { copies.push(t); },
  };
  const view = openTerm(id, wire, hooks);
  view.el.style.cssText = o.style ?? 'width:900px;height:400px';
  document.body.append(view.el);
  view.fit();
  const box = view.el.querySelector('.xterm');
  if (!box) throw new Error('칸이 열리지 않았습니다');
  return (panes[id] = { view, told, feed: (e) => feed(e), notes, links, copies, saved, term: made! });
}
/** 나간 글만 잇는다. 초점 알림은 뺀다 */
const typed = (id: string) => panes[id].told.filter((m) => m.do === 'type').map((m) => (m as { d: string }).d).join('').replace(/\x1b\[[IO]/g, '');
const clear = (id: string) => { panes[id].told.length = 0; };
const area = (id: string) => panes[id].view.el.querySelector('textarea')!;
/** 진짜 클립보드 대신 쓰는 가짜 사건 */
function clip(id: string, type: 'copy' | 'paste', put: { text?: string; files?: { name: string; type: string; at?: string; bytes?: number }[] } = {}): string | null {
  const data = new DataTransfer();
  if (put.text) data.setData('text/plain', put.text);
  for (const f of put.files ?? []) data.items.add(Object.assign(new File([new Uint8Array(f.bytes ?? 8)], f.name, { type: f.type }), { at: f.at }));
  // DataTransfer 를 거치면 파일에 붙여 둔 자리가 사라져, 이름으로 다시 단다
  for (const f of data.files) Object.assign(f, { at: put.files?.find((x) => x.name === f.name)?.at });
  const e = new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true });
  area(id).dispatchEvent(e);
  return type === 'copy' ? (e.defaultPrevented ? data.getData('text/plain') : null) : null;
}
function drop(id: string, files: { name: string; type: string; at?: string }[]): void {
  const data = new DataTransfer();
  for (const f of files) data.items.add(new File([new Uint8Array(8)], f.name, { type: f.type }));
  const list = [...data.files].map((f, i) => Object.assign(f, { at: files[i].at }));
  Object.defineProperty(data, 'files', { get: () => list });
  panes[id].view.el.querySelector('.xterm-screen')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
}
const term = (id: string) => panes[id].term;
const text = (id: string) => { const b = term(id).buffer.active; return Array.from({ length: b.length }, (_, y) => b.getLine(y)!.translateToString(true)).join('\n').trimEnd(); };
let blocker = 0;
Object.assign(window, {
  panes, pane, term, text, typed, clear, area, clip, drop, tidy, keyText,
  /** 40ms 마다 100ms 씩 화면을 막는다 */
  busy: (on: boolean) => { clearInterval(blocker); if (on) blocker = window.setInterval(() => { const end = performance.now() + 100; while (performance.now() < end); }, 40); },
});

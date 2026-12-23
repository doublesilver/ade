// 터미널 한 칸을 그린다. 붙들고 되살리는 일은 상주 프로세스(src/host.ts)가 하고, 여기는 받은 대로 그리고 친 것을 보낸다.
// 보이는 동안만 존재한다. 숨은 채 쌓아 두면 WebGL 이 한 화면에 16개까지만 살아서 보던 칸이 꺼진다.
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import { refreshOnReturn, type Refresh } from './ime/refresh.ts';
import { textKeys, type TextKeys } from './ime/text.ts';
import { keyText, letter } from './keys.ts';
import type { Wire } from './wire.ts';

export type TermHooks = {
  /** 터미널 속 주소를 눌렀을 때. 열지는 부르는 쪽이 정한다 */
  link(url: string, at: MouseEvent): void;
  /** 화면 아래에 잠깐 보일 한 줄(붙여넣기 실패 등) */
  note(text: string): void;
  /** 그림을 파일로 저장하고 그 자리를 돌려준다 */
  savePicture(picture: Blob): Promise<string>;
  /** 끌어다 놓은 파일의 진짜 자리. 알 수 없으면 '' */
  pathOf(file: File): string;
  copied?(text: string): void;
};
export type TermView = {
  readonly id: string; readonly el: HTMLElement;
  focus(): void; fit(): void; zoom(px: number): void;
  /** 화면 속 찾기. 찾으면 true */
  find(text: string, back?: boolean): boolean; endFind(): void;
  selection(): string; paste(text: string): void; dispose(): void;
};

/** 공개된 길이 없어 안쪽을 들여다본다. xterm 판을 올리면 term 시험의 키와 한글이 먼저 깨진다 */
type Core = { coreService: { kittyKeyboard: { flags: number } }; _compositionHelper?: { isComposing: boolean; hasPendingCompositionFinalization: boolean; blur(): void }; linkifier?: { currentLink?: object; _activeLine: number; _lastBufferCell?: object; _handleMouseMove(e: MouseEvent): void } };

const FONT = '"SF Mono", Menlo, Monaco, "Symbols Nerd Font Mono", monospace';
/** Ghostty Default Style Dark */
const THEME = {
  background: '#282c34', foreground: '#ffffff', cursor: '#ffffff', cursorAccent: '#282c34', selectionBackground: '#5a7898', selectionForeground: '#ffffff',
  overviewRulerBorder: '#282c34', // 비워 두면 오른쪽 끝에 글자색 세로줄이 선다
  black: '#1d1f21', red: '#cc6666', green: '#b5bd68', yellow: '#f0c674', blue: '#81a2be', magenta: '#b294bb', cyan: '#8abeb7', white: '#c5c8c6',
  brightBlack: '#666666', brightRed: '#d54e53', brightGreen: '#b9ca4a', brightYellow: '#e7c547', brightBlue: '#7aa6da', brightMagenta: '#c397d8', brightCyan: '#70c0b1', brightWhite: '#eaeaea',
};
/** 주소 바로 뒤에 붙은 「에서」「를」까지 주소로 읽지 않게 한글과 겹화살괄호 앞에서 끊는다 */
const URL_TEXT = /(?:https?|ingstory):\/\/[^\s"'!*(){}|\\^<>`\u1100-\u11ff\u3000-\u318f\uac00-\ud7a3\uff00-\uffef…]*[^\s"':;,.!?{}|\\^~[\]`()<>\u1100-\u11ff\u3000-\u318f\uac00-\ud7a3\uff00-\uffef…]/i;
const PASTE_MAX = 5_000_000;
/** Claude 가 [Image #1] 로 바꿔 주는 것만. 나머지는 경로 그대로 남으므로 보통 파일처럼 띄어 붙인다 */
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;

/** 고른 글에서 Claude 가 넣은 앞 여백과 줄 끝 빈칸을 뗀다. from 은 첫 줄을 몇 번째 칸부터 골랐는지 */
export function tidy(text: string, from = 0): string {
  const [first, ...rest] = text.split('\n').map((l) => l.trimEnd());
  const lead = (l: string) => /^ */.exec(l)![0].length;
  const gutter = Math.min(...rest.filter(Boolean).map(lead), first ? from + lead(first) : Infinity);
  if (!Number.isFinite(gutter)) return '';
  return [first.slice(Math.max(0, gutter - from)), ...rest.map((l) => l.slice(gutter))].join('\n');
}
/** 셸과 Claude 가 같은 파일로 읽게 빈칸과 특수문자를 막는다. 줄바꿈이 든 이름은 막을 길이 없다 */
const quote = (path: string) => (/[\x00-\x1f\x7f]/.test(path) ? '' : path.replace(/[^a-zA-Z0-9_./@:\-\u0080-\uffff]/g, '\\$&'));

export function openTerm(id: string, wire: Wire, hooks: TermHooks, px = 14): TermView {
  const el = document.createElement('div');
  el.className = 'term';
  const term = new Terminal({
    allowProposedApi: true, logLevel: 'error', fontFamily: FONT, fontSize: px, fontWeight: 500, fontWeightBold: 700, lineHeight: 1, theme: THEME,
    cursorStyle: 'block', cursorBlink: true, cursorInactiveStyle: 'outline', showCursorImmediately: true,
    scrollback: 5000, scrollSensitivity: 1.15, fastScrollSensitivity: 5, scrollOnUserInput: true, scrollbar: { width: 7 },
    macOptionIsMeta: false, macOptionClickForcesSelection: true, drawBoldTextInBrightColors: true,
    altClickMovesCursor: false, // 켜 두면 Option 을 누르고 누르기만 해도 화살표가 여러 번 나가 Claude 의 고르기 창이 움직인다
    vtExtensions: { kittyKeyboard: true, colorSchemeQuery: false },
    linkHandler: { activate: (e, url) => link(e, url), hover: () => { over = true; }, leave: () => { over = false; }, allowNonHttpProtocols: true },
  });
  const core = (term as unknown as { _core: Core })._core, kitty = () => core.coreService.kittyKeyboard.flags > 0;
  const fitter = new FitAddon(), search = new SearchAddon();
  term.loadAddon(fitter);
  term.loadAddon(search);
  term.loadAddon(new UnicodeGraphemesAddon()); // 글자 폭을 상주 프로세스와 똑같이 재야 한다
  term.loadAddon(new WebLinksAddon((e, url) => link(e, url), { urlRegex: URL_TEXT, hover: () => { over = true; }, leave: () => { over = false; } }));

  const type = (d: string) => { if (d) wire.tell({ do: 'type', id, d }); };
  /** 끝났지만 아직 나가지 않은 조합 글자를 지금 보낸다. 뒤에 오는 것이 앞지르지 않게 */
  const settle = () => { if (core._compositionHelper?.isComposing && document.activeElement === term.textarea) refresh?.finish(); else core._compositionHelper?.blur(); };
  let ime: TextKeys | null = null, refresh: Refresh | null = null, gone = false;

  // 터미널에 묻는 말의 답은 상주 프로세스가 한다. 여기서도 답하면 두 번 가서 입력 칸에 이상한 글자가 섞인다
  const p = term.parser, mute = () => true, asks = (d: string) => /(^|;)\?(;|$)/.test(d);
  for (const q of [{ final: 'c' }, { prefix: '>', final: 'c' }, { prefix: '=', final: 'c' }, { final: 'n' }, { prefix: '?', final: 'n' }, { prefix: '>', final: 'q' }, { final: 't' }, { prefix: '?', final: 'u' }, { intermediates: '$', final: 'p' }, { prefix: '?', intermediates: '$', final: 'p' }]) p.registerCsiHandler(q, mute);
  p.registerDcsHandler({ intermediates: '$', final: 'q' }, mute);
  for (const code of [4, 10, 11, 12]) p.registerOscHandler(code, asks);
  p.registerOscHandler(7501, mute);
  p.registerOscHandler(52, (d) => { clip(d); return true; });

  /** 앞에 온 글을 다 그린 그 자리에서 한다 */
  const inOrder = (f: () => void) => term.write(new Uint8Array(0), f);
  const draw = (d: string, size = d.length) => term.write(d, () => wire.tell({ do: 'ack', id, size }));
  const unwatch = wire.watch(id, (e) => {
    if (e.ev === 'out') return draw(e.d);
    // resize 는 밀린 글을 옛 크기로 다 그린 뒤에 크기를 바꾼다. 앞선 글의 콜백에서 부르면 뒤에 온 글까지 옛 크기로 그린다
    if (e.ev === 'size') return term.resize(e.cols, e.rows);
    if (e.ev === 'exit') return inOrder(() => { term.options.disableStdin = true; });
    term.resize(e.cols, e.rows);
    // 비우기와 되살리기를 한 덩이로 준다. 나누면 그 틈에 친 Shift+Enter 가 확장 키 없이 나간다
    draw(`\x1bc${e.d}`, e.d.length);
    inOrder(() => { term.options.disableStdin = false; }); // 끝난 칸을 되살리면 같은 번호로 새 화면이 온다
    fit(); // 이어지기 전에 보낸 크기는 닿지 않았다
  });

  // 주소를 누른 것은 Claude 에 알리지 않는다. 알리면 양쪽이 다 연다. 끌어서 고르는 것이면 붙들어 둔 것을 그대로 넘긴다
  let over = false, press: { x: number; y: number; held: string[]; taken: boolean } | null = null;
  const letGo = () => { const was = press; press = null; if (was && !was.taken) was.held.forEach(type); };
  function link(e: MouseEvent, url: string): void {
    if (!press || !/^(https?|ingstory):/i.test(url)) return;
    press.taken = true;
    hooks.link(url, e);
  }
  /** 마지막으로 알린 초점 */
  let told = '';
  /** 잠깐 놓은 사이에 화면이 새로 왔거나 정말 떠났으면, 그때 버린 알림을 지금 상태로 보낸다 */
  const catchUp = () => {
    const now = document.activeElement === term.textarea && document.hasFocus() ? '\x1b[I' : '\x1b[O';
    if (term.modes.sendFocusMode && now !== told) type(told = now);
  };
  term.onData((d) => {
    if (/^\x1b\[[IO]$/.test(d)) { if (refresh?.busy) return; told = d; }
    if (press && /^\x1b\[<\d+;\d+;\d+[Mm]$/.test(d)) return void press.held.push(d);
    type(d);
  });
  term.onBinary(type);

  term.attachCustomKeyEventHandler((e) => {
    if (e.defaultPrevented) return false;
    if (ime?.claim(e)) return false;
    // 입력기가 쥔 키다. 조합을 끝낸 Enter·Esc·화살표는 크롬이 진짜 키로 한 번 더 준다
    if (e.isComposing || e.keyCode === 229) return e.type === 'keydown' && !core._compositionHelper?.isComposing;
    if (e.type === 'keypress') return true;
    const down = e.type === 'keydown', cmd = e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey ? letter(e) : '';
    if (down && cmd === 'c' && term.hasSelection()) { e.preventDefault(); if (!document.execCommand('copy')) hooks.note('복사하지 못했습니다. 다시 골라서 복사해 주세요.'); return false; }
    if (down && cmd === 'a') { e.preventDefault(); term.selectAll(); return false; }
    const d = keyText(e, kitty());
    if (d === undefined) return true;
    if (down && (d || e.ctrlKey)) e.preventDefault(); // 나머지 ⌘ 조합은 메뉴와 브라우저가 마저 받아야 한다(⌘V 도 여기로 지나간다)
    if (down && d) { settle(); term.input(d); }
    return false;
  });

  const selection = () => tidy(term.getSelection(), term.getSelectionPosition()?.start.x);
  /** OSC 52: 프로그램이 복사해 달라고 한 글. 읽어 달라는 부탁(?)은 들어주지 않는다 */
  function clip(d: string): void {
    const body = d.slice(d.indexOf(';') + 1).replace(/\s/g, '');
    if (body === '?' || !body) return;
    let text = '';
    try { text = new TextDecoder().decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0))); } catch { return; }
    if (!text) return;
    Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => hooks.copied?.(text), () => hooks.note('Claude 가 복사한 글을 클립보드에 넣지 못했습니다. 이 창을 앞에 두고 다시 복사해 주세요.'));
  }

  const ready = () => {
    if (gone) return false;
    if (!wire.up) { hooks.note('서버와 끊겨 있어 붙여 넣지 못했습니다. 다시 이어지면 한 번 더 해 주세요.'); return false; }
    if (term.options.disableStdin) { hooks.note('이미 끝난 터미널이라 붙여 넣을 수 없습니다.'); return false; }
    return true;
  };
  function paste(text: string): void {
    if (!text || !ready()) return;
    if (text.length > PASTE_MAX) return hooks.note(`붙여 넣을 글이 너무 깁니다(${Math.round(text.length / 10_000).toLocaleString()}만 자). 파일로 저장해서 경로를 알려 주세요.`);
    settle();
    term.paste(text);
  }
  /** 파일과 그림은 경로로 붙인다. 그림 경로는 하나씩 따로 붙여야 Claude 가 [Image #1] 로 받는다 */
  async function pasteFiles(files: File[]): Promise<void> {
    if (!ready()) return;
    const paths = await Promise.all(files.map(async (f) => {
      const path = hooks.pathOf(f);
      if (path || !f.type.startsWith('image/')) return path;
      return hooks.savePicture(f).catch((e: Error) => { hooks.note(`그림을 저장하지 못해 붙이지 못했습니다(${e?.message || '까닭 모름'}).`); return null; });
    }));
    for (const path of paths) {
      if (path === null) continue;
      if (!path || !quote(path)) { hooks.note(path ? '이름에 줄바꿈이 든 파일이라 붙일 수 없습니다. 이름을 바꿔 주세요.' : '파일의 자리를 알 수 없어 붙이지 못했습니다. Finder 에서 끌어다 놓아 주세요.'); continue; }
      if (!ready()) return;
      settle();
      term.paste(PICTURE.test(path) ? quote(path) : `${quote(path)} `);
    }
  }
  const take = (data: DataTransfer | null) => {
    const files = [...data?.files ?? []], text = data?.getData('text/plain') ?? '';
    // 엑셀은 칸을 글과 그림으로 함께 준다. 진짜 파일이 아니면 글이 먼저다
    if (files.length && (!text || files.some((f) => hooks.pathOf(f)))) void pasteFiles(files);
    else if (text) paste(text);
    else hooks.note('붙여 넣을 글이나 그림이 없습니다.');
  };

  const on = <K extends keyof HTMLElementEventMap>(name: K, f: (e: HTMLElementEventMap[K]) => void) => el.addEventListener(name, f as (e: Event) => void, true);
  on('paste', (e) => { e.preventDefault(); e.stopImmediatePropagation(); take(e.clipboardData); });
  on('copy', (e) => {
    const text = selection();
    if (!text || !e.clipboardData) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    e.clipboardData.setData('text/plain', text);
    hooks.copied?.(text);
  });
  on('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
  on('drop', (e) => { e.preventDefault(); e.stopPropagation(); take(e.dataTransfer); term.focus(); });
  /** xterm 은 한 줄에 주소가 없었던 것을 기억해 두고, 글이 흘러 다른 줄이 와도 다시 보지 않는다 */
  const relook = () => { const l = core.linkifier; if (l && !l.currentLink) { l._activeLine = -1; l._lastBufferCell = undefined; } };
  on('mousemove', relook);
  on('mousedown', (e) => { letGo(); relook(); core.linkifier?._handleMouseMove(e); if (over && e.button === 0 && !e.altKey) press = { x: e.clientX, y: e.clientY, held: [], taken: false }; });
  const onMove = (e: MouseEvent) => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) letGo(); };
  const onUp = () => { if (press) setTimeout(letGo); };
  // 초점 없는 창은 크기를 정하지 않으므로, 앞으로 나온 때 맞춘다
  const onFront = () => fit();
  addEventListener('mousemove', onMove, true);
  addEventListener('mouseup', onUp, true);
  addEventListener('focus', onFront);

  function show(): boolean {
    if (gone || !el.isConnected || !el.clientWidth || !el.clientHeight) return false;
    if (term.element) return true;
    term.open(el);
    ime = textKeys(term.textarea!, (d) => term.input(d), () => !!core._compositionHelper && (core._compositionHelper.isComposing || core._compositionHelper.hasPendingCompositionFinalization));
    refresh = refreshOnReturn(term.textarea!, catchUp);
    try {
      const gl = new WebglAddon();
      gl.onContextLoss(() => gl.dispose()); // 버리면 xterm 이 DOM 으로 그린다
      term.loadAddon(gl);
    } catch { /* WebGL 이 없으면 DOM 으로 그린다 */ }
    return true;
  }
  function fit(): void {
    if (!show() || !document.hasFocus()) return;
    const want = fitter.proposeDimensions();
    if (want?.cols && want.rows) wire.tell({ do: 'size', id, cols: want.cols, rows: want.rows });
  }

  return {
    id, el, fit, paste, selection,
    focus() { if (show()) term.focus(); },
    zoom(size) { term.options.fontSize = size; fit(); },
    find: (text, back) => (back ? search.findPrevious(text) : search.findNext(text)),
    endFind() { search.clearDecorations(); term.clearSelection(); },
    dispose() {
      if (gone) return;
      // 조합 중이던 글자를 잃지 않고, Claude 가 초점이 떠난 것을 알게 한다
      term.blur();
      refresh?.dispose();
      gone = true;
      unwatch();
      ime?.dispose();
      removeEventListener('mousemove', onMove, true);
      removeEventListener('mouseup', onUp, true);
      removeEventListener('focus', onFront);
      term.dispose();
      el.remove();
    },
  };
}

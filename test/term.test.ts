// 터미널 한 칸(web/term.ts)을 화면 없는 크롬과 숨긴 Electron 에서 눌러 본다. 맥 입력기가 크롬에 넘기는 순서 그대로 키와 조합을 넣는다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { build } from 'esbuild';
import { WebSocketServer } from 'ws';
import type { Ask } from '../src/host.ts';
import { chrome } from './chrome.ts';

const tmp = mkdtempSync(join(tmpdir(), 'gj-term-'));
process.env.GYEOLJAE_STATE = tmp;
const { Terms } = await import('../src/terms.ts');
const terms = new Terms();
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const root = new URL('..', import.meta.url).pathname;

let server: Server, url = '';
before(async () => {
  await build({ entryPoints: { page: join(root, 'test/term-page.ts'), style: join(root, 'web/term.css') }, bundle: true, format: 'esm', outdir: tmp, logLevel: 'error' });
  const { readFileSync } = await import('node:fs');
  server = createServer((q, r) => {
    if (q.url === '/') return void r.setHeader('content-type', 'text/html; charset=utf-8').end('<!doctype html><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css"><body style="margin:0;background:#282c34"><script type="module" src="/page.js"></script>');
    r.setHeader('content-type', q.url!.endsWith('.css') ? 'text/css' : 'text/javascript').end(readFileSync(join(tmp, q.url!)));
  });
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws) => {
    const links = new Map<string, ReturnType<typeof terms.wire>>();
    ws.on('message', async (raw) => {
      const m = JSON.parse(String(raw)) as Ask & { id: string };
      if (!links.has(m.id)) links.set(m.id, terms.wire(m.id).then((l) => { l.on = (e) => ws.send(JSON.stringify(e)); return l; }));
      (await links.get(m.id)!).tell(m);
    });
    ws.on('close', async () => { for (const l of links.values()) (await l).close(); });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
after(async () => { for (const i of await terms.list()) await terms.drop(i.id); terms.close(true); server.closeAllConnections(); server.close(); });

type Page = Omit<Awaited<ReturnType<typeof chrome>>, 'another'>;

/** 창을 보이지 않고, 앞에 나서지도 않는 Electron. 크롬과 같은 통로로 들여다본다 */
async function electron(): Promise<Page> {
  const dir = mkdtempSync(join(tmpdir(), 'gj-el-'));
  writeFileSync(join(dir, 'package.json'), '{"main":"main.cjs"}');
  writeFileSync(join(dir, 'main.cjs'), `const { app, BrowserWindow } = require('electron');
app.setActivationPolicy('accessory');
app.setPath('userData', ${JSON.stringify(join(dir, 'data'))});
app.whenReady().then(() => new BrowserWindow({ show: false, width: 1000, height: 700, webPreferences: { sandbox: true, backgroundThrottling: false, spellcheck: false } }).loadURL('about:blank'));`);
  const bin = join(root, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
  const p = spawn(bin, [dir, '--remote-debugging-port=0', '--use-mock-keychain'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const ws = await new Promise<string>((ok, no) => {
    let s = '';
    p.stderr.on('data', (d) => { s += d; const m = /ws:\/\/\S+/.exec(s); if (m) ok(m[0]); });
    p.on('exit', () => no(new Error(`Electron 이 바로 꺼졌습니다\n${s}`)));
  });
  let tab: { webSocketDebuggerUrl: string } | undefined;
  for (let i = 0; i < 100 && !tab; i++) { tab = (await (await fetch(`http://127.0.0.1:${new URL(ws).port}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[]).find((t) => t.type === 'page'); if (!tab) await nap(50); }
  const sock = new WebSocket(tab!.webSocketDebuggerUrl);
  await new Promise((r) => sock.addEventListener('open', r));
  let id = 0;
  const wait = new Map<number, (v: any) => void>(), errors: string[] = [];
  sock.addEventListener('message', (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) { wait.get(m.id)?.(m.result ?? m.error); wait.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  });
  const cmd = (method: string, params = {}) => new Promise<any>((ok) => { wait.set(++id, ok); sock.send(JSON.stringify({ id, method, params })); });
  await cmd('Runtime.enable');
  const js = async (expression: string) => {
    const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? '화면 스크립트 오류');
    return r.result?.value;
  };
  const until = async (expression: string, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await nap(40)) if (await js(expression)) return; throw new Error(`기다리던 화면이 되지 않았습니다: ${expression}`); };
  return { cmd, js, errors, until, close: () => { sock.close(); p.kill(); } };
}

// ── 두벌식 입력기 흉내 ──
const CHO = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'], JUNG = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'], JONG = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];
const TWO: Record<string, string> = { ㅘ: 'ㅗㅏ', ㅙ: 'ㅗㅐ', ㅚ: 'ㅗㅣ', ㅝ: 'ㅜㅓ', ㅞ: 'ㅜㅔ', ㅟ: 'ㅜㅣ', ㅢ: 'ㅡㅣ', ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ' };
const join2 = (a: string, b: string) => Object.keys(TWO).find((k) => TWO[k] === a + b) ?? '';
const strokes = (s: string) => [...s].flatMap((c) => {
  const n = c.codePointAt(0)! - 0xac00;
  const parts = n >= 0 && n < 11172 ? [CHO[Math.floor(n / 588)], JUNG[Math.floor(n / 28) % 21], JONG[n % 28]].filter(Boolean) : [c];
  return parts.flatMap((p) => [...(TWO[p] ?? p)]);
});
const CODES: Record<string, string> = Object.fromEntries([...'ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ'].map((j, i) => [j, `Key${'QWERTYUIOPASDFGHJKLZXCVBNM'[i]}`]));
const code = (k: string) => CODES[k] ?? CODES[String.fromCodePoint(k.codePointAt(0)! - 1)] ?? 'KeyA';

type Step = [string, object];
/** 글을 치는 순서. 조합이 이어지는 동안의 상태를 들고 있다 */
class Ime {
  cho = ''; jung = ''; jong = '';
  #hist: [string, string, string][] = [];
  jamoFirst: boolean;
  constructor(jamoFirst = false) { this.jamoFirst = jamoFirst; }
  get text() { return this.cho && this.jung ? String.fromCodePoint(0xac00 + CHO.indexOf(this.cho) * 588 + JUNG.indexOf(this.jung) * 28 + JONG.indexOf(this.jong)) : this.cho || this.jung; }
  set(c = '', j = '', k = '') { [this.cho, this.jung, this.jong] = [c, j, k]; }
  key = (type: string, key: string, c: string, vk: number, more = {}): Step => ['Input.dispatchKeyEvent', { type, key, code: c, windowsVirtualKeyCode: vk, ...more }];
  mark = (t: string, more = {}): Step => ['Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length, ...more }];
  put = (t: string): Step => ['Input.insertText', { text: t }];
  jamo(j: string): Step[] {
    let done = '';
    const was: [string, string, string] = [this.cho, this.jung, this.jong], next = (c = '', v = '') => { done = this.text; this.set(c, v); this.#hist = []; };
    if (JUNG.includes(j)) {
      if (this.jong) { const pair = TWO[this.jong], move = pair ? pair[1] : this.jong; this.jong = pair ? pair[0] : ''; next(move, j); }
      else if (this.jung && join2(this.jung, j)) this.jung = join2(this.jung, j);
      else if (this.jung || !this.cho) next('', j);
      else this.jung = j;
    } else if (this.cho && this.jung && !this.jong && JONG.includes(j)) this.jong = j;
    else if (this.jong && join2(this.jong, j)) this.jong = join2(this.jong, j);
    else next(j);
    if (!done) this.#hist.push(was);
    return [this.key('rawKeyDown', j, code(j), 229), ...(done ? [this.put(done)] : []), this.mark(this.text), this.key('keyUp', j, code(j), 229)];
  }
  /** 조합을 끝낸다. 뒤에 붙는 글자가 있으면 함께 확정된다 */
  char(c: string): Step[] {
    const c0 = c === ' ' ? 'Space' : /\d/.test(c) ? `Digit${c}` : /[a-z]/i.test(c) ? `Key${c.toUpperCase()}` : c === '.' ? 'Period' : 'Slash', vk = ({ '.': 190, '?': 191 } as Record<string, number>)[c] ?? c.toUpperCase().charCodeAt(0), t = this.text;
    this.set(); this.#hist = [];
    if (t && !/[a-z]/i.test(c)) return [this.key('rawKeyDown', c, c0, 229), this.put(t + c), this.key('keyUp', c, c0, 229)];
    // 영문은 자판을 바꾼 뒤라 입력기가 먼저 확정하고, 보통 키로 온다
    return [...(t ? [this.put(t)] : []), this.key('keyDown', c, c0, vk, { text: c }), this.key('keyUp', c, c0, vk)];
  }
  /** Enter·Esc·화살표. 조합 중이면 229 로 한 번, 확정한 뒤 진짜 키로 또 한 번 온다 */
  named(k: string, vk: number, more: { modifiers?: number; text?: string } = {}): Step[] {
    const t = this.text, { text, ...mod } = more;
    this.set(); this.#hist = [];
    return [...(t ? [this.key('rawKeyDown', k, k, 229, mod), this.put(t), this.key('keyUp', k, k, 229, mod)] : []), this.key(text ? 'keyDown' : 'rawKeyDown', k, k, vk, more), this.key('keyUp', k, k, vk, mod)];
  }
  back(): Step[] {
    if (!this.text) return this.named('Backspace', 8);
    this.set(...this.#hist.pop() ?? []);
    return [this.key('rawKeyDown', 'Backspace', 'Backspace', 229), this.mark(this.text), this.key('keyUp', 'Backspace', 'Backspace', 229)];
  }
  /** 초점이 떠나거나 자판을 바꿔 남은 조합이 확정된다 */
  end(): Step[] { const t = this.text; this.set(); this.#hist = []; return t ? [this.put(t)] : []; }
  write(s: string): Step[] { return strokes(s).flatMap((c) => (/[ㄱ-ㅣ]/.test(c) ? this.jamo(c) : this.char(c))); }
  enter = (modifiers = 0) => this.named('Enter', 13, { modifiers, text: '\r' });
}
const SAID = ['안녕하세요.', '다 했니?', '그거 1번으로 해줘', '값이 없어요 왜?', '가가 각각 닭이 앉아 읽었다', 'PR 12번 머지하고 push까지 해줘', '배포는 3시에요. 확인 부탁드려요?', '뷁쉛 꽈배기 의의'];
/** 지움 글쇠를 적용한 결과 */
const shown = (s: string) => { const out: string[] = []; for (const c of s) if (c === '\x7f') out.pop(); else out.push(c); return out.join(''); };

for (const where of ['크롬', 'Electron'] as const) describe(where, () => {
  let c: Page;
  const go = async (steps: Step[], gap = 0) => { let last: Promise<unknown> = Promise.resolve(); for (const [i, [m, p]] of steps.entries()) { last = c.cmd(m, p); if (gap && i % 3 === 2) await nap(gap); } await last; };
  const typed = async (id = 'a') => { await nap(60); await c.js('new Promise((r)=>setTimeout(r,30))'); return await c.js(`typed('${id}')`) as string; };
  const fresh = async () => { await c.js(`for (const k in panes) { panes[k].view.dispose(); delete panes[k]; } document.body.replaceChildren(); pane('a'); panes.a.view.focus(); clear('a')`); };
  const feed = (d: string, id = 'a') => c.js(`panes['${id}'].feed({ev:'out',id:'${id}',d:${JSON.stringify(d)}}); new Promise((r)=>setTimeout(r,60))`);
  const press = async (key: string, cd: string, vk: number, modifiers = 0, text?: string) => { await go([['Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code: cd, windowsVirtualKeyCode: vk, modifiers, text }], ['Input.dispatchKeyEvent', { type: 'keyUp', key, code: cd, windowsVirtualKeyCode: vk, modifiers }]]); };
  const start = async () => {
    c = where === '크롬' ? await chrome() : await electron();
    await c.cmd('Emulation.setFocusEmulationEnabled', { enabled: true });
    await c.cmd('Emulation.setDeviceMetricsOverride', { width: 1000, height: 700, deviceScaleFactor: 1, mobile: false });
    await c.cmd('Page.navigate', { url });
    await c.until('!!window.pane');
    // 어떤 시험도 이 맥의 클립보드에 닿지 않는다
    await c.js(`document.execCommand = (n) => { window.wrote = clip('a', n); return window.wrote !== null; }; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { if (window.deny) throw new Error('no'); window.wrote = t; }, readText: async () => { throw new Error('시험에서 읽지 않는다'); } } }); 0`);
  };
  before(start);
  after(() => { c?.close(); });

  test('한글: 천천히, 몰아서, 화면이 막힌 채 쳐도 그대로 나간다', async () => {
    await fresh();
    for (const [how, gap, times] of [['25ms', 25, 1], ['몰아서', 0, 3], ['막힌 채', 15, 1]] as const) {
      await c.js(`busy(${how === '막힌 채'})`);
      for (let n = 0; n < times; n++) for (const s of SAID) {
        const ime = new Ime();
        await go([...ime.write(s), ...ime.end()], gap);
        if (how === '막힌 채') await nap(250);
        assert.equal(await typed(), s, `${how}: ${s}`);
        await c.js(`clear('a')`);
      }
    }
    await c.js('busy(false)');
  });

  test('한글: 먼저 확정된 낱자를 제자리에서 고쳐도(ㅇ → 아) 앞 낱자가 남지 않는다', async () => {
    for (const before of ['', '네 ', '1 ']) for (const vk of [229, 68]) {
      await fresh();
      const ime = new Ime();
      await go(ime.write(before));
      await typed();
      // 낱자 하나가 보통 글자로 확정된다
      await go([vk === 229 ? ime.key('rawKeyDown', 'ㅇ', 'KeyD', 229) : ime.key('keyDown', 'ㅇ', 'KeyD', vk, { text: 'ㅇ' }), ...(vk === 229 ? [ime.put('ㅇ')] : []), ime.key('keyUp', 'ㅇ', 'KeyD', vk)]);
      await typed();
      const at = await c.js(`area('a').value.length`) as number;
      assert.ok(at, `고칠 낱자가 칸에 남아 있어야 한다: 「${before}」 ${vk}`);
      // 다음 모음에서 그 자리를 고쳐 조합으로 바꾼다
      await go([ime.key('rawKeyDown', 'ㅏ', 'KeyK', 229), ime.mark('아', { replacementStart: at - 1, replacementEnd: at }), ime.key('keyUp', 'ㅏ', 'KeyK', 229)]);
      ime.set('ㅇ', 'ㅏ');
      await go(ime.write('니요.'));
      const got = await typed();
      assert.equal(shown(got), `${before}아니요.`, JSON.stringify(got));
      assert.equal(got.split('\x7f').length, 2, '한 번만 지운다');
    }
    // 고치기 전에 Enter 를 쳤으면, 보낸 글을 지우지 않는다
    await fresh();
    const ime = new Ime();
    await go([ime.key('rawKeyDown', 'ㅇ', 'KeyD', 229), ime.put('ㅇ'), ime.key('keyUp', 'ㅇ', 'KeyD', 229), ...ime.enter(), ...ime.write('아.')]);
    assert.equal(await typed(), 'ㅇ\r아.');
  });

  test('한글: 조합 중에 누른 키는 글자 뒤에 한 번만 간다', async () => {
    const cases: [string, (i: Ime) => Step[], string, string][] = [
      ['Enter', (i) => i.enter(), '\r', '\r'],
      ['Shift+Enter', (i) => i.enter(8), '\x1b[13;2u', '\x1b\r'],
      ['Option+Enter', (i) => i.enter(1), '\x1b[13;3u', '\x1b\r'],
      ['Esc', (i) => i.named('Escape', 27), '\x1b[27u', '\x1b'],
      ['왼쪽', (i) => i.named('ArrowLeft', 37), '\x1b[D', '\x1b[D'],
      ['위', (i) => i.named('ArrowUp', 38), '\x1b[A', '\x1b[A'],
      ['⌘왼쪽', (i) => i.named('ArrowLeft', 37, { modifiers: 4 }), '\x1b[1;9D', '\x01'],
      ['Option+왼쪽', (i) => i.named('ArrowLeft', 37, { modifiers: 1 }), '\x1b[1;3D', '\x1bb'],
      ['⌘Backspace', (i) => i.named('Backspace', 8, { modifiers: 4 }), '\x1b[127;9u', '\x15'],
    ];
    for (const kitty of [true, false]) {
      await fresh();
      if (kitty) await feed('\x1b[>5u');
      for (const [name, key, on, off] of cases) for (const gap of [0, 25]) {
        const i = new Ime();
        await go([...i.write('다 했니'), ...key(i), ...i.write('네.')], gap);
        assert.equal(await typed(), `다 했니${kitty ? on : off}네.`, `${name} 확장 키 ${kitty} 간격 ${gap}`);
        await c.js(`clear('a')`);
      }
      // 화면이 막힌 채로도 줄바꿈이 글자를 앞지르지 않는다
      await c.js('busy(true)');
      const i = new Ime();
      await go([...i.write('줄'), ...i.enter(8), ...i.write('바꿈'), ...i.enter()]);
      await nap(300);
      assert.equal(await typed(), `줄${kitty ? '\x1b[13;2u' : '\x1b\r'}바꿈\r`);
      await c.js('busy(false)');
    }
  });

  test('한글: 조합 중 지우기, 다 지우기, 이어 치기', async () => {
    await fresh();
    const i = new Ime();
    await go([...i.write('안녁'), ...i.back(), ...i.jamo('ㅇ'), ...i.write('.')], 25); // 녁 → 녀 → 녕
    assert.equal(await typed(), '안녕.');
    await c.js(`clear('a')`);
    await go([...i.jamo('ㅎ'), ...i.jamo('ㅏ'), ...i.back(), ...i.back(), ...i.back(), ...i.write('네.')], 25);
    assert.equal(await typed(), '\x7f네.', '조합을 다 지운 뒤의 지우기만 터미널로 간다');
  });

  test('한글: 조합 중에 다른 칸으로 가거나 칸을 닫아도 글자가 제 칸에 남는다', async () => {
    await fresh();
    await c.js(`pane('b')`);
    await feed('\x1b[?1004h', 'b');
    await c.js(`clear('b')`);
    const i = new Ime();
    await go(i.write('한글'));
    await c.js(`window.left = 0; area('b').addEventListener('blur', () => { left++; }); panes.b.view.focus()`);
    i.set();
    await go(i.write('다른 칸.'));
    assert.equal(await typed(), '한글');
    assert.equal(await typed('b'), '다른 칸.', '오자마자 친 글자도 흘리지 않는다');
    assert.deepEqual(await c.js(`[left, document.activeElement === area('b')]`), [1, true], '글 칸 사이를 옮기면 맥의 입력 상태를 한 번 새로 잡는다');
    assert.deepEqual(await c.js(`panes.b.told.map((m)=>m.d).filter((d)=>/^\\x1b/.test(d))`), ['\x1b[I'], '잠깐 놓은 초점은 알리지 않는다');
    // 놓은 사이가 길어져도 그때 친 글자를 흘리지 않는다
    await c.js(`clear('a'); window.raf = requestAnimationFrame; window.requestAnimationFrame = () => 0; panes.a.view.focus()`);
    await go(i.write('xyz'));
    assert.equal(await typed(), 'xyz');
    await c.js(`window.requestAnimationFrame = raf; panes.b.view.focus()`);
    await nap(150);
    await c.js(`clear('b')`);
    const j = new Ime();
    await go(j.write('마지막'));
    await c.js(`panes.b.view.dispose()`);
    assert.equal(await typed('b'), '마지막');
    assert.equal(await c.js(`document.querySelectorAll('.term').length`), 1);
  });

  test('한글: 조합 중에 새 출력이 쏟아지거나 화면을 다시 받아도 조합이 이어진다', async () => {
    await fresh();
    await feed('\x1b[?1049h\x1b[10;5H> ');
    const i = new Ime();
    for (const s of i.write('조합 중에도')) { await go([s]); await feed('\x1b7\x1b[3;1H돌아가는 중 ' + Math.floor(Math.random() * 1e6) + '\x1b8'); }
    const view = await c.js(`(()=>{const v=document.querySelector('.composition-view');const s=getComputedStyle(v);return [v.classList.contains('active'),v.querySelector('.xterm-composition-preedit')?.textContent.replace(/\\u200e/g,''),s.backgroundColor]})()`) as [boolean, string, string];
    assert.deepEqual(view, [true, '도', 'rgb(40, 44, 52)'], '조합 글자가 바탕색 위에 보인다');
    await c.js(`panes.a.feed({ev:'snap',id:'a',cols:80,rows:20,d:'다시 받은 화면'}); new Promise((r)=>setTimeout(r,60))`);
    await go(i.write(' 끝.'));
    assert.equal(await typed(), '조합 중에도 끝.');
  });

  test('영문과 기호는 한 번씩, 붙들고 있으면 되풀이해 나간다', async () => {
    await fresh();
    await feed('\x1b[>5u');
    const i = new Ime();
    for (const gap of [0, 25]) { await go(i.write('ls 1.2 OK?'), gap); assert.equal(await typed(), 'ls 1.2 OK?'); await c.js(`clear('a')`); }
    assert.equal(await c.js(`area('a').value`), '', '칸을 비워 두어야 맥이 빈칸 두 번을 마침표로 바꾸지 않는다');
    await go([i.key('keyDown', 'a', 'KeyA', 65, { text: 'a' }), i.key('keyDown', 'a', 'KeyA', 65, { text: 'a', autoRepeat: true }), i.key('keyDown', 'a', 'KeyA', 65, { text: 'a', autoRepeat: true }), i.key('keyUp', 'a', 'KeyA', 65)]);
    assert.equal(await typed(), 'aaa');
    // 받아쓰기와 그림 글자는 키 없이 글만 온다
    await c.js(`clear('a')`);
    await go([i.put('받아쓴 글👍')]);
    assert.equal(await typed(), '받아쓴 글👍');
  });

  test('키: 확장 키가 켜졌을 때와 꺼졌을 때 보내는 것', async () => {
    const SHIFT = 8, CMD = 4, CTRL = 2, ALT = 1;
    const table: [string, string, string, number, number, string, string, string?][] = [
      ['Enter', 'Enter', 'Enter', 13, 0, '\r', '\r', '\r'], ['Shift+Enter', 'Enter', 'Enter', 13, SHIFT, '\x1b[13;2u', '\x1b\r', '\r'], ['Option+Enter', 'Enter', 'Enter', 13, ALT, '\x1b[13;3u', '\x1b\r', '\r'],
      ['Ctrl+J', 'j', 'KeyJ', 74, CTRL, '\x1b[106;5u', '\n'], ['Ctrl+C', 'c', 'KeyC', 67, CTRL, '\x1b[99;5u', '\x03'],
      ['한글 Ctrl+C', 'ㅊ', 'KeyC', 67, CTRL, '\x03', '\x03'], ['한글 Ctrl+R', 'ㄱ', 'KeyR', 82, CTRL, '\x12', '\x12'], ['한글 Ctrl+O', 'ㅐ', 'KeyO', 79, CTRL, '\x0f', '\x0f'],
      ['Ctrl+Z', 'z', 'KeyZ', 90, CTRL, '', ''], ['한글 Ctrl+Z', 'ㅋ', 'KeyZ', 90, CTRL, '', ''], ['대문자 Ctrl+Z', 'Z', 'KeyZ', 90, CTRL, '', ''],
      ['Option+왼쪽', 'ArrowLeft', 'ArrowLeft', 37, ALT, '\x1b[1;3D', '\x1bb'], ['Option+오른쪽', 'ArrowRight', 'ArrowRight', 39, ALT, '\x1b[1;3C', '\x1bf'],
      ['⌘왼쪽', 'ArrowLeft', 'ArrowLeft', 37, CMD, '\x1b[1;9D', '\x01'], ['⌘오른쪽', 'ArrowRight', 'ArrowRight', 39, CMD, '\x1b[1;9C', '\x05'],
      ['⌘Backspace', 'Backspace', 'Backspace', 8, CMD, '\x1b[127;9u', '\x15'], ['Option+Backspace', 'Backspace', 'Backspace', 8, ALT, '\x1b[127;3u', '\x1b\x7f'], ['⌘Delete', 'Delete', 'Delete', 46, CMD, '\x0b', '\x0b'],
      ['Delete', 'Delete', 'Delete', 46, 0, '\x1b[3~', '\x1b[3~'], ['Esc', 'Escape', 'Escape', 27, 0, '\x1b[27u', '\x1b'], ['Shift+Tab', 'Tab', 'Tab', 9, SHIFT, '\x1b[9;2u', '\x1b[Z'], ['Ctrl+V', 'v', 'KeyV', 86, CTRL, '\x1b[118;5u', '\x16'],
      ['⌘K', 'k', 'KeyK', 75, CMD, '', ''], ['한글 ⌘T', 'ㅅ', 'KeyT', 84, CMD, '', ''], ['⌘C 고른 것 없음', 'c', 'KeyC', 67, CMD, '', ''], ['⌘Enter', 'Enter', 'Enter', 13, CMD, '', ''], ['⌘위', 'ArrowUp', 'ArrowUp', 38, CMD, '', ''],
    ];
    await fresh();
    for (const kitty of [false, true]) {
      if (kitty) await feed('\x1b[>5u');
      for (const [name, key, cd, vk, mod, on, off, text] of table) {
        await press(key, cd, vk, mod, text);
        assert.equal(await typed(), kitty ? on : off, `${name}, 확장 키 ${kitty}`);
        await c.js(`clear('a')`);
      }
    }
  });

  test('앱 단축키를 막지 않는다: 바깥 capture 가 먼저 받고, 받지 않은 ⌘ 조합은 메뉴로 넘어간다', async () => {
    await fresh();
    await c.js(`window.seen = []; addEventListener('keydown', (e) => { seen.push(['앞', e.code, e.defaultPrevented]); if (e.code === 'KeyD') { e.preventDefault(); e.stopPropagation(); } }, true); addEventListener('keydown', (e) => seen.push(['뒤', e.code, e.defaultPrevented])); 0`);
    await press('d', 'KeyD', 68, 4);
    await press('q', 'KeyQ', 81, 4);
    assert.deepEqual(await c.js('seen'), [['앞', 'KeyD', false], ['앞', 'KeyQ', false], ['뒤', 'KeyQ', false]]);
    assert.equal(await typed(), '');
  });

  // ── 마우스 ── x·y 는 글자 칸 번호
  const at = (x: number, y: number) => c.js(`(()=>{const s=document.querySelector('.xterm-screen'),r=s.getBoundingClientRect(),t=term('a');return {x:r.left+(${x}+0.5)*r.width/t.cols,y:r.top+(${y}+0.5)*r.height/t.rows}})()`) as Promise<{ x: number; y: number }>;
  const mouse = async (type: string, x: number, y: number, more = {}) => c.cmd('Input.dispatchMouseEvent', { type, ...await at(x, y), button: 'left', clickCount: 1, ...more });
  const drag = async (from: [number, number], to: [number, number], modifiers = 0) => {
    await mouse('mousePressed', ...from, { modifiers });
    await mouse('mouseMoved', Math.round((from[0] + to[0]) / 2), to[1], { modifiers, buttons: 1 });
    await mouse('mouseMoved', ...to, { modifiers, buttons: 1 });
    await mouse('mouseReleased', ...to, { modifiers });
    await nap(30);
  };
  const click = async (x: number, y: number, clickCount = 1, modifiers = 0) => {
    await c.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await at(x, y), modifiers });
    await nap(60);
    for (let n = 1; n <= clickCount; n++) { await mouse('mousePressed', x, y, { clickCount: n, modifiers }); await mouse('mouseReleased', x, y, { clickCount: n, modifiers }); }
    await nap(60);
  };
  /** Claude 가 켜는 것들: 다른 화면, 마우스 추적, 확장 키, 묶어 붙이기 */
  const CLAUDE = '\x1b[?1049h\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h\x1b[?2004h\x1b[>5u';

  test('복사: Claude 화면에서도 Option 끌기로 고르고, 앞 여백과 줄 끝 빈칸을 뗀다', async () => {
    await fresh();
    await feed(`${CLAUDE}\x1b[1;1H\x1b[3;1H  첫 줄입니다      \x1b[4;1H    들여 쓴 줄   \x1b[5;1H  끝 줄`);
    await c.js(`clear('a')`);
    await drag([2, 2], [40, 4], 1);
    assert.equal(await c.js(`panes.a.view.selection()`), '첫 줄입니다\n  들여 쓴 줄\n끝 줄');
    assert.equal(await typed(), '', 'Option 끌기는 Claude 에 알리지 않는다');
    await press('ㅊ', 'KeyC', 67, 4);
    assert.equal(await c.js('window.wrote'), '첫 줄입니다\n  들여 쓴 줄\n끝 줄');
    assert.deepEqual(await c.js('panes.a.copies'), ['첫 줄입니다\n  들여 쓴 줄\n끝 줄']);
    assert.equal(await typed(), '');
    await click(5, 10, 1, 1);
    assert.doesNotMatch(await typed(), /\x1b\[[A-D]|\x1b\[<0/, '빈 곳을 Option 클릭해도 화살표가 쏟아지지 않는다');
    assert.deepEqual(await c.js(`[tidy('  a\\n  b'), tidy('a  \\n  b', 2), tidy('나\\n  b', 5), tidy('a\\n\\n    b\\n  c',2), tidy('   '), tidy('def f():\\n    return 1')]`), ['a\nb', 'a\nb', '나\nb', 'a\n\n  b\nc', '', 'def f():\n    return 1']);
    // ⌘A 는 모두 고른다
    await press('a', 'KeyA', 65, 4);
    assert.match(await c.js(`panes.a.view.selection()`) as string, /첫 줄입니다[\s\S]*끝 줄/);
  });

  test('복사: 프로그램이 부탁한 복사(OSC 52)를 받고, 읽어 달라는 부탁은 버린다', async () => {
    await fresh();
    const b64 = (t: string) => Buffer.from(t).toString('base64');
    await c.js('window.wrote = null');
    await feed(`\x1b]52;c;?\x07\x1b]52;c;\x07\x1b]52;c;@@@\x07`);
    assert.equal(await c.js('window.wrote'), null);
    await feed(`\x1b]52;c;${b64('한글도 그대로\n둘째 줄')}\x07`);
    assert.equal(await c.js('window.wrote'), '한글도 그대로\n둘째 줄');
    assert.deepEqual(await c.js('panes.a.copies'), ['한글도 그대로\n둘째 줄']);
    assert.equal(await typed(), '');
    await c.js('window.deny = true');
    await feed(`\x1b]52;c;${b64('못 넣는 글')}\x07`);
    await c.js('window.deny = false');
    assert.match((await c.js('panes.a.notes') as string[]).join(), /클립보드에 넣지 못했습니다/);
  });

  test('붙여넣기: 긴 글, 조합 중, 그림, 파일, 실패한 까닭', async () => {
    await fresh();
    await feed('\x1b[?2004h\x1b[?1004h');
    const long = '가나다라마바사 0123456789\n'.repeat(20_000);
    await c.js(`clip('a','paste',{text:${JSON.stringify(long)}})`);
    assert.equal(await typed(), `\x1b[200~${long.replaceAll('\n', '\r')}\x1b[201~`);
    await c.js(`clear('a')`);
    const i = new Ime();
    await go(i.write('앞글'));
    await typed();
    await c.js(`panes.a.view.paste('붙인 글')`);
    i.set();
    await go(i.write(' 뒤.'));
    assert.equal(await typed(), '앞글\x1b[200~붙인 글\x1b[201~ 뒤.', '조합 중이던 글자가 먼저, 한 번만 간다');
    assert.doesNotMatch(await c.js(`panes.a.told.map((m)=>m.d).join('')`) as string, /\x1b\[[IO]/, '잠깐 놓은 초점을 알리지 않는다');
    await c.js(`clear('a'); clip('a','paste',{files:[{name:'image.png',type:'image/png'},{name:'image2.png',type:'image/png'}]})`);
    assert.equal(await typed(), '\x1b[200~/private/tmp/그림\\ 1.png\x1b[201~\x1b[200~/private/tmp/그림\\ 2.png\x1b[201~');
    assert.deepEqual(await c.js('panes.a.saved'), ['image/png', 'image/png']);
    // 엑셀: 글과 그림이 함께 오면 글
    await c.js(`clear('a'); clip('a','paste',{text:'1\\t2',files:[{name:'image.png',type:'image/png'}]})`);
    assert.equal(await typed(), '\x1b[200~1\t2\x1b[201~');
    await c.js(`clear('a'); drop('a',[{name:'보고서 (최종).pdf',type:'application/pdf',at:'/Users/x/내 문서/보고서 (최종).pdf'},{name:'a.png',type:'image/png',at:'/tmp/a.png'}])`);
    assert.equal(await typed(), '\x1b[200~/Users/x/내\\ 문서/보고서\\ \\(최종\\).pdf \x1b[201~\x1b[200~/tmp/a.png\x1b[201~');
    // Claude 가 [Image #1] 로 바꾸지 않는 그림은 보통 파일처럼 띄어 붙인다
    await c.js(`clear('a'); drop('a',${JSON.stringify(['a.heic', 'b.TIFF', 'c.bmp', 'd.JPG', 'e.jpeg', 'f.gif', 'g.webp'].map((name) => ({ name, type: 'image/x', at: `/t/${name}` })))})`);
    assert.equal((await typed()).replaceAll('\x1b[200~', '<').replaceAll('\x1b[201~', '>'), '</t/a.heic ></t/b.TIFF ></t/c.bmp ></t/d.JPG></t/e.jpeg></t/f.gif></t/g.webp>');
    // 실패는 까닭을 말하고 아무것도 보내지 않는다
    await c.js(`clear('a'); panes.a.notes.length = 0; drop('a',[{name:'x.pdf',type:'application/pdf'}]); drop('a',[{name:'y',type:'',at:'/tmp/a\\nrm'}]); clip('a','paste'); panes.a.view.paste('가'.repeat(5000001))`);
    assert.equal(await typed(), '');
    const notes = await c.js('panes.a.notes') as string[];
    for (const why of [/자리를 알 수 없어/, /줄바꿈이 든/, /붙여 넣을 글이나 그림이 없습니다/, /너무 깁니다/]) assert.ok(notes.some((n) => why.test(n)), `${why}: ${notes}`);
    await c.js(`pane('f',{save:'fail'}); clear('f'); clip('f','paste',{files:[{name:'i.png',type:'image/png'}]})`);
    assert.equal(await typed('f'), '');
    assert.match((await c.js('panes.f.notes') as string[])[0], /그림을 저장하지 못해.*디스크가 가득 찼습니다/);
    await c.js(`panes.a.feed({ev:'exit',id:'a',code:0}); panes.a.notes.length = 0; new Promise((r)=>setTimeout(r,60))`);
    await c.js(`panes.a.view.paste('늦은 글')`);
    assert.match((await c.js('panes.a.notes') as string[])[0], /이미 끝난 터미널/);
  });

  test('터미널이 묻는 말에는 답하지 않는다(답은 상주 프로세스가 한 번만)', async () => {
    await fresh();
    await feed('\x1b[c\x1b[>c\x1b[=c\x1b[5n\x1b[6n\x1b[?6n\x1b[?996n\x1b[>q\x1b[>0q\x1b[?u\x1b[14t\x1b[16t\x1b[18t\x1b[4$p\x1b[?2026$p\x1b[?1$p\x1bP$qm\x1b\\\x1bP$q q\x1b\\\x1bP+q544e\x1b\\\x1b]10;?\x07\x1b]11;?\x1b\\\x1b]12;?\x07\x1b]4;1;?\x07\x1b]4;1;?;2;?\x07\x1b]7501;state=idle\x07\x1b]7501;?\x07\x1b]52;c;?\x07\x1b[?1004h');
    assert.deepEqual(await c.js(`panes.a.told.filter((m)=>m.do==='type').map((m)=>m.d)`), ['\x1b[I'], '초점 알림 말고는 아무것도 나가지 않는다');
    await feed('\x1b]11;#102030\x07'); // 색을 바꾸는 부탁은 듣는다
    assert.equal(await c.js(`term('a')._core._themeService.colors.background.css`), '#102030');
  });

  test('크기: 초점이 있는 창만 정하고, 정해진 크기로만 그린다', async () => {
    await fresh();
    await c.js(`panes.a.view.fit()`);
    const want = await c.js(`panes.a.told.filter((m)=>m.do==='size').at(-1)`) as { cols: number; rows: number };
    assert.ok(want.cols > 90 && want.rows > 20, JSON.stringify(want));
    assert.deepEqual(await c.js(`[term('a').cols, term('a').rows]`), [80, 24], '스스로 바꾸지 않는다');
    await c.js(`panes.a.feed({ev:'size',id:'a',cols:${want.cols},rows:${want.rows}}); new Promise((r)=>setTimeout(r,60))`);
    assert.deepEqual(await c.js(`[term('a').cols, term('a').rows]`), [want.cols, want.rows]);
    // 칸 막대를 끌면 크기가 잇달아 온다. 마지막 크기로 끝나야 한다
    await c.js(`for (const n of [70,80,100]) { panes.a.feed({ev:'size',id:'a',cols:n,rows:30}); panes.a.feed({ev:'out',id:'a',d:'x'}); } new Promise((r)=>setTimeout(r,60))`);
    assert.deepEqual(await c.js(`[term('a').cols, term('a').rows]`), [100, 30]);
    await c.js(`clear('a'); panes.a.view.zoom(20)`);
    const big = await c.js(`panes.a.told.find((m)=>m.do==='size')`) as { cols: number };
    assert.ok(big.cols < want.cols, '글자를 키우면 칸 수가 준다');
    await c.js(`clear('a'); panes.a.view.el.style.width='0'; panes.a.view.fit(); panes.a.view.el.style.width='900px'; const was=document.hasFocus; document.hasFocus=()=>false; panes.a.view.fit(); document.hasFocus=was; 0`);
    assert.equal(await c.js(`panes.a.told.length`), 0, '폭이 0 이거나 초점이 없으면 보내지 않는다');
    await c.js(`dispatchEvent(new Event('focus')); 0`);
    assert.equal(await c.js(`panes.a.told.filter((m)=>m.do==='size').length`), 1, '앞으로 나오면 맞춘다');
  });

  test('그리기: 스냅샷이 오면 비우고 다시 그리며, 그린 만큼 돌려준다', async () => {
    await fresh();
    await feed(`${CLAUDE}남아 있으면 안 되는 글`);
    await c.js(`clear('a'); panes.a.feed({ev:'snap',id:'a',cols:60,rows:10,d:'새 화면'}); panes.a.feed({ev:'out',id:'a',d:' 이어서'}); new Promise((r)=>setTimeout(r,80))`);
    assert.deepEqual(await c.js(`(()=>{const t=term('a');return [t.buffer.active.type,t.buffer.active.getLine(0).translateToString(true),t.cols,t.rows,t.modes.mouseTrackingMode]})()`), ['normal', '새 화면 이어서', 60, 10, 'none']);
    assert.deepEqual(await c.js(`panes.a.told.filter((m)=>m.do==='ack').map((m)=>m.size)`), [4, 4]);
    // 새 칸(80x24)보다 넓은 화면을 폭 끝까지 채운 것. 옛 크기로 먼저 그리면 접히고 밀려난다
    await fresh();
    const lines = Array.from({ length: 30 }, (_, y) => `${String(y).padStart(3, '0')}${'='.repeat(107)}END`);
    await c.js(`panes.a.feed({ev:'snap',id:'a',cols:113,rows:30,d:${JSON.stringify(`\x1b[?1049h${lines.map((l, y) => `\x1b[${y + 1};1H${l}`).join('')}\x1b[5;7H`)}}); new Promise((r)=>setTimeout(r,80))`);
    assert.deepEqual((await c.js(`text('a')`) as string).split('\n'), lines);
    assert.deepEqual(await c.js(`(()=>{const b=term('a').buffer.active;return [b.cursorX,b.cursorY]})()`), [6, 4]);
    // 친 직후에 온 글은 xterm 이 곧바로 그린다. 비운 뒤 되살리기까지 틈이 있으면 그때 친 Shift+Enter 가 글을 보내 버린다
    await feed('\x1b[>5u');
    await go(new Ime().write('a'));
    assert.equal(await c.js(`panes.a.feed({ev:'snap',id:'a',cols:113,rows:30,d:'다시\x1b[=5;1u'}); term('a')._core.coreService.kittyKeyboard.flags`), 5);
  });

  test('되살리기: 끝난 칸은 잠기고, 같은 번호로 새 화면이 오면 다시 쳐진다', async () => {
    await fresh();
    await c.js(`panes.a.feed({ev:'exit',id:'a',code:3}); new Promise((r)=>setTimeout(r,60))`);
    await go(new Ime().write('늦은 글.'));
    assert.equal(await typed(), '');
    // 붙자마자 끝난 터미널임을 알게 되면 잠긴 채로 둔다
    await c.js(`panes.a.feed({ev:'snap',id:'a',cols:80,rows:24,d:'끝난 화면'}); panes.a.feed({ev:'exit',id:'a',code:3}); new Promise((r)=>setTimeout(r,60))`);
    await go(new Ime().write('늦은 글.'));
    assert.equal(await typed(), '');
    await c.js(`panes.a.feed({ev:'exit',id:'a',code:3}); panes.a.feed({ev:'snap',id:'a',cols:80,rows:24,d:'sh$ '}); new Promise((r)=>setTimeout(r,60))`);
    await go(new Ime().write('ls 다시.'));
    await c.js(`panes.a.view.paste('붙임')`);
    assert.equal(await typed(), 'ls 다시.붙임');
    assert.deepEqual(await c.js('panes.a.notes'), []);
  });

  const focusTold = async (id = 'a') => { await nap(200); return await c.js(`panes['${id}'].told.map((m)=>m.d).filter((d)=>/^\x1b\\[[IO]$/.test(d)).map((d)=>d[2]).join('')`) as string; };
  if (where === 'Electron') test('초점: 다른 앱에 갔다 오면 떠남과 돌아옴을 한 번씩 알리고, 바로 친 글자도 흘리지 않는다', async () => {
    // 화면 없는 크롬은 초점을 잃지 않고, Electron 도 키를 한 번 넣고 나면 그렇다. 새로 띄워 글은 맨 끝에 친다
    const was = c, front = (enabled: boolean) => c.cmd('Emulation.setFocusEmulationEnabled', { enabled });
    await start();
    try {
      await fresh();
      await feed('\x1b[?1004h');
      await c.js(`clear('a'); window.left = 0; area('a').addEventListener('blur', () => { left++; })`);
      for (let n = 0; n < 5; n++) { await front(false); await nap(120); await front(true); await nap(200); }
      assert.equal(await focusTold(), 'OIOIOIOIOI');
      assert.equal(await c.js('left'), 10, '돌아올 때마다 맥의 입력 상태를 한 번 새로 잡는다');
      // 새로 잡는 그 틈에 또 떠나도 Claude 가 안다
      await c.js(`clear('a'); window.raf = requestAnimationFrame; window.requestAnimationFrame = () => 0`);
      await front(false);
      await nap(120);
      await front(true);
      await front(false);
      assert.equal(await focusTold(), 'OIO');
      await c.js(`window.requestAnimationFrame = raf; clear('a')`);
      await front(true);
      const i = new Ime();
      await go([...i.write('첫글자'), ...i.enter()]);
      assert.equal(await typed(), '첫글자\r');
      assert.equal(await focusTold(), 'I');
    } finally { c.close(); c = was; }
  });

  test('초점: 글 칸에서 새 칸으로 넘어와 화면이 곧바로 와도 초점을 알리고, 바로 닫으면 떠남도 알린다', async () => {
    for (const gap of [0, 5, 40]) {
      await fresh();
      await c.js(`(()=>{const i=document.createElement('input');document.body.append(i);i.focus();pane('b');panes.b.view.focus()})(); ${gap ? `new Promise((r)=>setTimeout(r,${gap})).then(()=>` : '('}panes.b.feed({ev:'snap',id:'b',cols:80,rows:24,d:'화면\\x1b[?1004h'}))`);
      assert.equal(await focusTold('b'), 'I', `${gap}ms 뒤에 온 화면`);
    }
    await c.js(`document.querySelector('input').focus(); clear('b'); panes.b.view.focus(); panes.b.view.dispose()`);
    assert.equal(await focusTold('b'), 'IO');
  });

  test('주소: 누르면 넘기고, Claude 에는 알리지 않는다. 끌면 그대로 알린다', async () => {
    await fresh();
    await feed(`${CLAUDE}\x1b[1;1H보기 https://a.kr/12를 눌러요 (http://b.kr/x?q=1&r=2). ingstory://card/7 끝\x1b[2;1H\x1b]8;;https://c.kr/숨은주소\x1b\\이어 보기\x1b]8;;\x1b\\ \x1b]8;;file:///etc/hosts\x1b\\파일\x1b]8;;\x1b\\\x1b[3;1H보통 글`);
    await c.js(`clear('a')`);
    const buttons = async () => ((await typed()).match(/\x1b\[<0;\d+;\d+[Mm]/g) ?? []).length;
    for (const [x, y] of [[8, 0], [36, 0], [58, 0], [3, 1]] as const) await click(x, y);
    assert.deepEqual(await c.js('panes.a.links'), ['https://a.kr/12', 'http://b.kr/x?q=1&r=2', 'ingstory://card/7', 'https://c.kr/숨은주소']);
    assert.equal(await buttons(), 0, 'Claude 가 같은 주소를 또 열지 않게 한다');
    await click(12, 1);
    assert.equal((await c.js('panes.a.links') as string[]).length, 4, '다른 종류의 주소는 넘기지 않는다');
    assert.equal(await buttons(), 2, '넘기지 않은 누름은 Claude 에 간다');
    await c.js(`clear('a')`);
    await click(3, 2);
    assert.equal(await buttons(), 2, '보통 글은 바로 Claude 에 간다');
    await c.js(`clear('a')`);
    await c.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await at(8, 0) });
    await nap(60);
    await drag([8, 0], [20, 2]);
    assert.equal(await buttons(), 2, '주소 위에서 시작한 끌기도 Claude 가 안다');
    assert.equal((await c.js('panes.a.links') as string[]).length, 4);
    // 마우스가 머문 줄에 나중에 흘러 들어온 주소도 바로 알아본다
    await click(5, 6);
    await feed('\x1b[7;1Hhttps://d.kr/later');
    await c.js(`clear('a')`);
    await mouse('mousePressed', 5, 6);
    await mouse('mouseReleased', 5, 6);
    assert.equal((await c.js('panes.a.links') as string[]).at(-1), 'https://d.kr/later');
    assert.equal(await buttons(), 0);
  });

  test('두 번 눌러 낱말, 찾기, 휠', async () => {
    await fresh();
    await feed('오늘 배포한 pickko-admin 확인\r\n다시 배포한 것');
    await click(6, 0, 2);
    assert.equal(await c.js(`panes.a.view.selection()`), '배포한');
    assert.deepEqual(await c.js(`[panes.a.view.find('배포'), term('a').getSelectionPosition().start.y, panes.a.view.find('배포'), term('a').getSelectionPosition().start.y, panes.a.view.find('배포', true), term('a').getSelectionPosition().start.y, panes.a.view.find('없는 말')]`), [true, 0, true, 1, true, 0, false]);
    await c.js(`panes.a.view.endFind()`);
    assert.equal(await c.js(`panes.a.view.selection()`), '');
    await feed(CLAUDE);
    await c.js(`clear('a')`);
    await c.cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', ...await at(5, 5), deltaX: 0, deltaY: -120 });
    await nap(120);
    assert.match(await typed(), /^(\x1b\[<64;6;6M)+$/, '휠은 Claude 로 간다');
  });

  test('모양과 WebGL: 잃으면 DOM 으로 그리고, 마흔 번 여닫아도 보던 칸이 산다', async () => {
    await fresh();
    await c.js(`pane('b'); panes.b.feed({ev:'out',id:'b',d:'보던 칸'}); 0`);
    const canvases = (id: string) => c.js(`panes['${id}'].view.el.querySelectorAll('.xterm-screen canvas').length`) as Promise<number>;
    const gl = await canvases('b') > 0;
    assert.ok(gl || where === '크롬', '맥 앱에서는 WebGL 로 그린다'); // 화면 없는 크롬에는 WebGL 이 없어 처음부터 DOM 이다
    await c.js(`(async()=>{for(let n=0;n<40;n++){pane('t');await new Promise(requestAnimationFrame);panes.t.view.dispose();delete panes.t}})()`);
    await nap(200);
    assert.equal(await canvases('b') > 0, gl, '다른 칸을 여닫아도 WebGL 을 잃지 않는다');
    await c.js(`(()=>{for(const v of panes.b.view.el.querySelectorAll('canvas')){v.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext()}})()`);
    await c.until(`panes.b.view.el.querySelector('.xterm-rows')?.textContent.includes('보던 칸')`, 6000);
    assert.deepEqual(await c.js(`(()=>{const o=term('b').options;return [o.fontFamily.split(',')[0],o.fontSize,o.fontWeight,o.fontWeightBold,o.lineHeight,o.theme.background,o.theme.foreground,term('b').unicode.activeVersion]})()`), ['"SF Mono"', 14, 500, 700, 1, '#282c34', '#ffffff', '15-graphemes']);
    assert.deepEqual(c.errors, []);
  });

  test('상주 프로세스에 붙어, 친 글이 셸까지 가고 다시 열면 그대로 보인다', async () => {
    const id = `t-${where}`;
    await terms.open({ id, file: '/bin/sh', args: ['-c', 'stty -echo raw; printf "준비\\033[?1004h\\033[c\\033]11;?\\007"; exec cat -v'], cwd: tmp, env: { PATH: '/usr/bin:/bin', TERM: 'xterm-256color', LANG: 'ko_KR.UTF-8' }, cols: 80, rows: 24, tag: {}, fg: '#ffffff', bg: '#282c34' });
    await c.js(`pane('${id}', { live: true }); panes['${id}'].view.focus(); 0`);
    await c.until(`text('${id}').includes('준비')`);
    const size = await c.js(`panes['${id}'].told.find((m)=>m.do==='size')`) as { cols: number };
    await c.until(`term('${id}').cols === ${size.cols}`);
    await go(new Ime().write('ok 1.'));
    await c.until(`text('${id}').includes('ok 1.')`);
    const seen = await c.js(`text('${id}')`) as string;
    assert.equal(seen.split('^[[?').length - 1, 1, `장치 질문의 답은 한 번이다: ${seen}`);
    assert.equal(seen.split(']11;rgb').length - 1, 1, `색 질문의 답은 한 번이다: ${seen}`);
    await c.js(`panes['${id}'].view.dispose(); delete panes['${id}']; pane('${id}', { live: true }); 0`);
    await c.until(`text('${id}').includes('ok 1.')`);
  });

  test('상주 프로세스에 붙어, 폭을 꽉 채운 화면도 다시 열면 그대로다', async () => {
    const id = `w-${where}`;
    // 크기가 정해진 뒤 한 글자를 받으면 칸을 끝까지 채운다
    await terms.open({ id, file: '/bin/sh', args: ['-c', 'stty -echo raw; printf 준비; head -c1 >/dev/null; set -- $(stty size); printf "\\033[?1049h"; i=1; while [ $i -lt $1 ]; do printf "\\033[$i;1H%0*d" $2 $i; i=$((i+1)); done; printf "\\033[$1;1H끝\\033[7;9H"; exec cat'], cwd: tmp, env: { PATH: '/usr/bin:/bin', TERM: 'xterm-256color', LANG: 'ko_KR.UTF-8' }, cols: 80, rows: 24, tag: {} });
    const now = () => c.js(`(()=>{const t=term('${id}'),b=t.buffer.active;return [t.cols,t.rows,b.cursorX,b.cursorY,text('${id}')]})()`) as Promise<[number, number, number, number, string]>;
    await c.js(`pane('${id}', { live: true }); 0`);
    await c.until(`(()=>{const m=panes['${id}'].told.find((x)=>x.do==='size');return m&&term('${id}').cols===m.cols&&m.cols!==80&&text('${id}').includes('준비')})()`);
    await terms.type(id, 'x');
    await c.until(`term('${id}').buffer.active.cursorY === 6`);
    const was = await now();
    assert.equal(was[4], await terms.text(id, 100));
    await c.js(`panes['${id}'].view.dispose(); delete panes['${id}']; pane('${id}', { live: true }); 0`);
    await c.until(`text('${id}').includes('0001')`);
    await nap(300);
    assert.deepEqual(await now(), was);
  });
});

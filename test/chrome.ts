// 화면 없는 크롬을 띄워 페이지를 눌러 본다. 은석님이 쓰는 크롬과는 다른 임시 프로필이다.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { scratch } from './scratch.ts';

function binary(): string {
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  const shells = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell')).sort().reverse() : [];
  for (const d of shells) for (const sub of readdirSync(join(cache, d)).filter((x) => x.startsWith('chrome'))) for (const f of ['chrome-headless-shell', 'headless_shell']) {
    const p = join(cache, d, sub, f);
    if (existsSync(p)) return p;
  }
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (existsSync(chrome)) return chrome;
  throw new Error('화면 시험에 쓸 크롬을 찾지 못했습니다');
}

async function attach(url: string) {
  const sock = new WebSocket(url);
  await new Promise((ok) => sock.addEventListener('open', ok));
  let id = 0;
  const wait = new Map<number, (v: any) => void>(), errors: string[] = [];
  sock.addEventListener('message', (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) { wait.get(m.id)?.(m.result ?? m.error); wait.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
  });
  const cmd = (method: string, params = {}) => new Promise<any>((ok) => { wait.set(++id, ok); sock.send(JSON.stringify({ id, method, params })); });
  await Promise.all([cmd('Runtime.enable'), cmd('Log.enable'), cmd('Page.enable')]);
  const js = async (expression: string) => {
    const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? '화면 스크립트 오류');
    return r.result?.value;
  };
  return {
    cmd, js, errors,
    /** 조건이 참이 될 때까지 기다린다 */
    until: async (expression: string, ms = 8000) => {
      for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) if (await js(expression)) return;
      throw new Error(`기다리던 화면이 되지 않았습니다: ${expression}`);
    },
    close: () => sock.close(),
  };
}
type Tab = { id: string; type: string; webSocketDebuggerUrl: string };
export async function chrome(args: string[] = []) {
  const p = spawn(binary(), ['--headless=new', '--no-first-run', '--disable-renderer-backgrounding', '--remote-debugging-port=0', `--user-data-dir=${scratch('cr-')}`, ...args, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  // 시험이 도중에 끊겨 close 까지 못 가도 크롬이 남아 돌지 않게 한다
  process.on('exit', () => p.kill());
  const ws = await new Promise<string>((ok, no) => {
    let s = '';
    p.stderr.on('data', (d) => { s += d; const m = /ws:\/\/\S+/.exec(s); if (m) ok(m[0]); });
    p.on('exit', () => no(new Error('크롬이 바로 꺼졌습니다')));
  });
  const at = `http://127.0.0.1:${new URL(ws).port}/json`, tabs = await (await fetch(`${at}/list`)).json() as Tab[], first = await attach(tabs.find((t) => t.type === 'page')!.webSocketDebuggerUrl);
  return {
    ...first,
    /** 같은 크롬에 창을 하나 더 연다 */
    another: async (url: string) => {
      const t = await (await fetch(`${at}/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json() as Tab, w = await attach(t.webSocketDebuggerUrl);
      return { ...w, close: () => { w.close(); void fetch(`${at}/close/${t.id}`).catch(() => {}); } };
    },
    close: () => { first.close(); p.kill(); },
  };
}

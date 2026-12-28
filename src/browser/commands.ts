// 명령 하나하나. 인자를 agent-browser(또는 CDP)로 옮기고 결과를 오르카 모양으로 돌려준다.
// 오르카 v1.4.320 src/cli/browser/* · src/main/browser/agent-browser/* 를 따랐다.
import { randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve as absolute } from 'node:path';
import { commandNames } from './args.ts';
import { BrowserError } from './cdp.ts';
import { ab, attach, close, current, ensureProfile, grant, hold, downloads, mine, open, owner, resolve, reveal, save, stopProfile, targets, sync, type Tab } from './tabs.ts';
import * as format from './format.ts';
import { ade, dropPage, handFile, idleMs, pages, privateDir, profileLabel, profiles, readJson, root, safeProfile, saveProfiles, wantDir, writeJson, type Want } from './state.ts';

export type Context = { id: string; flags: Map<string, string | true>; stdin: () => Promise<string> };
/** result 를 `--json` 으로 그대로 내고, 아니면 text 로 옮긴다. failed 면 끝난 코드 1 */
export type Output = { result: any; text: (r: any) => string; failed?: boolean };

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const bad = (message: string) => new BrowserError('invalid_argument', message);
const str = (c: Context, name: string): string | undefined => {
  const v = c.flags.get(name);
  if (v === true || v === '') throw bad(`Missing value for --${name}.`);
  return v;
};
const req = (c: Context, name: string, empty = false): string => {
  const v = c.flags.get(name);
  if (typeof v !== 'string' || (!v && !empty)) throw bad(`Missing required --${name}`);
  return v;
};
const num = (c: Context, name: string): number | undefined => {
  const v = str(c, name);
  if (v === undefined) return undefined;
  if (!Number.isFinite(Number(v))) throw bad(`Invalid --${name} value: ${v}`);
  return Number(v);
};
const reqNum = (c: Context, name: string) => num(c, name) ?? (() => { throw bad(`Missing required --${name}`); })();
const positive = (c: Context, name: string): number | undefined => {
  const n = num(c, name);
  if (n !== undefined && (!Number.isInteger(n) || n <= 0)) throw bad(`Invalid --${name} value: ${n}`);
  return n;
};
function element(c: Context): string {
  if (c.flags.has('element') && c.flags.has('selector')) throw bad('Use either --element or --selector, not both');
  const e = str(c, 'element') ?? str(c, 'selector');
  if (e === undefined) throw bad('Missing required --element or --selector');
  if (e.startsWith('-')) throw bad('Element selector cannot start with "-". Use a ref (e.g. @e3), CSS selector, or xpath=//...');
  return e;
}
/** agent-browser 는 제 전역 옵션과 같은 글은 값 자리에서도 옵션으로 먹는다. 조용히 빈 값이 들어가지 않게 막는다 */
function operands(command: string[], ...values: string[]) {
  for (const v of values) if (GLOBAL_OPTIONS.has(v.split('=')[0])) throw bad(`${JSON.stringify(v)} 는 agent-browser 의 옵션 이름이라 값으로 넘길 수 없습니다.`);
  return [...command, ...values];
}

/** 주소창처럼 빠진 http(s) 를 채운다. 검색어로는 보내지 않는다 */
export function address(raw: string): string {
  const s = raw.trim();
  if (s === 'about:blank' || /^(https?|file|data):/i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s) || !s || /\s/.test(s)) throw bad(`Unsupported browser URL: ${raw}`);
  const local = /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(s);
  return `${local ? 'http' : 'https'}://${s}`;
}
/** 검색 열쇠가 실린 Kagi 주소는 정품처럼 가려서 낸다 */
export const redact = (url: string) => url.replace(/^(https:\/\/(?:www\.)?kagi\.com\/[^#]*?[?&]token=)[^&#]+/i, '$1[redacted]');
const info = async (t: Tab) => {
  const { targetInfo } = await t.chrome.cdp.send('Target.getTargetInfo', { targetId: t.target });
  return { url: redact(targetInfo.url), title: redact(targetInfo.title) };
};

type Dialog = { hasDialog: boolean; message?: string; type?: string; defaultPrompt?: string };
const dialog = async (t: Tab): Promise<Dialog> => (await ab(t, ['dialog', 'status'])).data;
const dialogError = (code: string, lead: string, d: Dialog, id: string) => new BrowserError(code,
  `${lead}: ${JSON.stringify((d.message ?? '').slice(0, 500))}. Answer it with \`orca dialog accept --page ${id}${d.type === 'prompt' ? ' --text <answer>' : ''}\` or \`orca dialog dismiss --page ${id}\``);
async function noDialog(t: Tab) {
  const d = await dialog(t);
  if (d.hasDialog) throw dialogError('browser_dialog_open', `A JavaScript ${d.type} is open on this page`, d, t.id);
}

/** 페이지 안에서 JS 를 돌린다. 확인창이 뜨면 답이 오지 않으므로 그 사건을 함께 기다린다 */
async function evaluate(t: Tab, expression: string, ms = 60_000): Promise<any> {
  const tab = await attach(t.chrome.cdp, t.target);
  let opened: (e: Error) => void = () => {};
  const blocked = new Promise<never>((_, no) => { opened = no; });
  blocked.catch(() => {});
  t.chrome.cdp.on((method, p, session) => {
    if (session === tab.sessionId && method === 'Page.javascriptDialogOpening') opened(dialogError('browser_dialog_opened', `A JavaScript ${p.type} opened`, p, t.id));
  });
  await tab.send('Page.enable');
  const reply = await Promise.race([tab.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, ms), blocked]);
  if (reply.exceptionDetails) throw new BrowserError('browser_eval_error', reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
  return reply.result;
}

// 동작 뒤에 무엇이 달라졌는지(effects). 정품과 같은 자리에 같은 이름으로 싣는다
function pageChange(reply: any) {
  const s = reply?.snapshot;
  if (s?.kind === 'unchanged') return 'unchanged';
  const change = s?.kind === 'delta' ? s.treeChange : undefined;
  const all: string[] | undefined = s?.kind === 'full' ? s.tree.split('\n') : change?.lines;
  if (!all) return undefined;
  const lines: string[] = [];
  let chars = 0, clipped = false;
  for (const line of all) {
    const ref = /\bref=e\d+/.exec(line)?.[0], short = line.length <= 200 ? line : `${line.slice(0, 200)}…${ref && !line.slice(0, 200).includes(ref) ? ` [${ref}]` : ''}`;
    if (chars + short.length > 6000) break;
    clipped ||= short !== line;
    lines.push(short);
    chars += short.length + 1;
  }
  return { lines, removedLines: change?.deleteCount ?? 0, full: s.kind === 'full', truncated: clipped || lines.length < all.length };
}
const QUIET = `new Promise((done) => { let t; const o = new MutationObserver(() => { clearTimeout(t); t = setTimeout(end, 200, true); });
const end = (q) => { o.disconnect(); clearTimeout(t); clearTimeout(max); done(q); }; const max = setTimeout(end, 750, false);
o.observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); t = setTimeout(end, 200, true); })`;
const delta = async (t: Tab) => (await ab(t, ['snapshot', '--delta'], 5000)).data;

async function withEffects(t: Tab, action: () => Promise<any>): Promise<any> {
  await noDialog(t);
  const start = await info(t), before = new Set((await targets(t.chrome)).map((x) => x.targetId)), since = Date.now();
  if (!t.delta) await delta(t).then(() => save(t, { delta: true }), () => {});
  const errors: string[] = [];
  const tab = await attach(t.chrome.cdp, t.target);
  t.chrome.cdp.on((method, p, session) => {
    if (session !== tab.sessionId || errors.length >= 5) return;
    // 켜는 순간 지난 기록이 다시 오므로 이번 동작 뒤의 것만 담는다
    if (method === 'Runtime.consoleAPICalled' && p.type === 'error' && p.timestamp >= since) errors.push(String(p.args.map((a: any) => a.value ?? a.description).join(' ')).slice(0, 300));
    if (method === 'Runtime.exceptionThrown' && p.timestamp >= since) errors.push((p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 300));
  });
  await tab.send('Runtime.enable');
  const result = await action();
  const after = await dialog(t);
  if (after.hasDialog) throw dialogError('browser_dialog_opened', `The action opened a JavaScript ${after.type}`, after, t.id);
  await sleep(50);
  // 넘어가는 중인 문서는 5초까지 기다린다
  let loading = true;
  for (const end = Date.now() + 5000; loading && Date.now() < end;) {
    const r = await tab.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, 2000).catch(() => null);
    loading = r?.result?.value !== 'complete';
    if (loading) await sleep(100);
  }
  const quiet = loading ? false : await evaluate(t, QUIET, 3000).then((r) => r.value === true, () => false);
  const effects: any = { settled: !loading && quiet };
  const now = await info(t);
  if (now.url !== start.url) effects.url = now.url;
  if (now.url !== start.url || now.title !== start.title) effects.title = now.title;
  if (loading) effects.loading = true;
  else effects.page = pageChange(await delta(t).catch(() => undefined));
  if (effects.page === undefined) await save(t, { delta: false });
  await sync(t.profile);
  const fresh = (await targets(t.chrome)).filter((x) => x.openerId === t.target && !before.has(x.targetId));
  if (fresh.length) effects.newTabs = fresh.slice(0, 5).map((x) => ({ browserPageId: pages().find((p) => p.target === x.targetId)?.id, url: redact(x.url) }));
  if (errors.length) effects.consoleErrors = errors;
  // 결과에 이미 적힌 주소·제목은 되풀이하지 않는다
  if (effects.url === result.url) { delete effects.url; if (effects.title === result.title) delete effects.title; }
  return { ...result, effects };
}

/** 대상 탭을 고르고, --expect-url 을 확인하고, 도는 동안 탭을 붙들어 둔다 */
async function onPage(c: Context, run: (t: Tab) => Promise<Output>): Promise<Output> {
  const t = await resolve(str(c, 'page')), release = hold(t, Math.max(100, Math.min(10_000, idleMs() / 3)));
  try {
    const expected = str(c, 'expect-url');
    if (expected === undefined) return await run(t);
    const actual = (await info(t)).url;
    if (actual !== expected) throw Object.assign(new BrowserError('browser_expected_url_mismatch', `The page is at ${actual}, not ${expected}. Nothing was done.`), { data: { expectedUrl: expected, actualUrl: actual, browserPageId: t.id, mayHaveStarted: false } });
    const out = await run(t);
    return { ...out, result: { ...out.result, browserPageId: t.id, checkedUrl: actual } };
  } finally {
    release();
  }
}
const CLIPBOARD = ['clipboardReadWrite', 'clipboardSanitizedWrite'];
type Handler = (c: Context) => Promise<Output>;
/** 페이지를 바꾸는 명령. 인자를 다 확인한 뒤에야 브라우저를 건드린다 */
const act = (make: (c: Context) => { run: (t: Tab) => Promise<any>; text: (r: any) => string }): Handler => async (c) => {
  const { run, text } = make(c);
  return onPage(c, async (t) => ({ result: await withEffects(t, () => run(t)), text }));
};
/** 읽거나 설정만 하는 명령 */
const look = (make: (c: Context) => { run: (t: Tab) => Promise<any>; text: (r: any) => string }): Handler => async (c) => {
  const { run, text } = make(c);
  return onPage(c, async (t) => { await noDialog(t); return { result: await run(t), text }; });
};
const call = async (t: Tab, args: string[], ms?: number) => (await ab(t, args, ms)).data;
const json = (v: any) => JSON.stringify(v, null, 2);

async function goto(t: Tab, url: string) {
  try { await call(t, ['open', url], 60_000); } catch (e) {
    if (!(e instanceof BrowserError) || e.code !== 'browser_error') throw e;
    throw new BrowserError('browser_error', `Failed to navigate browser page ${t.id}: ${e.message}`);
  }
  return info(t);
}

/** 은석님이나 세션이 고른 폴더. 없을 때만 만들고, 있는 폴더의 권한은 건드리지 않는다 */
function userDir(path: string): string {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}

/** 화면·PDF 를 담는 곳. 하루 지난 것은 치운다(정품과 같다) */
function captureDir(): string {
  const own = process.env.ORCA_BROWSER_SCREENSHOT_TMPDIR, dir = own ? userDir(own) : privateDir(join(tmpdir(), 'orca-browser-screenshots'));
  for (const f of readdirSync(dir)) if (/-(screenshot\.(png|jpg)|page\.pdf)$/.test(f)) {
    try { if (Date.now() - statSync(join(dir, f)).mtimeMs > 86_400_000) rmSync(join(dir, f), { force: true }); } catch { /* 다른 명령이 먼저 지웠다 */ }
  }
  return dir;
}
/** 화면에는 로그인한 내용이 찍힌다. agent-browser 는 0644 로 쓴다 */
const secret = (path: string) => chmodSync(path, 0o600);
const expires = () => new Date(Date.now() + 86_400_000).toISOString();
const screenshot = (full: boolean): Handler => async (c) => {
  const format_ = (str(c, 'format') ?? 'png').toLowerCase().replace('jpg', 'jpeg');
  if (format_ !== 'png' && format_ !== 'jpeg') throw bad('--format must be png or jpeg');
  return look(() => ({
    run: async (t) => {
      const path = join(captureDir(), `${c.id}-screenshot.${format_ === 'jpeg' ? 'jpg' : 'png'}`);
      const data = await call(t, ['screenshot', path, ...full ? ['--full'] : [], ...c.flags.has('annotate') ? ['--annotate'] : [], ...c.flags.has('if-changed') ? ['--if-changed'] : [], '--screenshot-format', format_], 60_000);
      if (data.changed === false) return { format: format_, changed: false };
      secret(path);
      return { format: format_, ...data.changed === undefined ? {} : { changed: data.changed }, ...data.annotations ? { annotations: data.annotations } : {}, path, expiresAt: expires() };
    },
    text: format.formatScreenshot,
  }))(c);
};

async function download(t: Tab, selector: string, path: string) {
  const dir = privateDir(ade('downloads')), mark = join(privateDir(wantDir(t.profile)), String(process.pid));
  const want = () => readJson<Want>(mark)!;
  writeJson(mark, { frame: t.target } satisfies Want);
  try {
    await downloads(t.profile, t.chrome.pid, (a) => a.want.includes(process.pid));
    await call(t, ['click', selector]);
    for (const end = Date.now() + 10_000; !want().guid; await sleep(50)) if (Date.now() > end) throw new BrowserError('browser_download_not_started', `Clicking ${selector} did not start a download within 10s.`);
    for (const end = Date.now() + 60_000; !want().state; await sleep(50)) if (Date.now() > end) throw new BrowserError('browser_download_in_progress', 'The download is still in progress.');
    const { guid, state } = want();
    if (state !== 'completed') throw new BrowserError('browser_download_failed', `The download was ${state}.`);
    userDir(dirname(path));
    copyFileSync(join(dir, guid!), path);
    secret(path);
    rmSync(join(dir, guid!), { force: true });
    return { path };
  } finally {
    rmSync(mark, { force: true });
    await downloads(t.profile, t.chrome.pid, (a) => !a.want.includes(process.pid)).catch(() => {});
  }
}

// exec: 오르카 v1.4.320 protocol/agent-browser-passthrough-arguments.ts
function words(input: string): string[] {
  const out: string[] = [];
  let value = '', quoted = false, quote = '', escaped = false;
  for (const ch of input.trim()) {
    if (escaped) { value += ch; escaped = false; } else if (ch === '\\' && quote !== "'") escaped = true;
    else if (quote) { if (ch === quote) { quote = ''; quoted = true; } else value += ch; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (/\s/.test(ch)) { if (value || quoted) out.push(value); value = ''; quoted = false; }
    else value += ch;
  }
  if (quote) throw bad('Browser command has an unclosed quote.');
  if (value || quoted) out.push(value);
  return out;
}
const GLOBAL_OPTIONS = new Set('--action-policy --allow-file-access --allowed-domains --annotate --args --auto-connect --ca-cert --capture --cdp --cdp-headers --color-scheme --config --confirm-actions --confirm-interactive --content-boundaries --debug --device --download-path --enable --engine --executable-path --extension --fix --headed --headers --hide-scrollbars --idle-timeout --ignore-https-errors --init-script --input-mode --json --max-output --model --namespace --no-auto-connect --no-auto-dialog --no-ca-cert --no-pin-tab --no-webmcp --offline --pin-tab --profile --provider --proxy --proxy-bypass --quick --quiet --relaunch --restore --restore-check-fn --restore-check-text --restore-check-url --restore-save --screenshot-dir --screenshot-format --screenshot-quality --session --session-name --state --use-system-ca --user-agent --verbose --webgpu -p -q -v'.split(' '));
const REFUSED = new Set('connect inspect stream auth tab window close quit exit state session install upgrade doctor dashboard profiles plugin plugins mcp chat download'.split(' '));
function guard(args: string[]) {
  for (const a of args) if (GLOBAL_OPTIONS.has(a.split('=')[0])) throw bad(`exec does not run agent-browser's global option ${a.split('=')[0]}. Orca sets global options itself.`);
  const [command, sub] = args;
  if (!command) throw bad('exec does not run an empty command. Put the agent-browser command first.');
  if (REFUSED.has(command)) throw bad(`exec does not run \`${command}\`. Use the typed commands.`);
  if (command === 'cookies' && sub === 'clear') throw bad('exec does not run `cookies clear`. It signs you out everywhere. Use `orca cookie delete --name <name> --domain <domain>`.');
  if (command === 'wait' && args.includes('--download')) throw bad('exec does not run `wait --download`. Use `orca download`.');
  if (command === 'click' && args.includes('--new-tab')) throw bad('exec does not run `click --new-tab`. Use the typed tab commands.');
  if (command === 'batch') for (const step of args.slice(1)) if (step !== '--bail') guard(words(step));
}

const tabView = async (t: Tab, index: number, active: boolean) => ({
  browserPageId: t.id, profileId: t.profile, index, ...await info(t), active, loadError: null, certificateFailure: null,
  worktreeId: t.cwd, profileLabel: profileLabel(t.profile), loaded: true,
});
const views = async () => { const all = await mine(), top = current(all); return Promise.all(all.map((t, i) => tabView(t, i, t.id === top?.id))); };

/** 지금 탭 목록의 번호나 --page 로 하나를 고른다 */
async function pick(c: Context): Promise<{ tab: Tab; index: number }> {
  const all = await mine(), page = str(c, 'page'), index = c.flags.has('index') ? num(c, 'index') : undefined;
  const tab = page ? all.find((t) => t.id === page) : index !== undefined ? all[index] : current(all);
  if (!tab) throw new BrowserError(page ? 'browser_tab_not_found' : 'browser_no_tab', page ? `Browser page ${page} was not found` : index !== undefined ? `No tab at index ${index}` : 'No browser tab open in this worktree');
  return { tab, index: all.indexOf(tab) };
}

/** 같은 번호의 페이지를 다른 프로필에 다시 연다 */
async function moveTo(c: Context, profile: string, id?: string) {
  const { tab } = await pick(c), url = (await tab.chrome.cdp.send('Target.getTargetInfo', { targetId: tab.target })).targetInfo.url;
  if (!id) await close(tab);
  const next = await open(profile, id ? { id } : { id: tab.id, at: tab.at, seq: tab.seq });
  if (url !== 'about:blank') await goto(next, url).catch(() => {});
  return { from: tab.id, to: next.id };
}
const profileOf = (c: Context) => safeProfile(req(c, 'profile'));
const known = (id: string) => { if (!profiles().profiles.some((p) => p.id === id)) throw new BrowserError('browser_profile_unavailable', `Browser profile ${id} was not found`); return id; };

const button = (c: Context) => {
  const b = str(c, 'button')?.toLowerCase() ?? 'left';
  if (!['left', 'right', 'middle'].includes(b)) throw bad('--button must be one of: left, right, middle');
  return b;
};
const position = (c: Context): [string, string] | undefined => {
  if (!c.flags.has('x') && !c.flags.has('y')) return undefined;
  if (!c.flags.has('x') || !c.flags.has('y')) throw bad('Mouse position requires both --x and --y');
  return [String(reqNum(c, 'x')), String(reqNum(c, 'y'))];
};
const mouseButton = (verb: 'down' | 'up'): Handler => act((c) => {
  const b = button(c), at = position(c);
  return { run: async (t) => { if (at) await call(t, ['mouse', 'move', ...at]); return call(t, ['mouse', verb, b]); }, text: () => `Mouse button ${b} ${verb === 'down' ? 'pressed' : 'released'}${at ? ` at ${at}` : ''}` };
});
const checked = (on: boolean): Handler => act((c) => {
  const e = element(c);
  return { run: async (t) => { await call(t, [on ? 'check' : 'uncheck', e]); return { checked: on }; }, text: () => `${on ? 'Checked' : 'Unchecked'} ${e}` };
});
const storage = (kind: 'local' | 'session'): [string, Handler][] => [
  [`storage ${kind} get`, look((c) => { const key = req(c, 'key'); return { run: (t) => call(t, operands(['storage', kind, 'get'], key)), text: json }; })],
  [`storage ${kind} set`, look((c) => { const key = req(c, 'key'), value = req(c, 'value', true); return { run: (t) => call(t, operands(['storage', kind, 'set'], key, value)), text: () => `${kind}Storage["${key}"] set` }; })],
  [`storage ${kind} clear`, look(() => ({ run: (t) => call(t, ['storage', kind, 'clear']), text: () => `${kind}Storage cleared` }))],
];
const history = (verb: 'back' | 'forward' | 'reload', text: (r: any) => string): Handler => act(() => ({ run: async (t) => { await call(t, [verb], 60_000); return info(t); }, text }));
const entries = (items: any[], limit: number | undefined) => ({ entries: limit !== undefined && items.length > limit ? items.slice(-limit) : items, truncated: limit !== undefined && items.length > limit });

export const handlers: Record<string, Handler> = {
  snapshot: look((c) => {
    const depth = positive(c, 'depth'), selector = str(c, 'selector');
    const args = ['snapshot', ...c.flags.has('interactive') ? ['-i'] : [], ...c.flags.has('compact') ? ['-c'] : [], ...depth ? ['-d', String(depth)] : [], ...selector ? ['-s', selector] : [], ...c.flags.has('urls') ? ['-u'] : [], ...c.flags.has('delta') ? ['--delta'] : [], ...c.flags.has('full') ? ['--full'] : []];
    return {
      run: async (t) => {
        // 바로 앞이 그냥 snapshot 이었으면 데몬의 옛 기준과 견주지 않고 전체를 새로 준다
        const data = await call(t, c.flags.has('delta') && !t.delta ? [...args, '--full'] : args, 60_000);
        // 방금 본 전체 나무가 다음 동작의 비교 기준이 되게 새로 잡는다
        await save(t, { delta: c.flags.has('delta') });
        return { ...data, browserPageId: t.id, ...await info(t), ...data.origin ? { origin: redact(data.origin) } : {} };
      },
      text: format.formatSnapshot,
    };
  }),
  screenshot: screenshot(false),
  'full-screenshot': screenshot(true),
  pdf: look((c) => ({
    run: async (t) => { const path = join(captureDir(), `${c.id}-page.pdf`); await call(t, ['pdf', path], 60_000); secret(path); return { path, expiresAt: expires() }; },
    text: (r) => `PDF saved to ${r.path}`,
  })),
  eval: look((c) => {
    const expression = req(c, 'expression');
    return {
      run: async (t) => {
        const r = await evaluate(t, expression);
        return { result: r.value !== undefined ? (typeof r.value === 'object' && r.value !== null ? JSON.stringify(r.value) : String(r.value)) : (r.description ?? ''), origin: (await info(t)).url };
      },
      text: (r) => r.result,
    };
  }),
  wait: look((c) => {
    const what = { selector: str(c, 'selector'), text: str(c, 'text'), url: str(c, 'url'), load: str(c, 'load'), fn: str(c, 'fn') };
    const state = str(c, 'state'), pause = Object.values(what).every((v) => v === undefined);
    const timeout = positive(c, 'timeout') ?? (pause ? positive(c, 'time') : undefined);
    if (!pause && c.flags.has('time')) throw bad('--time 은 그냥 쉴 때만 씁니다. 조건을 기다리는 시간은 --timeout 입니다.');
    if (pause && timeout === undefined) throw bad('wait needs a condition (--selector, --text, --url, --load, --fn) or --timeout <ms>');
    for (const v of [...Object.values(what), state]) if (v?.startsWith('-')) throw bad('Wait conditions cannot start with "-".');
    const limit = timeout ?? 25_000;
    const args = pause ? ['wait', String(limit)] : ['wait', ...what.selector ? [what.selector] : [], ...(['text', 'url', 'load', 'fn'] as const).flatMap((k) => what[k] ? [`--${k}`, what[k]] : []), ...state && state !== 'visible' ? ['--state', state] : [], '--timeout', String(limit)];
    return {
      run: (t) => call(t, args, limit + 10_000).catch((e) => { throw e.code === 'browser_timeout' ? new BrowserError('browser_timeout', `Timed out waiting for browser condition after ${limit}ms.`) : e; }),
      text: json,
    };
  }),
  goto: async (c) => {
    const url = address(req(c, 'url'));
    return act(() => ({ run: (t) => goto(t, url), text: (r) => `Navigated to ${r.url} — ${r.title}` }))(c);
  },
  back: history('back', (r) => `Back to ${r.url} — ${r.title}`),
  forward: history('forward', (r) => `Navigated forward to ${r.url}`),
  reload: history('reload', (r) => `Reloaded ${r.url} — ${r.title}`),

  click: act((c) => { const e = element(c); return { run: (t) => call(t, ['click', e]), text: (r) => `Clicked ${r.clicked}` }; }),
  dblclick: act((c) => { const e = element(c); return { run: (t) => call(t, ['dblclick', e]), text: () => `Double-clicked ${e}` }; }),
  fill: async (c) => {
    const e = element(c);
    let value: string;
    if (c.flags.has('value-stdin')) {
      if (c.flags.has('value')) throw bad('Use either --value or --value-stdin, not both');
      value = (await c.stdin()).replace(/\r?\n$/, '');
      if (!value) throw bad('Missing value from stdin');
    } else value = req(c, 'value', true);
    return act(() => ({ run: async (t) => { await call(t, operands(['fill'], e, value)); return { filled: e }; }, text: (r) => `Filled ${r.filled}` }))(c);
  },
  type: act((c) => { const input = req(c, 'input'); return { run: async (t) => { await call(t, operands(['keyboard', 'type'], input)); return { typed: true }; }, text: () => 'Typed input' }; }),
  inserttext: act((c) => { const text = req(c, 'text'); return { run: async (t) => { await call(t, operands(['keyboard', 'inserttext'], text)); return { inserted: true }; }, text: () => 'Text inserted' }; }),
  select: act((c) => { const e = element(c), value = req(c, 'value', true); return { run: (t) => call(t, operands(['select'], e, value)), text: (r) => `Selected ${r.selected}` }; }),
  check: checked(true),
  uncheck: checked(false),
  focus: act((c) => { const e = element(c); return { run: async (t) => { await call(t, ['focus', e]); return { focused: e }; }, text: (r) => `Focused ${r.focused}` }; }),
  clear: act((c) => { const e = element(c); return { run: async (t) => { await call(t, ['fill', e, '']); return { cleared: e }; }, text: (r) => `Cleared ${r.cleared}` }; }),
  'select-all': act((c) => { const e = element(c); return { run: async (t) => { await call(t, ['focus', e]); await evaluate(t, 'document.activeElement?.select?.()'); return { selected: e }; }, text: (r) => `Selected all in ${r.selected}` }; }),
  keypress: act((c) => { const key = req(c, 'key'); return { run: async (t) => { await call(t, operands(['press'], key)); return { pressed: key }; }, text: (r) => `Pressed ${r.pressed}` }; }),
  hover: act((c) => { const e = element(c); return { run: (t) => call(t, ['hover', e]), text: (r) => `Hovered ${r.hovered}` }; }),
  drag: act((c) => { const from = req(c, 'from'), to = req(c, 'to'); return { run: async (t) => { await call(t, ['drag', from, to]); return { dragged: { from, to } }; }, text: () => `Dragged ${from} → ${to}` }; }),
  upload: act((c) => {
    const e = element(c), files = req(c, 'files').split(',').map((f) => f.trim()).filter(Boolean).map((f) => absolute(f));
    for (const f of files) if (!existsSync(f)) throw bad(`File not found: ${f}`);
    return { run: async (t) => { await call(t, ['upload', e, ...files]); return { uploaded: files.length }; }, text: (r) => `Uploaded ${r.uploaded} file(s)` };
  }),
  download: act((c) => { const selector = req(c, 'selector'), path = absolute(req(c, 'path')); return { run: (t) => download(t, selector, path), text: () => `Downloaded to ${path}` }; }),
  highlight: look((c) => { const selector = req(c, 'selector'); return { run: (t) => call(t, ['highlight', selector]), text: () => `Highlighted ${selector}` }; }),
  scroll: act((c) => {
    const direction = req(c, 'direction'), amount = positive(c, 'amount');
    if (direction !== 'up' && direction !== 'down') throw bad('--direction must be "up" or "down"');
    return { run: async (t) => { await call(t, ['scroll', direction, ...amount ? [String(amount)] : []]); return { scrolled: direction }; }, text: (r) => `Scrolled ${r.scrolled}` };
  }),
  scrollintoview: act((c) => { const e = element(c); return { run: (t) => call(t, ['scrollintoview', e]), text: () => `Scrolled ${e} into view` }; }),
  get: look((c) => {
    const what = req(c, 'what'), e = c.flags.has('element') || c.flags.has('selector') ? element(c) : undefined;
    return { run: (t) => call(t, ['get', what, ...e ? [e] : []]), text: (r) => typeof r === 'string' ? r : json(r) };
  }),
  is: look((c) => { const what = req(c, 'what'), e = element(c); return { run: (t) => call(t, ['is', what, e]), text: (r) => String(r[what]) }; }),
  find: async (c) => {
    const locator = req(c, 'locator'), value = req(c, 'value'), action = req(c, 'action'), text = c.flags.get('text');
    const args = operands(['find'], locator, value, action, ...typeof text === 'string' ? [text] : []);
    return (action === 'text' ? look : act)(() => ({ run: (t) => call(t, args), text: ({ effects: _, ...r }) => json(r) }))(c);
  },
  'mouse move': act((c) => { const x = reqNum(c, 'x'), y = reqNum(c, 'y'); return { run: (t) => call(t, ['mouse', 'move', String(x), String(y)]), text: () => `Mouse moved to ${x},${y}` }; }),
  'mouse click': act((c) => {
    const x = reqNum(c, 'x'), y = reqNum(c, 'y'), b = button(c);
    return { run: async (t) => { await call(t, ['mouse', 'move', String(x), String(y)]); await call(t, ['mouse', 'down', b]); await call(t, ['mouse', 'up', b]); return { x, y, button: b }; }, text: () => `Mouse ${b} clicked at ${x},${y}` };
  }),
  'mouse down': mouseButton('down'),
  'mouse up': mouseButton('up'),
  'mouse wheel': act((c) => {
    const dy = reqNum(c, 'dy'), dx = num(c, 'dx');
    return { run: (t) => call(t, ['mouse', 'wheel', String(dy), ...dx === undefined ? [] : [String(dx)]]), text: () => `Mouse wheel scrolled dy=${dy}${dx === undefined ? '' : ` dx=${dx}`}` };
  }),

  viewport: look((c) => {
    if (c.flags.has('mobile')) throw new BrowserError('not_supported', '--mobile 은 새 앱에는 없습니다. `orca set device --name "iPhone 15"` 를 쓰십시오.');
    if (c.flags.has('reset')) {
      if (['width', 'height', 'scale'].some((f) => c.flags.has(f))) throw bad('--reset takes no --width, --height, --scale or --mobile');
      return { run: async (t) => { await call(t, ['set', 'viewport', '1280', '720', '1']); return { reset: true }; }, text: () => 'Viewport reset' };
    }
    const width = reqNum(c, 'width'), height = reqNum(c, 'height'), scale = num(c, 'scale') ?? 1;
    return { run: (t) => call(t, ['set', 'viewport', String(width), String(height), String(scale)]), text: (r) => `Viewport set to ${r.width}×${r.height}` };
  }),
  geolocation: look((c) => {
    const latitude = reqNum(c, 'latitude'), longitude = reqNum(c, 'longitude'), accuracy = num(c, 'accuracy') ?? 1;
    return {
      run: async (t) => {
        await grant(t, ['geolocation']);
        await call(t, ['set', 'geo', String(latitude), String(longitude)]);
        return { latitude, longitude, accuracy };
      },
      text: () => `Geolocation set to ${latitude}, ${longitude}`,
    };
  }),
  'set device': look((c) => { const name = req(c, 'name'); return { run: (t) => call(t, ['set', 'device', name]), text: () => `Device emulation set to ${name}` }; }),
  'set offline': look((c) => {
    const state = str(c, 'state');
    if (state !== undefined && state !== 'on' && state !== 'off') throw bad('--state must be on or off');
    return { run: async (t) => { const on = state ? state === 'on' : !t.offline; const r = await call(t, ['set', 'offline', on ? 'on' : 'off']); await save(t, { offline: on }); return r; }, text: () => `Offline mode ${state ?? 'toggled'}` };
  }),
  'set headers': look((c) => {
    const headers = req(c, 'headers');
    try { JSON.parse(headers); } catch { throw bad('--headers must be a JSON object'); }
    return { run: (t) => call(t, ['set', 'headers', headers]), text: () => 'Extra HTTP headers set' };
  }),
  'set credentials': look((c) => { const user = req(c, 'user'), pass = req(c, 'pass', true); return { run: (t) => call(t, operands(['set', 'credentials'], user, pass)), text: () => `HTTP auth credentials set for ${user}` }; }),
  'set media': look((c) => {
    const scheme = str(c, 'color-scheme'), motion = str(c, 'reduced-motion');
    if (scheme !== undefined && scheme !== 'dark' && scheme !== 'light') throw bad(`Unsupported --color-scheme: ${scheme} (expected dark or light)`);
    if (motion !== undefined && motion !== 'reduce' && motion !== 'no-preference') throw bad(`Unsupported --reduced-motion: ${motion} (expected reduce or no-preference)`);
    return { run: (t) => call(t, ['set', 'media', ...scheme ? [scheme] : [], ...motion === 'reduce' ? ['reduced-motion'] : []]), text: () => 'Media preferences set' };
  }),
  'clipboard read': look(() => ({ run: async (t) => { await grant(t, CLIPBOARD); return call(t, ['clipboard', 'read']); }, text: json })),
  'clipboard write': look((c) => { const text = req(c, 'text'); return { run: async (t) => { await grant(t, CLIPBOARD); return call(t, operands(['clipboard', 'write'], text)); }, text: () => 'Clipboard updated' }; }),
  // 확인창이 떠 있을 때 부르는 것이라 noDialog 를 거치지 않는다
  'dialog accept': (c) => answer(c, true),
  'dialog dismiss': (c) => answer(c, false),
  ...Object.fromEntries([...storage('local'), ...storage('session')]),

  'cookie get': look((c) => ({ run: async (t) => ({ cookies: (await call(t, ['cookies', 'get'])).cookies }), text: (r) => r.cookies.length === 0 ? 'No cookies' : r.cookies.map((k: any) => `${k.name}=${k.value} (${k.domain})`).join('\n') })),
  'cookie set': look((c) => {
    const name = req(c, 'name'), value = req(c, 'value', true);
    const extra = (['domain', 'path', 'sameSite', 'expires'] as const).flatMap((k) => { const v = str(c, k); return v === undefined ? [] : [`--${k}`, v]; });
    if (name.startsWith('-') || value.startsWith('-')) throw bad('Cookie fields cannot start with "-".');
    return { run: async (t) => { await call(t, ['cookies', 'set', name, value, ...extra, ...c.flags.has('secure') ? ['--secure'] : [], ...c.flags.has('httpOnly') ? ['--httpOnly'] : []]); return { set: true }; }, text: () => `Cookie "${name}" set` };
  }),
  'cookie delete': async (c) => {
    const name = req(c, 'name'), domain = str(c, 'domain'), url = str(c, 'url');
    return onPage(c, async (t) => {
      // agent-browser 의 `cookies clear` 는 전부 지운다. 이름과 자리가 맞는 것만 CDP 로 지운다
      const host = domain ?? new URL(url ?? (await info(t)).url).hostname, tab = await attach(t.chrome.cdp, t.target);
      const found = (await t.chrome.cdp.send('Storage.getCookies')).cookies.filter((k: any) => k.name === name && (domain ? k.domain.replace(/^\./, '') === host.replace(/^\./, '') : `.${host}`.endsWith(`.${k.domain.replace(/^\./, '')}`)));
      for (const k of found) await tab.send('Network.deleteCookies', { name, domain: k.domain, path: k.path });
      return { result: { deleted: found.length > 0 }, text: () => found.length ? `Cookie "${name}" deleted` : `No cookie "${name}" found`, failed: !found.length };
    });
  },

  'intercept enable': look((c) => {
    const patterns = str(c, 'patterns')?.split(',').map((p) => p.trim()) ?? [];
    return { run: async (t) => { await call(t, ['network', 'route', patterns[0] ?? '**/*']); return { enabled: true, patterns: patterns.length ? patterns : ['*'] }; }, text: (r) => `Interception enabled for: ${r.patterns.join(', ')}` };
  }),
  'intercept disable': look(() => ({ run: async (t) => { await call(t, ['network', 'unroute']); return { disabled: true }; }, text: () => 'Interception disabled' })),
  'intercept list': look(() => ({
    run: async (t) => ({ requests: (await call(t, ['network', 'requests'])).requests.map((r: any) => ({ id: r.requestId, url: r.url, method: r.method, headers: r.headers ?? {}, resourceType: r.resourceType })) }),
    text: (v) => v.requests.length === 0 ? 'No paused requests' : v.requests.map((r: any) => `[${r.id}] ${r.method} ${r.url} (${r.resourceType})`).join('\n'),
  })),
  'capture start': look(() => ({ run: async (t) => { await call(t, ['network', 'har', 'start']); return { capturing: true }; }, text: () => 'Capture started (console + network)' })),
  'capture stop': look(() => ({ run: async (t) => { const har = join(privateDir(ade('downloads')), `${t.id}.har`);
    await call(t, ['network', 'har', 'stop', har]);
    // HAR 에는 쿠키와 인증 머리말이 실린다. 아무도 읽지 않으므로 남기지 않는다
    rmSync(har, { force: true });
    return { stopped: true }; }, text: () => 'Capture stopped' })),
  console: look((c) => {
    const limit = positive(c, 'limit');
    return { run: async (t) => entries((await call(t, ['console'])).messages.map((m: any) => ({ level: m.type, text: m.text })), limit), text: (v) => v.entries.length === 0 ? 'No console entries' : v.entries.map((e: any) => `[${e.level}] ${e.text}`).join('\n') };
  }),
  network: look((c) => {
    const limit = positive(c, 'limit');
    return {
      run: async (t) => entries((await call(t, ['network', 'requests'])).requests.map((r: any) => ({ url: redact(r.url), method: r.method, status: r.status, mimeType: r.mimeType, timestamp: r.timestamp })), limit),
      text: (v) => v.entries.length === 0 ? 'No network entries' : v.entries.map((e: any) => `${e.status ?? '-'} ${e.method} ${e.url}${e.mimeType ? ` (${e.mimeType})` : ''}`).join('\n'),
    };
  }),
  exec: async (c) => {
    const args = words(req(c, 'command'));
    guard(args);
    // 확인창을 다루는 명령은 확인창이 떠 있어도 지나가야 한다
    return onPage(c, async (t) => ({ result: await call(t, args, 60_000), text: json }));
  },

  'tab list': async (c) => ({ result: { tabs: await views() }, text: (r) => format.formatTabList(r, c.flags.has('show-profile')) }),
  'tab show': async (c) => { req(c, 'page'); const { tab, index } = await pick(c); const top = current(await mine()); return { result: { tab: await tabView(tab, index, tab.id === top?.id) }, text: format.formatTabShow }; },
  'tab current': async () => { const all = await views(); const tab = all.find((t) => t.active); if (!tab) throw new BrowserError('browser_no_tab', 'No browser tab open in this worktree'); return { result: { tab }, text: format.formatTabShow }; },
  'tab switch': async (c) => {
    if (!c.flags.has('index') && !c.flags.has('page')) throw bad('Missing required --index or --page');
    const { tab, index } = await pick(c);
    await save(tab, { at: Date.now() });
    if (c.flags.has('focus')) {
      const chrome = await reveal(tab.profile), now = pages().find((p) => p.id === tab.id)!;
      await chrome.cdp.send('Target.activateTarget', { targetId: now.target });
      // 받기는 은석님이 「창으로 열기」로 여신 창에서만. 세션이 --focus 로 띄운 창은 막은 채다
      if (process.env.ADE_BROWSER_BY_HAND && chrome.headed) {
        writeJson(handFile(tab.profile), now.target);
        await downloads(tab.profile, chrome.pid, (a) => a.hand === now.target);
      }
    }
    return { result: { switched: index, browserPageId: tab.id }, text: (r) => `Switched to tab ${r.switched} (${r.browserPageId})` };
  },
  'tab create': async (c) => {
    const split = str(c, 'split'), raw = str(c, 'url'), url = raw ? address(raw) : 'about:blank';
    if (split !== undefined && !['right', 'left', 'down', 'up'].includes(split)) throw bad('--split must be right, left, down, or up');
    const t = await open(str(c, 'profile') ?? profiles().default, { focus: c.flags.has('focus') });
    const release = hold(t, Math.max(100, Math.min(10_000, idleMs() / 3)));
    // 정품처럼, 열지 못한 주소의 탭도 만든 것으로 친다. 다음 snapshot 이 오류 화면을 보인다
    if (url !== 'about:blank') await goto(t, url).catch((e) => process.stderr.write(`note: ${e.message}\n`));
    release();
    return { result: { browserPageId: t.id }, text: (r) => `Created tab ${r.browserPageId}` };
  },
  'tab close': async (c) => {
    if (c.flags.has('index')) num(c, 'index');
    const all = await mine();
    if (!all.length && !c.flags.has('page')) return { result: { closed: false }, text: () => 'No tab closed: Orca found no browser tab to close.', failed: true };
    const { tab } = await pick(c);
    await close(tab);
    return { result: { closed: true }, text: () => 'Tab closed' };
  },

  'tab profile list': async () => {
    const all = profiles();
    return { result: { profiles: all.profiles.map((p) => ({ ...p, partition: join(root(), p.id), source: null })), defaultProfileId: all.default === 'default' ? null : all.default }, text: format.formatProfiles };
  },
  'tab profile create': async (c) => {
    const label = req(c, 'label'), scope = str(c, 'scope') ?? 'isolated';
    if (scope !== 'isolated' && scope !== 'imported') throw bad('--scope must be "isolated" or "imported"');
    const all = profiles(), profile = { id: randomUUID(), label, scope: scope as 'isolated' | 'imported' };
    saveProfiles({ ...all, profiles: [...all.profiles, profile] });
    return { result: { profile: { ...profile, partition: join(root(), profile.id), source: null } }, text: (r) => `Created profile ${r.profile.id} (${r.profile.label})` };
  },
  'tab profile delete': async (c) => {
    const id = known(profileOf(c)), all = profiles();
    if (id === 'default') throw bad('The default profile cannot be deleted');
    if (pages().some((p) => p.profile === id && p.owner !== owner())) throw new BrowserError('browser_profile_unavailable', '다른 터미널이 이 프로필의 탭을 열어 두어 지우지 않았습니다.');
    await stopProfile(id);
    for (const p of pages()) if (p.profile === id) dropPage(p.id);
    rmSync(join(root(), id), { recursive: true, force: true });
    saveProfiles({ default: all.default === id ? 'default' : all.default, profiles: all.profiles.filter((p) => p.id !== id) });
    return { result: { deleted: true, profileId: id }, text: (r) => `Deleted profile ${r.profileId}` };
  },
  'tab profile set-default': async (c) => {
    const id = known(profileOf(c));
    saveProfiles({ ...profiles(), default: id });
    return { result: { profileId: id, profileLabel: profileLabel(id) }, text: (r) => `Default browser profile set to ${r.profileLabel} (${r.profileId})` };
  },
  'tab profile show': async (c) => {
    const { tab } = await pick(c);
    return {
      result: { browserPageId: tab.id, worktreeId: tab.cwd, profileId: tab.profile, profileLabel: profileLabel(tab.profile) },
      text: (r) => `page: ${r.browserPageId}\nworktree: ${r.worktreeId}\nprofileId: ${r.profileId}\nprofile: ${r.profileLabel}`,
    };
  },
  'tab profile set': async (c) => switchProfile(c, profileOf(c)),
  'tab profile use-default': async (c) => switchProfile(c, profiles().default),
  'tab profile clone': async (c) => {
    const profile = profileOf(c);
    ensureProfile(profile);
    const { from, to } = await moveTo(c, profile, randomUUID());
    return { result: { browserPageId: to, sourceBrowserPageId: from, profileId: profile, profileLabel: profileLabel(profile) }, text: (r) => `Cloned ${r.sourceBrowserPageId} to ${r.browserPageId} (${r.profileLabel})` };
  },
};

async function switchProfile(c: Context, profile: string): Promise<Output> {
  ensureProfile(profile);
  const { to } = await moveTo(c, profile);
  return { result: { browserPageId: to, profileId: profile, profileLabel: profileLabel(profile) }, text: (r) => `Switched ${r.browserPageId} to ${r.profileLabel}` };
}

async function answer(c: Context, accept: boolean): Promise<Output> {
  const text = c.flags.get('text');
  return onPage(c, async (t) => {
    const d = await dialog(t);
    if (!d.hasDialog) throw new BrowserError('browser_no_dialog', 'No JavaScript dialog is open on this page');
    const value = typeof text === 'string' ? text : d.defaultPrompt;
    await call(t, accept ? operands(['dialog', 'accept'], ...d.type === 'prompt' ? [value ?? ''] : []) : ['dialog', 'dismiss']);
    return { result: { accepted: accept }, text: () => accept ? 'Dialog accepted' : 'Dialog dismissed' };
  });
}

/** 표와 손잡이가 어긋나면 시험이 잡는다 */
export const missing = () => commandNames().filter((n) => !handlers[n]);

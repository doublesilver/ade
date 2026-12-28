// 명령·인자의 표와 해석. 오르카 v1.4.320 src/cli/specs/browser-*.ts · src/cli/arguments/args.ts 에서 옮겼다.
// 모르는 인자를 거절하는 것까지 정품과 같다(`wait --time` 은 정품도 거절한다).
import { BrowserError } from './cdp.ts';

export type Spec = { usage: string; summary: string; flags: string[]; notes?: string[] };
const specs = new Map<string, Spec>();
/** usage 에 적힌 `--x` 가 곧 받는 인자다. 값이 없는 것은 BOOLEAN 에 있다 */
function add(path: string, usage: string, summary: string, notes?: string[]) {
  const flags = [...new Set([...usage.matchAll(/--([A-Za-z][\w-]*)/g)].map((m) => m[1]))];
  specs.set(path, { usage: `orca ${path}${usage ? ` ${usage}` : ''} [--json]`, summary, flags, notes });
}
const BOOLEAN = new Set(['json', 'help', 'interactive', 'compact', 'urls', 'delta', 'full', 'annotate', 'if-changed', 'focus', 'headless', 'show-profile', 'secure', 'httpOnly', 'mobile', 'reset', 'value-stdin', 'include-changed']);
/** 페이지 하나에 하는 것이 아닌 명령은 --page 가 없다 */
const NO_PAGE = new Set(['tab list', 'tab current', 'tab create', 'tab profile list', 'tab profile create', 'tab profile delete', 'tab profile set-default']);
const EXPECT = new Set(['back', 'check', 'clear', 'click', 'dblclick', 'dialog accept', 'dialog dismiss', 'download', 'drag', 'eval', 'fill', 'find', 'focus', 'forward', 'goto', 'hover', 'inserttext', 'keypress', 'mouse click', 'mouse down', 'mouse move', 'mouse up', 'mouse wheel', 'reload', 'scroll', 'scrollintoview', 'select', 'select-all', 'storage local clear', 'storage local set', 'storage session clear', 'storage session set', 'type', 'uncheck', 'upload']);

const EL = '(--element <ref|selector> | --selector <css|xpath>)', WT = '[--worktree <selector>]';
add('snapshot', `[--interactive] [--compact] [--depth <n>] [--selector <css>] [--urls] [--delta | --full] ${WT}`, 'Capture an accessibility snapshot of the active browser tab');
add('screenshot', `[--format <png|jpeg>] [--if-changed] [--annotate] ${WT}`, 'Save a viewport screenshot of the active browser tab and print its path');
add('full-screenshot', `[--format <png|jpeg>] ${WT}`, 'Save a full-page screenshot (beyond viewport) and print its path');
add('pdf', WT, 'Save the active browser tab as a PDF and print its path');
for (const [n, s] of [['click', 'Click'], ['dblclick', 'Double-click'], ['hover', 'Hover over'], ['focus', 'Focus'], ['clear', 'Clear'], ['select-all', 'Select all text in'], ['check', 'Check'], ['uncheck', 'Uncheck'], ['scrollintoview', 'Scroll into view']]) add(n, `${EL} ${WT}`, `${s} a browser element by ref or CSS/XPath selector`);
add('fill', `${EL} (--value <text> | --value-stdin) ${WT}`, 'Clear and fill a browser input by ref or CSS/XPath selector', ['--value-stdin drops one trailing newline and rejects empty input.']);
add('type', `--input <text> ${WT}`, 'Type text at the current browser focus');
add('inserttext', `--text <text> ${WT}`, 'Insert text without key events');
add('select', `${EL} --value <value> ${WT}`, 'Select a dropdown option by ref or CSS/XPath selector');
add('keypress', `--key <name> ${WT}`, 'Press a key (Enter, Tab, Escape, ArrowDown, etc.)');
add('scroll', `--direction <up|down> [--amount <pixels>] ${WT}`, 'Scroll the browser viewport');
add('drag', `--from <ref|selector> --to <ref|selector> ${WT}`, 'Drag from one element to another');
add('upload', `${EL} --files <path,...> ${WT}`, 'Upload files to a file input');
add('download', `--selector <ref> --path <path> ${WT}`, 'Download a file by clicking a selector');
add('highlight', `--selector <ref> ${WT}`, 'Highlight an element by selector');
add('goto', `--url <url> ${WT}`, 'Navigate the active browser tab to a URL');
add('back', WT, 'Navigate back in browser history');
add('forward', WT, 'Navigate forward in browser history');
add('reload', WT, 'Reload the active browser tab');
add('eval', `--expression <js> ${WT}`, 'Evaluate JavaScript in the browser page context');
add('wait', `[--selector <sel>] [--timeout <ms>] [--text <text>] [--url <pattern>] [--load <state>] [--fn <js>] [--state <hidden|visible>] ${WT}`, 'Wait for element, text, URL, load state, JS condition, or timeout', ['With a condition, --timeout is how long to wait for it (default 25000 ms). Without one, --timeout is a plain pause.']);
// 정품은 --time 을 거절하지만 세션들이 한 달에 56번 그렇게 썼다. --timeout 만 준 것(그냥 쉬기)과 같게 받는다
specs.get('wait')!.flags.push('time');
add('get', `--what <property> [--element <ref|selector> | --selector <css|xpath>] ${WT}`, 'Get element property (text, html, value, url, title, count, box)');
add('is', `--what <state> ${EL} ${WT}`, 'Check element state (visible, enabled, checked)');
add('find', `--locator <type> --value <text> --action <action> [--text <text>] ${WT}`, 'Find element by semantic locator and perform action');
add('mouse click', `--x <n> --y <n> [--button <left|right|middle>] ${WT}`, 'Click at viewport CSS pixel coordinates');
add('mouse move', `--x <n> --y <n> ${WT}`, 'Move mouse to viewport CSS pixel x,y coordinates');
add('mouse down', `[--x <n> --y <n>] [--button <left|right|middle>] ${WT}`, 'Press mouse button');
add('mouse up', `[--x <n> --y <n>] [--button <left|right|middle>] ${WT}`, 'Release mouse button');
add('mouse wheel', `--dy <n> [--dx <n>] ${WT}`, 'Scroll wheel');
add('viewport', `(--width <w> --height <h> [--scale <n>] [--mobile] | --reset) ${WT}`, 'Set browser viewport size');
add('geolocation', `--latitude <lat> --longitude <lon> [--accuracy <n>] ${WT}`, 'Override browser geolocation');
add('set device', `--name <device> ${WT}`, 'Emulate a device');
add('set offline', `[--state <on|off>] ${WT}`, 'Toggle offline mode');
add('set headers', `--headers <json> ${WT}`, 'Set extra HTTP headers');
add('set credentials', `--user <user> --pass <pass> ${WT}`, 'Set HTTP auth credentials');
add('set media', `[--color-scheme <dark|light>] [--reduced-motion <reduce|no-preference>] ${WT}`, 'Set color scheme and reduced motion preferences');
add('clipboard read', WT, 'Read clipboard contents');
add('clipboard write', `--text <text> ${WT}`, 'Write text to clipboard');
add('dialog accept', `[--text <text>] ${WT}`, 'Accept a browser dialog');
add('dialog dismiss', WT, 'Dismiss a browser dialog');
for (const s of ['local', 'session']) {
  add(`storage ${s} get`, `--key <key> ${WT}`, `Get a ${s}Storage value by key`);
  add(`storage ${s} set`, `--key <key> --value <value> ${WT}`, `Set a ${s}Storage value`);
  add(`storage ${s} clear`, WT, `Clear all ${s}Storage`);
}
add('cookie get', `[--url <url>] ${WT}`, 'Get cookies for the active tab');
add('cookie set', `--name <n> --value <v> [--domain <d>] [--path <p>] [--secure] [--httpOnly] [--sameSite <s>] [--expires <epoch>] ${WT}`, 'Set a cookie');
add('cookie delete', `--name <n> [--domain <d>] [--url <u>] ${WT}`, 'Delete a cookie by name');
add('intercept enable', `[--patterns <glob,...>] ${WT}`, 'Enable request interception');
add('intercept disable', WT, 'Disable request interception');
add('intercept list', WT, 'List intercepted requests');
add('capture start', WT, 'Start capturing console and network events');
add('capture stop', WT, 'Stop capturing console and network events');
add('console', `[--limit <n>] ${WT}`, 'Show captured console log entries');
add('network', `[--limit <n>] ${WT}`, 'Show captured network requests');
add('exec', `--command "<agent-browser command>" ${WT}`, 'Run any agent-browser command against the active browser tab');
add('tab list', '[--worktree <selector|all>] [--show-profile]', 'List open browser tabs');
add('tab show', `--page <id> ${WT}`, 'Show one browser tab by page id');
add('tab current', '[--worktree <selector|all>]', 'Show the current browser tab');
add('tab switch', `(--index <n> | --page <id>) ${WT} [--focus]`, 'Switch the active browser tab');
add('tab create', '[--url <url>] [--worktree <selector>] [--profile <id>] [--split <right|left|down|up>] [--headless] [--focus]', 'Create a new browser tab', ['Tabs open in a headless browser; --focus opens a window. --split is accepted and ignored.']);
add('tab close', `[--index <n>] ${WT}`, 'Close a browser tab');
add('tab profile list', '', 'List browser session profiles available to browser tabs');
add('tab profile create', '--label <name> [--scope <isolated|imported>]', 'Create a browser session profile for browser tabs');
add('tab profile delete', '--profile <id>', 'Delete a browser session profile used by browser tabs');
add('tab profile set-default', '--profile <id>', 'Set the default browser profile for new tabs');
add('tab profile set', `--profile <id> ${WT}`, 'Switch a browser tab to a different browser profile');
add('tab profile show', WT, 'Show the browser profile bound to a tab');
add('tab profile use-default', WT, 'Switch a browser tab back to the default browser profile');
add('tab profile clone', `--profile <id> ${WT}`, 'Clone a browser tab into a different browser profile');

export const commandNames = () => [...specs.keys()];
/** 오르카 앱 안에서만 뜻이 있는 것. 은석님 크롬에서 쿠키를 가져오는 명령도 여기다(그 프로필은 읽지 않는다) */
const APP_ONLY = /^(extension|tab annotations|cookie (sources|import|refresh))\b/;

const flagsOf = (path: string) => {
  const s = specs.get(path)!;
  return [...new Set([...s.flags, 'environment', 'help', 'json', 'pairing-code', ...NO_PAGE.has(path) ? [] : ['page'], ...EXPECT.has(path) ? ['expect-url'] : []])].sort();
};

export type Parsed = { path: string; flags: Map<string, string | true>; help: boolean };

export function parse(argv: string[]): Parsed {
  const words: string[] = [], flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (!t.startsWith('--')) { words.push(t); continue; }
    const eq = t.indexOf('='), name = t.slice(2, eq < 0 ? undefined : eq);
    if (eq >= 0) {
      const v = t.slice(eq + 1);
      if (name === 'json' || name === 'help') { if (v === 'false' || v === '0') flags.delete(name); else flags.set(name, true); }
      else flags.set(name, v);
    } else if (BOOLEAN.has(name) || i + 1 >= argv.length || argv[i + 1].startsWith('--')) flags.set(name, true);
    else flags.set(name, argv[++i]);
  }
  return { path: words.join(' '), flags, help: flags.has('help') || words[0] === 'help' };
}

export function validate({ path, flags }: Parsed) {
  if (APP_ONLY.test(path)) throw new BrowserError('not_supported', `'${path}' 은 새 앱에는 없습니다.`);
  if (!specs.has(path)) {
    const group = commandNames().some((c) => c.startsWith(`${path} `));
    throw Object.assign(new BrowserError('invalid_argument', group ? `Missing subcommand for: orca ${path}` : `Unknown command: ${path}`), { data: { suggestions: [], nextSteps: group ? [`Run \`orca ${path} --help\` to list its commands.`] : [] } });
  }
  const valid = flagsOf(path);
  for (const [name, value] of flags) {
    if (!valid.includes(name)) throw Object.assign(new BrowserError('invalid_argument', `Unknown flag --${name} for command: ${path}`), { data: { validFlags: valid, suggestions: valid.filter((f) => f[0] === name[0]), nextSteps: [`Valid flags: ${valid.map((f) => `--${f}`).join(', ')}`] } });
    if (value !== true && BOOLEAN.has(name)) throw new BrowserError('invalid_argument', `--${name} does not take a value.`);
  }
  const remote = flags.get('environment');
  if (flags.has('pairing-code') || (remote !== undefined && remote !== 'local')) throw new BrowserError('not_supported', '원격 오르카는 새 앱에는 없습니다.');
}

export function help(argv: Parsed): string {
  const path = argv.path.replace(/^help ?/, ''), s = specs.get(path);
  if (s) {
    return [`orca ${path}`, '', `Usage: ${s.usage}`, '', s.summary, '', 'Options:', ...flagsOf(path).filter((f) => f !== 'environment' && f !== 'pairing-code').map((f) => `  --${f}`),
      ...s.notes ? ['', 'Notes:', ...s.notes.map((n) => `  ${n}`)] : []].join('\n');
  }
  const under = commandNames().filter((c) => !path || c.startsWith(`${path} `));
  if (!under.length) return `Unknown command: ${path}`;
  return [`orca ${path}`.trim(), '', `Usage: orca ${path} <command> [options]`.replace('  ', ' '), '', 'Commands:', ...under.map((c) => `  ${c.slice(path ? path.length + 1 : 0).padEnd(18)} ${specs.get(c)!.summary}`), '', `Run \`orca ${path} <command> --help\` for command-specific usage.`.replace('  ', ' ')].join('\n');
}

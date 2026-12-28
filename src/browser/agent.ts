// agent-browser(Apache-2.0) 를 부른다. 탭 하나에 데몬 하나를 두어, ref 와 console·network 기록이 탭마다 따로 남는다.
// 크롬은 우리가 띄운 것에 `--cdp` 로만 붙인다. `--cdp` 를 빼면 데몬이 제 크롬을 따로 띄우므로 늘 함께 넘긴다.
// 아이디 규칙과 답 해석은 오르카 v1.4.320 src/main/browser/agent-browser 를 따랐다.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { BrowserError } from './cdp.ts';
import { ade, alive, idleMs, privateDir, root, savePage, shortHash, type Page } from './state.ts';

const binary = () => join(dirname(createRequire(import.meta.url).resolve(`@agent-browser/cli-${process.platform}-${process.arch}/package.json`)), 'bin', 'agent-browser');

/** 유닉스 소켓 경로는 100자 남짓까지다. 상태 폴더가 깊으면 /tmp 아래로 비킨다 */
function socketDir(): string {
  const near = ade('ab');
  return privateDir(near.length < 75 ? near : `/tmp/ade-ab-${process.getuid!()}-${shortHash(root())}`);
}
export const sessionOf = (p: Page) => `a${shortHash(`${p.owner}\n${p.profile}\n${p.id}`)}`;

function environment(): NodeJS.ProcessEnv {
  const home = privateDir(ade('home')), config = ade('agent-browser.json');
  if (!existsSync(config)) writeFileSync(config, '{}', { mode: 0o600 });
  // 은석님 셸의 AGENT_BROWSER_* 나 ~/.agent-browser 설정이 섞이면 다른 크롬·프로필로 갈 수 있다
  return { PATH: process.env.PATH, HOME: home, TMPDIR: process.env.TMPDIR, LANG: process.env.LANG,
    AGENT_BROWSER_SOCKET_DIR: socketDir(), AGENT_BROWSER_CONFIG: config, // 탭은 상주가 닫는다. 데몬이 먼저 꺼지면 ref 와 기록이 날아가므로 넉넉히 둔다
    AGENT_BROWSER_IDLE_TIMEOUT_MS: String(idleMs() * 2) };
}

/** 정품처럼, 다시 snapshot 해야 하는 오류는 따로 이름을 붙인다 */
function failure(message: string): BrowserError {
  if (/dialog is blocking the page/i.test(message)) return new BrowserError('browser_dialog_open', message);
  if (/no dialog is showing/i.test(message)) return new BrowserError('browser_no_dialog', 'No JavaScript dialog is open on this page');
  if (/unknown ref|stale ref|ref not found|element not found: @e|could not locate element with role=|no longer loaded/i.test(message)) return new BrowserError('browser_stale_ref', message);
  if (/wait timed out/i.test(message)) return new BrowserError('browser_timeout', message);
  if (/tab_gone|session destroyed|connection refused/i.test(message)) return new BrowserError('browser_tab_closed', 'Browser tab is no longer available');
  return new BrowserError('browser_error', message);
}

export type Reply = { data: any; warning?: string };

function exec(args: string[], ms: number): Promise<Reply> {
  const env = environment();
  return new Promise((ok, no) => {
    execFile(binary(), args, { env, cwd: env.AGENT_BROWSER_SOCKET_DIR, timeout: ms, maxBuffer: 64 << 20, killSignal: 'SIGKILL' }, (error, stdout) => {
      let reply: { success?: boolean; data?: any; error?: string; warning?: string };
      try { reply = JSON.parse(stdout.trim().split('\n').at(-1)!); } catch {
        return no(new BrowserError(error?.killed ? 'browser_timeout' : 'browser_error', error?.killed ? `Browser command timed out after ${ms}ms` : `Unexpected output from agent-browser: ${stdout.slice(0, 1000) || error?.message}`));
      }
      if (!reply.success) return no(failure(reply.error ?? 'Unknown browser error'));
      const data = reply.data && typeof reply.data === 'object' && !Array.isArray(reply.data) ? (({ lifecycle, ...rest }) => rest)(reply.data) : reply.data;
      ok({ data, warning: reply.warning });
    });
  });
}

const daemonAlive = (session: string) => {
  try { return alive(Number(readFileSync(join(socketDir(), `${session}.pid`), 'utf8'))); } catch { return false; }
};

export async function ab(page: Page, args: string[], ms = 30_000): Promise<Reply> {
  const session = sessionOf(page), base = ['--session', session, '--json', '--cdp', page.ab!, '--pin-tab', '--no-auto-dialog'];
  return exec([...base, ...args], ms);
}

/** 데몬을 제 탭에 묶는다. 데몬이 살아 있고 같은 크롬이면 아무것도 하지 않는다 */
export async function bind(page: Page, port: string) {
  const session = sessionOf(page);
  if (page.ab === port && daemonAlive(session)) return;
  page.ab = port;
  page.delta = false;
  await ab(page, ['tab', page.target]);
  // 데몬은 열쇠 없는 화면 방송을 127.0.0.1 에 열어 둔다. 같은 맥의 아무 프로그램이 보고 조작할 수 있어 끈다
  await exec(['--session', session, '--json', 'stream', 'disable'], 10_000).catch(() => {});
  // 뒤에 있는 탭은 크롬이 그리지 않아 화면 찍기와 마우스가 멎는다
  await ab(page, ['tab', 'keep', 'live']);
  savePage(page);
}

export async function unbind(page: Page) {
  const session = sessionOf(page);
  if (daemonAlive(session)) await exec(['--session', session, '--json', 'close'], 10_000).catch(() => {});
}

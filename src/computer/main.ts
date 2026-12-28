// `orca computer …`. bin/orca 가 `node src/computer/main.ts computer <인자>` 로 부른다. 서버(ADE 앱) 없이 혼자 돈다.
// 인자 읽기·명령 처리·출력 모양은 vendor/orca 그대로다. 여기는 그것을 잇고 도움말과 오류를 찍는다.
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { normalizeCommandPositionals, parseArgs, resolveHelpPath, validateCommandAndFlags } from '../../vendor/orca/src/cli/arguments/args.ts';
import { COMPUTER_HANDLERS } from '../../vendor/orca/src/cli/computer/computer.ts';
import { RuntimeClientError } from '../../vendor/orca/src/cli/runtime/connection/types.ts';
import { COMPUTER_COMMAND_SPECS } from '../../vendor/orca/src/cli/specs/computer.ts';
import { computerUseErrorRecoveryData } from '../../vendor/orca/src/shared/computer/computer-use-error-recovery.ts';
import { buildKey, executableOf, findApp, runDir, teamOf } from './helper.ts';
import { createProvider, RuntimeFailure } from './provider.ts';

const FLAG_HELP: Record<string, string> = {
  help: 'Show this help message', json: 'Emit machine-readable JSON', worktree: 'Snapshot namespace: path:<folder> (default: the git root of the current folder)',
  session: 'Snapshot namespace for a related computer-use workflow', app: 'App name, bundle ID, or pid:N', id: 'accessibility or screenshots',
  'window-id': 'Target a window id from list-windows', 'window-index': 'Target a window index from list-windows',
  'restore-window': "Bring the target window forward and use foreground input; takes over the user's screen, so ask the user first",
  'no-screenshot': 'Skip screenshot capture after the operation', 'screenshot-format': 'Screenshot image format (default png)',
  'screenshot-scale': 'At most n screenshot pixels per window point; 1 drops Retina detail', 'screenshot-max-edge': 'Shrink the screenshot so its longer side fits',
  'full-tree': 'Return the whole accessibility tree instead of changes since the last snapshot', 'element-index': 'Element index from get-app-state',
  'mouse-button': 'Mouse button: left, right, or middle', modifiers: 'Modifier keys held only for this click', activate: 'Start the app in front; only when the user asked for it',
};

function help(path: string[]): string {
  const spec = COMPUTER_COMMAND_SPECS.find((s) => s.path.join(' ') === path.join(' '));
  if (!spec) {
    const rows = COMPUTER_COMMAND_SPECS.map((s) => `  ${s.path[1]!.padEnd(18)} ${s.summary}`);
    return ['orca computer', '', 'Usage: orca computer <command> [options]', '', 'Commands:', ...rows, '', 'Run `orca computer <command> --help` for command-specific usage.'].join('\n');
  }
  const flags = [...new Set(['help', 'json', ...spec.allowedFlags])].filter((f) => f !== 'pairing-code' && f !== 'environment');
  return [
    `orca ${spec.path.join(' ')}`, '', `Usage: ${spec.usage}`, '', spec.summary, '', 'Options:',
    ...flags.map((f) => `  --${f.padEnd(20)} ${FLAG_HELP[f] ?? ''}`.trimEnd()),
    ...(spec.notes ? ['', 'Notes:', ...spec.notes.map((n) => `  ${n}`)] : []),
  ].join('\n');
}

function report(error: unknown, json: boolean): void {
  const e = error as { code?: unknown; message?: string; data?: unknown; id?: string; runtimeId?: string | null };
  const remote = error instanceof RuntimeFailure;
  const code = typeof e.code === 'string' && (remote || error instanceof RuntimeClientError) ? e.code : 'runtime_error';
  const message = e.message ?? String(error);
  const data = e.data ?? (code === 'invalid_argument' ? computerUseErrorRecoveryData(code) : undefined);
  if (json) {
    console.log(JSON.stringify({ id: remote ? e.id : 'local', ok: false, error: { code, message, ...(data === undefined ? {} : { data }) }, _meta: { runtimeId: remote ? e.runtimeId : null } }, null, 2));
  } else {
    const steps = (data as { nextSteps?: string[] } | undefined)?.nextSteps ?? [];
    console.error([message, ...steps.map((s) => `Next step: ${s}`)].join('\n'));
  }
  process.exitCode = 1;
}

/** 팀 서명한 도우미는 같은 팀이 서명한 node 만 받는다. 그때는 ADE Host 안의 node 로 다시 돈다 */
function viaHost(argv: string[]): boolean {
  if (process.env.ADE_COMPUTER_HOSTED) return false;
  let app: string;
  try { app = findApp(); } catch { return false; }
  const team = teamOf(executableOf(app));
  if (!team) return false;
  const host = [dirname(app), join(homedir(), 'Applications')].map((d) => join(d, 'ADE Host.app', 'Contents', 'MacOS', 'ADE Host')).find((p) => existsSync(p) && teamOf(p) === team);
  if (!host) throw new RuntimeClientError('accessibility_error', '서명한 ADE Computer Use 는 같은 서명의 ADE Host.app 이 있어야 씁니다. `node scripts/app.mjs build --sign …` 로 함께 만들어 주십시오.');
  const r = spawnSync(host, [import.meta.filename, ...argv], { stdio: 'inherit', env: { ...process.env, ADE_COMPUTER_HOSTED: '1' } });
  process.exitCode = r.status ?? 1;
  return true;
}

/** 정품 오르카가 아직 깔려 있고 우리 도우미는 없거나 허락을 받기 전이면 정품에 맡긴다(75, bin/orca).
 *  해 보고 넘기면 표준입력(--text-stdin)을 이미 읽어 버린 뒤라, 하기 전에 정한다. 한 번 허락된 판은 다시 묻지 않는다 */
function notYet(): boolean {
  if (!process.env.ADE_REAL_THERE) return false;
  try {
    const exe = executableOf(findApp()), mark = join(runDir(), `granted-${buildKey(exe)}`);
    if (existsSync(mark)) return false;
    const r = spawnSync(exe, ['--permission-status'], { encoding: 'utf8', timeout: 10_000 });
    if (JSON.parse(r.stdout).accessibility !== 'granted') return true;
    writeFileSync(mark, '', { mode: 0o600 });
    return false;
  } catch { return true; }
}

async function main(argv: string[]): Promise<void> {
  const specs = COMPUTER_COMMAND_SPECS;
  const parsed = normalizeCommandPositionals(specs, parseArgs(argv, specs.map((s) => s.path), specs));
  const json = parsed.flags.has('json');
  const provider = createProvider();
  try {
    const helpPath = resolveHelpPath(parsed);
    if (helpPath || parsed.commandPath.join(' ') === 'computer') return console.log(help(helpPath ?? parsed.commandPath));
    validateCommandAndFlags(specs, parsed);
    if (parsed.flags.has('pairing-code') || parsed.flags.has('environment')) {
      throw new RuntimeClientError('invalid_argument', 'ADE 는 이 맥만 다룹니다. --pairing-code·--environment 는 쓸 수 없습니다.');
    }
    if (process.platform !== 'darwin') throw new RuntimeClientError('unsupported_capability', 'ADE 의 화면 조작은 맥에서만 됩니다.');
    if (parsed.commandPath[1] !== 'permissions' && notYet()) { process.exitCode = 75; return; }
    if (viaHost(argv)) return;
    await COMPUTER_HANDLERS[parsed.commandPath.join(' ')]!({ flags: parsed.flags, client: provider, cwd: process.cwd(), json });
  } catch (error) {
    report(error, json);
  } finally {
    provider.close();
  }
}

await main(process.argv.slice(2));

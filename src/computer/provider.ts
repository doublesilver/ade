// vendor/orca 의 computer 처리기가 부르는 「런타임」 자리. 오르카의 서버·사이드카가 하던 일
// (입력 검사, 지원 여부, 검증 표시, 트리 비교, 권한 안내)을 여기서 하고 도우미에게 묻는다.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RuntimeClient } from '../../vendor/orca/src/cli/runtime/client.ts';
import { RuntimeClientError } from '../../vendor/orca/src/cli/runtime/connection/types.ts';
import { normalizeComputerActionResult, rejectContradictedComputerAction } from '../../vendor/orca/src/main/computer/action-contracts/computer-action-verification-normalization.ts';
import { validateComputerProviderActionParams } from '../../vendor/orca/src/main/computer/action-contracts/computer-provider-action-validation.ts';
import { ComputerTreeBaselines } from '../../vendor/orca/src/main/computer/computer-snapshot-tree-diff.ts';
import { assertMacOSProviderCapability, macOSActionCapabilityKey, REQUIRED_MACOS_PROVIDER_PROTOCOL_VERSION, type NativeActionMethod } from '../../vendor/orca/src/main/computer/macos-native/macos-native-provider-contract.ts';
import { computerUseErrorRecoveryData } from '../../vendor/orca/src/shared/computer/computer-use-error-recovery.ts';
import { computerTypeTextTargetUnsupportedMessage } from '../../vendor/orca/src/shared/computer/computer-use-type-text-target.ts';
import type { ComputerActionResult, ComputerProviderCapabilities, ComputerSnapshotResult } from '../../vendor/orca/src/shared/computer/computer-use-runtime-types.ts';
import { APP_NAME, EXECUTABLE, executableOf, findApp, openHelper, type Helper } from './helper.ts';

const ACTIONS = new Set(['click', 'performSecondaryAction', 'scroll', 'drag', 'typeText', 'pressKey', 'hotkey', 'pasteText', 'setValue']);
const SETTINGS = '시스템 설정 > 개인정보 보호 및 보안';
const ACCESSIBILITY = `손쉬운 사용 권한이 없습니다. ${SETTINGS} > 손쉬운 사용에서 「${APP_NAME}」를 켜 주십시오. \`orca computer permissions\` 를 실행하면 안내 창이 열립니다.`;
const SCREEN = `화면 기록 권한이 없습니다. ${SETTINGS} > 화면 및 시스템 오디오 녹음에서 「${APP_NAME}」를 켜 주십시오. 화면 그림이 필요 없으면 --no-screenshot 을 붙이십시오.`;

/** 부른 쪽이 정품과 같은 봉투로 찍는 오류(id·_meta 가 있는 것) */
export class RuntimeFailure extends Error {
  readonly code: string;
  readonly data: unknown;
  readonly id = randomUUID();
  readonly runtimeId: string | null;

  constructor(code: string, message: string, data: unknown, runtimeId: string | null) {
    super(message);
    this.code = code;
    this.data = data;
    this.runtimeId = runtimeId;
  }
}

function explain(code: string, message: string): { message: string; data: unknown } {
  if (code === 'permission_denied') {
    const korean = message.includes('Accessibility permission is required') ? ACCESSIBILITY
      : message.includes('refuses accessibility reads') ? `macOS 가 손쉬운 사용 읽기를 거절합니다. ${SETTINGS} > 손쉬운 사용에서 「${APP_NAME}」를 껐다가 다시 켜 주십시오.`
      : message.includes('not authorized') || message.includes('agent token') ? '도우미가 이 명령을 받지 않습니다. 잠시 뒤 다시 하고, 계속되면 ADE Computer Use 를 다시 만들어 주십시오.'
      : message;
    return { message: korean, data: { nextSteps: ['`orca computer permissions --json` 로 무엇이 빠졌는지 확인하고, 사용자에게 시스템 설정에서 허락해 달라고 하십시오. 허락 전에는 다시 시도하지 마십시오.'] } };
  }
  return { message, data: computerUseErrorRecoveryData(code, message) };
}

export function createProvider(): RuntimeClient & { close(): void } {
  let opened: Promise<{ helper: Helper; hello: ComputerProviderCapabilities }> | null = null;
  let runtimeId: string | null = null;

  const open = () => (opened ??= (async () => {
    const { helper, hello } = await openHelper(findApp());
    runtimeId = helper.dir.slice(helper.dir.lastIndexOf('/') + 1);
    const capabilities = hello as ComputerProviderCapabilities;
    if (capabilities.protocolVersion !== REQUIRED_MACOS_PROVIDER_PROTOCOL_VERSION) {
      helper.close();
      throw new RuntimeClientError('provider_incompatible', `native macOS provider protocol ${capabilities.protocolVersion} is incompatible with required protocol ${REQUIRED_MACOS_PROVIDER_PROTOCOL_VERSION}`);
    }
    return { helper, hello: capabilities };
  })());

  async function need(group: keyof ComputerProviderCapabilities['supports'], name: string): Promise<Helper> {
    const { helper, hello } = await open();
    if (!assertMacOSProviderCapability(hello, group, name)) {
      throw new RuntimeClientError('unsupported_capability', `native macOS provider does not support ${String(group)}.${name}`);
    }
    return helper;
  }

  async function dispatch(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    if (method === 'permissions') return permissions(params);
    if (method === 'capabilities') {
      const { hello } = await open();
      return { ...hello, supports: { ...hello.supports, observation: { ...hello.supports.observation, treeDiff: true } } };
    }
    if (method === 'listApps') return (await open()).helper.request('listApps', {}, timeoutMs);
    if (method === 'launchApp') return (await need('apps', 'launch')).request(method, params, timeoutMs);
    if (method === 'listWindows') return (await need('windows', 'list')).request(method, params, timeoutMs);
    if (method === 'getAppState') {
      const { helper } = await open();
      return withBaseline(helper.dir, params, await helper.request(method, params, timeoutMs) as ComputerSnapshotResult);
    }
    if (ACTIONS.has(method)) {
      const action = method as NativeActionMethod;
      // 막아야 할 입력(Cmd+Q 따위)은 도우미를 띄우기도 전에 거절한다
      await validateComputerProviderActionParams(action, params);
      const helper = await need('actions', macOSActionCapabilityKey(action));
      if (action === 'typeText' && params.elementIndex !== undefined) {
        const unsupported = computerTypeTextTargetUnsupportedMessage((await open()).hello);
        if (unsupported) throw new RuntimeClientError('unsupported_capability', unsupported);
      }
      const result = rejectContradictedComputerAction(normalizeComputerActionResult(await helper.request(action, params, timeoutMs) as ComputerActionResult));
      return withBaseline(helper.dir, params, result);
    }
    throw new RuntimeClientError('invalid_argument', `unknown computer method '${method}'`);
  }

  return {
    async call<T>(method: string, params: Record<string, unknown>, options?: { timeoutMs?: number }) {
      const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined));
      try {
        const result = await dispatch(method.replace(/^computer\./, ''), clean, options?.timeoutMs);
        translateScreenshot(result);
        return { id: randomUUID(), ok: true as const, result: result as T, _meta: { runtimeId } };
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        const known = error instanceof RuntimeClientError || (error instanceof Error && typeof code === 'string');
        const name = known ? String(code) : 'runtime_error';
        const { message, data } = explain(name, (error as Error).message);
        throw new RuntimeFailure(name, message, data, runtimeId);
      }
    },
    close() {
      void opened?.then(({ helper }) => helper.close(), () => {});
    },
  };
}

function translateScreenshot(result: unknown): void {
  const status = (result as { screenshotStatus?: { state: string; message?: string } } | null)?.screenshotStatus;
  if (status?.state === 'failed' && status.message?.includes('Screen Recording permission')) status.message = SCREEN;
}

// 오르카는 서버가 살아 있어 직전 트리를 메모리에 뒀다. 여기서는 명령마다 새 프로세스라 도우미 폴더에 둔다.
// 화면 글자가 담기므로 본인만 읽고, 2분이 지나면 지운다. 도우미가 꺼지면 함께 치워진다
const BASELINE_MS = 2 * 60 * 1000;

function withBaseline<T extends ComputerSnapshotResult>(dir: string, params: Record<string, unknown>, result: T): T {
  const namespace = typeof params.session === 'string' && params.session ? `session:${params.session}`
    : typeof params.worktree === 'string' && params.worktree ? `worktree:${params.worktree}` : 'default';
  const trees = join(dir, 'trees');
  const file = join(trees, createHash('sha256').update(`${namespace}\n${result.snapshot.app.pid}`).digest('hex').slice(0, 24));
  const baselines = new ComputerTreeBaselines();
  try {
    if (Date.now() - statSync(file).mtimeMs < BASELINE_MS) baselines.apply(params, JSON.parse(readFileSync(file, 'utf8')));
  } catch { /* 처음이거나 지워졌다 */ }
  const { id, treeText, app, window } = result.snapshot;
  try {
    writeFileSync(`${file}.${process.pid}`, JSON.stringify({ snapshot: { id, treeText, app: { pid: app.pid }, window: { id: window.id, index: window.index } } }), { mode: 0o600 });
    renameSync(`${file}.${process.pid}`, file);
    for (const name of readdirSync(trees)) {
      if (Date.now() - statSync(join(trees, name)).mtimeMs > BASELINE_MS) rmSync(join(trees, name), { force: true });
    }
  } catch { /* 비교를 못 해도 결과는 온전하다 */ }
  return baselines.apply(params, result);
}

type Status = { accessibility?: string; screenshots?: string; sessionLocked?: boolean };

/** 권한 상태만 읽는다(묻는 창을 띄우지 않는다). 빠진 것이 있을 때만 도우미의 안내 창을 연다 */
function permissions(params: Record<string, unknown>): unknown {
  const app = findApp();
  const probe = spawnSync(executableOf(app), ['--permission-status'], { encoding: 'utf8', timeout: 10_000 });
  if (probe.status !== 0) {
    throw new RuntimeClientError('accessibility_error', `권한을 확인하지 못했습니다: ${probe.stderr?.trim() || probe.error?.message || `exit ${probe.status}`}`);
  }
  const raw = JSON.parse(probe.stdout) as Status;
  if (raw.sessionLocked) {
    throw new RuntimeClientError('screen_locked', '맥 화면이 잠겨 있거나 꺼져 있어 권한을 확인할 수 없습니다. 잠금을 풀고 다시 해 주십시오.');
  }
  const list = (['accessibility', 'screenshots'] as const).map((id) => ({ id, status: raw[id] ?? 'not-granted' }));
  const missing = list.find((p) => p.status !== 'granted');
  const id = params.id as string | undefined;
  const nextStep = missing
    ? `${SETTINGS} > ${missing.id === 'accessibility' ? '손쉬운 사용' : '화면 및 시스템 오디오 녹음'}에서 「${APP_NAME}」를 켠 뒤 다시 실행하십시오.`
    : null;
  const done = id ? params.skipGranted === true && list.some((p) => p.id === id && p.status === 'granted') : !missing;
  if (!done) {
    // 지난 안내 창이 남아 있으면 뒤에 숨으므로 닫고 새로 연다
    spawnSync('/usr/bin/pkill', ['-f', `${app}/Contents/MacOS/${EXECUTABLE}[[:space:]]+--permission`]);
    spawn(process.env.ADE_COMPUTER_OPEN ?? '/usr/bin/open', ['-n', app, '--args', ...(id ? ['--permission', id] : ['--permissions']), '--locale', 'ko'], { detached: true, stdio: 'ignore' }).unref();
  }
  return {
    platform: process.platform,
    helperAppPath: app,
    ...(id ? { permissionId: id } : {}),
    openedSettings: !done && id !== undefined,
    launchedHelper: !done,
    ...(done ? {} : { launchQueued: false }),
    permissions: list,
    nextStep,
  };
}

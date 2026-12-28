// 도우미 앱(ADE Computer Use.app)을 찾고, 한 번 띄운 것을 여러 명령·여러 세션이 이어 쓴다.
// 소켓·토큰은 상태 폴더 밖의 사용자 전용 임시 폴더에 둔다. 도우미는 한동안 안 쓰면 스스로 꺼지며 제 폴더를 치운다.
// 규약(한 줄에 JSON 하나)은 vendor/orca 의 macos-native-provider-* 와 같다.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { createConnection, type Socket } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { RuntimeClientError } from '../../vendor/orca/src/cli/runtime/connection/types.ts';

export const APP_NAME = 'ADE Computer Use';
export const EXECUTABLE = 'ade-computer-use';
const IDLE_SECONDS = 600;
const CONNECT_MS = 10_000;
const REQUEST_MS = 60_000;

export function findApp(): string {
  const found = [
    process.env.ADE_COMPUTER_APP,
    join(homedir(), 'Applications', `${APP_NAME}.app`),
    join(homedir(), '.cache', 'ade', 'app', `${APP_NAME}.app`),
  ].find((p) => p && existsSync(join(p, 'Contents', 'MacOS', EXECUTABLE)));
  if (!found) {
    throw new RuntimeClientError('accessibility_error', `${APP_NAME}.app 을 찾지 못했습니다. ADE 저장소에서 \`node scripts/app.mjs computer\` 로 만든 뒤 다시 해 주십시오.`);
  }
  return found;
}

export const executableOf = (app: string): string => join(app, 'Contents', 'MacOS', EXECUTABLE);

export function runDir(): string {
  const dir = process.env.ADE_COMPUTER_DIR ?? `/tmp/ade-computer-${process.getuid!()}`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  // 남이 먼저 만들어 둔 폴더나 연결에는 토큰을 두지 않는다
  if (!stat.isDirectory() || stat.uid !== process.getuid!()) {
    throw new RuntimeClientError('accessibility_error', `${dir} 가 내 폴더가 아닙니다. 확인한 뒤 치워 주십시오.`);
  }
  chmodSync(dir, 0o700);
  return dir;
}

/** 도우미를 다시 만들면 옛 도우미를 이어 쓰지 않게, 실행 파일의 자리와 시각으로 가른다 */
export const buildKey = (exe: string): string => createHash('sha256').update(`${exe}\n${statSync(exe).mtimeMs}`).digest('hex').slice(0, 8);

/** 팀 서명한 도우미는 같은 팀의 node 만 받는다. 그 팀 이름(ad-hoc 이면 빈 글). codesign 은 판마다 한 번만 부른다 */
export function teamOf(exe: string): string {
  const cache = join(runDir(), `team-${buildKey(exe)}`);
  try {
    return readFileSync(cache, 'utf8');
  } catch {
    const r = spawnSync('/usr/bin/codesign', ['-d', '-v', exe], { encoding: 'utf8' });
    const team = /^TeamIdentifier=(?!not set)(.+)$/m.exec(`${r.stdout}${r.stderr}`)?.[1] ?? '';
    writeFileSync(cache, team, { mode: 0o600 });
    return team;
  }
}

export type Helper = {
  /** 이 도우미 한 벌의 폴더. 트리 비교의 기준도 여기 둔다 */
  dir: string;
  request(method: string, params: unknown, timeoutMs?: number): Promise<unknown>;
  close(): void;
};

type Reply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: { code: string; message: string } };

function connect(path: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path);
    socket.once('connect', () => { socket.off('error', reject); resolve(socket); });
    socket.once('error', reject);
  });
}

function wrap(socket: Socket, dir: string, token: string): Helper {
  const pending = new Map<number, { done: (r: Reply) => void; fail: (e: Error) => void }>();
  let rest = '', next = 1;
  const lost = () => new RuntimeClientError('accessibility_error', 'native macOS helper app connection closed');
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop()!;
    for (const line of lines) {
      if (!line.trim()) continue;
      let reply: Reply;
      try { reply = JSON.parse(line); } catch { continue; }
      pending.get(reply.id)?.done(reply);
    }
  });
  socket.on('error', () => {});
  socket.on('close', () => { for (const p of pending.values()) p.fail(lost()); });
  return {
    dir,
    request(method, params, timeoutMs = REQUEST_MS) {
      if (socket.destroyed) return Promise.reject(lost());
      const id = next++;
      return new Promise((resolve, reject) => {
        const finish = () => { clearTimeout(timer); pending.delete(id); };
        const timer = setTimeout(() => {
          finish();
          // 답이 없는 도우미는 모두의 요청을 붙든다. 끝내라고 하고 다음 명령이 새로 띄우게 한다
          socket.write(`${JSON.stringify({ id: next++, method: 'terminate', params: {}, token })}\n`);
          socket.end();
          rmSync(join(dir, 's'), { force: true });
          reject(new RuntimeClientError('action_timeout', `native macOS provider ${method} timed out`));
        }, timeoutMs);
        pending.set(id, {
          done: (r) => { finish(); if (r.ok) resolve(r.result); else reject(new RuntimeClientError(r.error.code, r.error.message)); },
          fail: (e) => { finish(); reject(e); },
        });
        socket.write(`${JSON.stringify({ id, method, params, token })}\n`);
      });
    },
    close: () => { socket.end(); },
  };
}

/** 이미 떠 있는 도우미에 붙는다. 없거나 꺼지는 중이면 null */
async function attach(current: string): Promise<{ helper: Helper; hello: unknown } | null> {
  let dir: string, token: string, socket: Socket;
  try {
    dir = join(dirname(current), readFileSync(current, 'utf8'));
    token = readFileSync(join(dir, 't'), 'utf8');
    socket = await connect(join(dir, 's'));
  } catch {
    return null;
  }
  const helper = wrap(socket, dir, token);
  try {
    return { helper, hello: await helper.request('handshake', {}, CONNECT_MS) };
  } catch (error) {
    helper.close();
    // 꺼지는 찰나에 붙으면 답 없이 끊긴다. 첫 물음이라 다시 띄워도 두 번 하는 것이 없다
    if ((error as RuntimeClientError).code === 'accessibility_error') return null;
    throw error;
  }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** 여러 세션이 한꺼번에 처음 부를 때 하나만 띄운다. 잡았으면 true */
function lock(path: string): boolean {
  try {
    const fd = openSync(path, 'wx', 0o600);
    writeSync(fd, String(process.pid));
    closeSync(fd);
    return true;
  } catch {
    try {
      const pid = Number(readFileSync(path, 'utf8'));
      if ((pid && !alive(pid)) || Date.now() - statSync(path).mtimeMs > 30_000) rmSync(path, { force: true });
    } catch { /* 그사이 풀렸다 */ }
    return false;
  }
}

/** 띄울 때 물려주는 환경은 최소한이다. 도우미는 오래 살고, 부른 세션의 열쇠들을 쥘 까닭이 없다 */
const helperEnv = () => Object.fromEntries(['HOME', 'USER', 'LOGNAME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL']
  .flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]])));

async function launch(exe: string, current: string): Promise<{ helper: Helper; hello: unknown }> {
  const dir = mkdtempSync(join(dirname(current), 'h-'));
  const token = randomUUID(), tokenPath = join(dir, 't'), socketPath = join(dir, 's');
  writeFileSync(tokenPath, token, { mode: 0o600 });
  mkdirSync(join(dir, 'trees'), { mode: 0o700 });
  const idle = String(Number(process.env.ADE_COMPUTER_IDLE) || IDLE_SECONDS);
  const child = spawn(exe, ['--agent', socketPath, '--token-file', tokenPath, '--idle-timeout', idle], { detached: true, stdio: 'ignore', env: helperEnv() });
  let gone: string | null = null;
  child.on('error', (e) => { gone = e.message; });
  child.on('exit', (code, signal) => { gone = code === null ? `signal ${signal}` : `code ${code}`; });
  child.unref();
  const deadline = Date.now() + CONNECT_MS;
  while (gone === null && Date.now() < deadline) {
    try {
      const socket = await connect(socketPath);
      const helper = wrap(socket, dir, token);
      const hello = await helper.request('handshake', {}, CONNECT_MS);
      writeFileSync(`${current}.${process.pid}`, basename(dir), { mode: 0o600 });
      renameSync(`${current}.${process.pid}`, current);
      return { helper, hello };
    } catch (error) {
      if (error instanceof RuntimeClientError && error.code !== 'accessibility_error') {
        child.kill();
        throw error;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  child.kill();
  rmSync(dir, { recursive: true, force: true });
  throw new RuntimeClientError('accessibility_error', `native macOS helper app failed to start: ${gone ?? '소켓이 열리지 않았습니다'}`);
}

/** hello 는 도우미의 handshake 답(capabilities) */
export async function openHelper(app: string): Promise<{ helper: Helper; hello: unknown }> {
  const exe = executableOf(app), dir = runDir(), key = buildKey(exe);
  const current = join(dir, `current-${key}`), lockPath = join(dir, `start-${key}.lock`);
  const deadline = Date.now() + CONNECT_MS * 2;
  for (;;) {
    const found = await attach(current);
    if (found) return found;
    if (lock(lockPath)) {
      try {
        return (await attach(current)) ?? (await launch(exe, current));
      } finally {
        rmSync(lockPath, { force: true });
      }
    }
    if (Date.now() > deadline) throw new RuntimeClientError('action_timeout', 'native macOS helper app did not open its socket: 다른 명령이 띄우는 중입니다');
    await new Promise((r) => setTimeout(r, 50));
  }
}

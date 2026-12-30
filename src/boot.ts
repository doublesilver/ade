// 상주 프로세스와 서버를 띄우는 길. 맥 앱·서버·시험이 모두 여기를 거친다.
// launchd 로 띄우면 맥의 권한이 창 앱이 아니라 ADE Host.app 에 붙고, 앱을 꺼도 주인이 바뀌지 않는다.
import { execFile, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { readState, secret, stateDir, writeState } from './state.ts';

const HOST = new URL('./host.ts', import.meta.url).pathname;
const SERVER = new URL('./server.ts', import.meta.url).pathname;
const BASE_PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const run = promisify(execFile);

/** launchd 를 쓰기로 켜 두었고(상태 폴더의 launchd 파일) ADE Host.app 이 있으면 그 실행 파일 */
export function hostApp(): string | null {
  const bin = join(homedir(), 'Applications', 'ADE Host.app', 'Contents', 'MacOS', 'ADE Host');
  return existsSync(join(stateDir(), 'launchd')) && existsSync(bin) ? bin : null;
}

export type Job = { label: string; args: string[]; env: Record<string, string>; keep: boolean | 'on-crash'; log: string };
const xml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const value = (v: unknown): string =>
  typeof v === 'string' ? `<string>${xml(v)}</string>`
    : typeof v === 'boolean' ? `<${v}/>`
      : Array.isArray(v) ? `<array>${v.map(value).join('')}</array>`
        : `<dict>${Object.entries(v as object).map(([k, x]) => `<key>${xml(k)}</key>${value(x)}`).join('')}</dict>`;
export const plist = (j: Job) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">${value({
  Label: j.label,
  ProgramArguments: j.args,
  EnvironmentVariables: j.env,
  WorkingDirectory: homedir(),
  RunAtLoad: true,
  KeepAlive: j.keep === 'on-crash' ? { SuccessfulExit: false } : j.keep,
  // 작업이 끝나도 그 아래 셸은 launchd 가 거두지 않게 한다
  AbandonProcessGroup: true,
  ProcessType: 'Interactive',
  MaterializeDatalessFiles: true,
  // 로컬 네트워크 허락이 Host 에 붙게 하는 값(Apple TN3179)
  AssociatedBundleIdentifiers: ['kr.ingstory.ade.host'],
  StandardOutPath: j.log,
  StandardErrorPath: j.log,
})}</plist>
`;
/** 상주 프로세스는 코드 지문마다 소켓 이름이 다르므로 이름표도 따라 다르다 */
export const hostJob = (bin: string, path: string): Job => ({
  label: `kr.ingstory.ade.${basename(path, '.sock')}`, args: [bin, HOST, path],
  env: { HOME: homedir(), PATH: BASE_PATH, LANG: 'ko_KR.UTF-8' }, keep: 'on-crash', log: join(stateDir(), 'host.log'),
});
/** 앱이나 launchd 가 물려주는 PATH 에는 claude·orca 가 있는 자리가 없다 */
const serverEnv = (node: string): Record<string, string> => ({
  HOME: homedir(), LANG: 'ko_KR.UTF-8',
  // USER 가 없으면 서버가 부르는 판정용 claude 가 로그인되지 않은 것으로 나온다
  USER: userInfo().username, LOGNAME: userInfo().username,
  PATH: [...new Set([dirname(node), join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', ...(process.env.PATH ?? BASE_PATH).split(':')])].join(':'),
  // 앞의 둘은 세션에 물려줄 것(없으면 ssh 열쇠를 못 쓰고 임시 폴더가 /tmp 가 된다), 뒤의 둘은 시험·개발에서 바꿔 띄울 때 쓴다
  ...Object.fromEntries(['TMPDIR', 'SSH_AUTH_SOCK', 'GYEOLJAE_STATE', 'PORT'].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))),
});
export const serverJob = (bin: string, script = SERVER): Job =>
  ({ label: 'kr.ingstory.ade.server', args: [bin, script], env: serverEnv(bin), keep: true, log: join(stateDir(), 'server.log') });

/** 이 이름표로 지금 도는 프로세스가 있는가. 그런 이름표가 없다(113)는 답 말고는, 묻지 못했으면 도는 것으로 친다 */
const runs = (at: string) => run('/bin/launchctl', ['print', at]).then((r) => /^\s*pid = \d+/m.test(r.stdout), (e: { code?: unknown }) => e.code !== 113);
/** 이미 등록된 이름표면 올리기(bootstrap)가 실패한다. 등록은 옛 작업 파일의 것이라, 다시 돌리기(kickstart)만 하면 옮기시기 전 폴더의 코드가 돈다.
 *  내리고 새로 올리면 새 파일을 읽고, 뜬 지 10초 안에 죽은 것을 10초 기다리게 하는 제동도 풀린다(2026-12-30 에 잼).
 *  도는 것은 내리지 않는다. 상주면 그 아래 세션이 모두 끊긴다 */
export async function launchd(j: Job): Promise<void> {
  const file = join(stateDir('agents'), `${j.label}.plist`), domain = `gui/${process.getuid!()}`, at = `${domain}/${j.label}`, up = () => run('/bin/launchctl', ['bootstrap', domain, file]);
  writeFileSync(file, plist(j), { mode: 0o600 });
  await up().catch(async () => { if (!await runs(at)) { await run('/bin/launchctl', ['bootout', at]).catch(() => {}); await up(); } })
    .catch((e: Error & { stderr?: string }) => { throw new Error(`launchd 에 ${j.label} 을(를) 올리지 못했습니다 (${(e.stderr?.trim() || e.message).split('\n')[0]})`); });
}

/** 떼어 놓고 띄운다. 돌려주는 함수는 꺼졌으면 그 까닭, 돌고 있으면 '' */
function detach(args: string[], env: Record<string, string>, log: string): () => string {
  const fd = openSync(log, 'a', 0o600);
  const p = spawn(process.execPath, args, { cwd: homedir(), detached: true, stdio: ['ignore', fd, fd], env });
  closeSync(fd);
  let gone = '';
  p.once('exit', (code, signal) => { gone = `프로세스가 바로 꺼졌습니다(${signal ?? `종료 코드 ${code}`})`; });
  p.once('error', () => { gone = '프로세스를 실행하지 못했습니다'; });
  p.unref();
  return () => gone;
}

/** 디스크가 가득 차면 까닭을 기록에 적지도 못한다 */
const full = () => { try { const s = statfsSync(stateDir()); return s.bavail * s.bsize < 50 * 1024 * 1024; } catch { return false; } };
async function until(up: () => Promise<boolean>, gone: () => string, what: string, log: string, ms: number): Promise<void> {
  const from = existsSync(log) ? statSync(log).size : 0;
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    if (await up()) return;
    // 다른 쪽이 먼저 띄웠으면 우리 것은 물러나며 꺼진다. 그래서 꺼진 뒤에 한 번 더 본다
    if (gone()) {
      await new Promise((r) => setTimeout(r, 500));
      if (await up()) return;
      break;
    }
  }
  // 영어 오류 뭉치는 옮기지 않고, 이번에 새로 적힌 한국어 줄만 까닭으로 삼는다
  const said = existsSync(log) ? readFileSync(log).subarray(from).toString().split('\n').filter((l) => /[가-힣]/.test(l) && !/^\s+at /.test(l)).at(-1) : '';
  throw new Error(`${what}: ${full() ? '디스크가 가득 찼습니다. 자리를 비우고 다시 켜 주세요' : said || gone() || '제때 응답이 없습니다'} (기록: ${log})`);
}

const listening = (path: string) => new Promise<boolean>((ok) => {
  const s = createConnection(path);
  s.once('connect', () => { s.destroy(); ok(true); }).once('error', () => ok(false));
});

/** path 에서 듣는 상주 프로세스가 있게 한다. 돌아오면 붙을 수 있다 */
export async function startHost(path: string): Promise<void> {
  if (await listening(path)) return;
  const bin = hostApp(), job = hostJob(bin ?? process.execPath, path);
  let gone = () => '';
  if (bin) await launchd(job); else gone = detach(job.args.slice(1), job.env, job.log);
  await until(() => listening(path), gone, '터미널을 붙들 프로세스가 뜨지 않았습니다', job.log, 20_000);
}

type Seen = 'ours' | 'other' | 'silent' | 'none';
/** 열쇠를 아는 서버만 낼 수 있는 답. 포트까지 섞어, 다른 번호의 우리 서버에 되물어 온 답은 맞지 않게 한다 */
export const proof = (token: string, port: number, n: string) => createHmac('sha256', token).update(`ade:${port}:${n}`).digest('hex');

/** 그 자리에 누가 있는가. 열쇠는 보내지 않는다. 401 로 거절하는 것쯤은 아무 프로그램이나 흉내 낸다 */
export async function probe(url: string, token: string): Promise<Seen> {
  const stop = new AbortController(), late = AbortSignal.timeout(2000), n = randomBytes(16).toString('hex');
  let seen: Seen = 'silent';
  try {
    const r = await fetch(new URL(`/hello?n=${n}`, url), { signal: AbortSignal.any([stop.signal, late]) });
    seen = 'other';
    // 빈 열쇠의 답은 누구나 지어낼 수 있다
    return token && r.ok && (await r.text()) === proof(token, Number(new URL(url).port), n) ? 'ours' : 'other';
  } catch (e) {
    if (late.aborted) return seen;
    return (e as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED' ? 'none' : 'other';
  } finally { stop.abort(); }
}

/** conn.json 의 주소에 우리 열쇠를 아는 서버가 있는가. 남아 있는 파일이나 그 자리를 차지한 다른 프로그램은 아니다 */
async function answering(): Promise<boolean> {
  try {
    const c = readState<{ url: string; token: string } | null>('conn.json', null);
    if (!c || new URL(c.url).hostname !== '127.0.0.1') return false;
    return (await probe(c.url, c.token)) === 'ours';
  } catch { return false; }
}

/** 서버가 켜질 포트를 본다. 접속 파일이 없거나 다른 서버를 가리켜도 여기 우리 서버가 있으면 접속 파일을 다시 쓴다 */
async function onPort(): Promise<boolean> {
  const port = Number(process.env.PORT ?? 4417), url = `http://127.0.0.1:${port}`, token = secret();
  const seen = await probe(url, token);
  if (seen === 'ours') writeState('conn.json', { url, token });
  if (seen === 'other') throw new Error(`${port}번을 다른 프로그램이 쓰고 있습니다. 그 프로그램을 끄면 화면 서버를 띄웁니다.`);
  if (seen === 'silent') {
    // -b 가 없으면 끊긴 공유 폴더(/Volumes/…)를 살피다가 1분 넘게 멈춘다
    const pid = await run('/usr/sbin/lsof', ['-b', '-w', '-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { timeout: 5000 }).then((r) => r.stdout.split('\n')[0], () => '모름');
    throw new Error(`응답 없는 서버(pid ${pid})가 ${port}번을 잡고 있습니다. 그 프로세스를 끄면 새로 띄웁니다.`);
  }
  return seen === 'ours';
}

export async function startServer(script = SERVER): Promise<void> {
  if (await answering() || await onPort()) return;
  const bin = hostApp(), job = serverJob(bin ?? process.execPath, script);
  let gone = () => '';
  if (bin) await launchd(job); else gone = detach(job.args.slice(1), job.env, job.log);
  await until(answering, gone, '화면 서버가 뜨지 않았습니다', job.log, 20_000);
}

if (process.argv[1] === import.meta.filename) {
  if (process.argv[2] !== 'server') { console.error('쓰는 법: node src/boot.ts server'); process.exit(2); }
  // 앱은 한글이 있는 줄만 까닭으로 옮긴다. 맥이 낸 영어 오류만 적으면 까닭을 모른다고 나온다
  await startServer().catch((e: NodeJS.ErrnoException) => { console.error(/[가-힣]/.test(e.message) ? e.message : `화면 서버를 띄우지 못했습니다${e.code === 'ENOSPC' ? '. 디스크가 가득 찼습니다' : ''}: ${e.message}`); process.exit(1); });
}

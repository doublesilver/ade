// 상태 폴더의 약속. 명령·상주(keeper)·화면이 모두 이 파일들로만 서로를 안다.
//   browser/<프로필>/         크롬의 user-data-dir. 은석님의 크롬 프로필과는 아무 상관이 없다
//   browser/.ade/pages/*.json 탭 하나에 파일 하나. 파일의 mtime 이 마지막으로 쓴 때다
//   browser/.ade/<프로필>.keeper.json  그 프로필의 크롬을 쥔 상주
// 프로필 이름은 점으로 시작할 수 없어 .ade 와 부딪치지 않는다.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BrowserError, connect, type Cdp } from './cdp.ts';

export const root = () => join(process.env.GYEOLJAE_STATE || join(homedir(), '.local', 'state', 'gyeoljae'), 'browser');
export const idleMs = () => Number(process.env.ADE_BROWSER_IDLE_MS) || 30 * 60_000;

export function privateDir(path: string): string {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const s = lstatSync(path);
  if (!s.isDirectory() || s.uid !== process.getuid!()) throw new BrowserError('browser_unavailable', `안전하지 않은 상태 폴더입니다: ${path}`);
  chmodSync(path, 0o700);
  return path;
}
export const ade = (...parts: string[]) => join(root(), '.ade', ...parts);
export function ready() { privateDir(root()); privateDir(ade()); privateDir(ade('pages')); }

export function readJson<T>(path: string): T | null {
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return null; }
}
export function writeJson(path: string, value: unknown) {
  const tmp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}`;
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  renameSync(tmp, path);
}
export function touch(path: string) {
  try { utimesSync(path, new Date(), new Date()); } catch { closeSync(openSync(path, 'a', 0o600)); }
}
export const age = (path: string) => { try { return Date.now() - statSync(path).mtimeMs; } catch { return Infinity; } };

export type Page = {
  id: string; owner: string; profile: string; target: string;
  /** 만든 차례(index) 와 지금 탭을 고르는 때 */
  seq: number; at: number; cwd: string;
  /** agent-browser 가 붙어 있는 크롬의 포트 */
  ab?: string;
  /** `snapshot --delta` 의 기준이 있는가 */
  delta?: boolean;
  offline?: boolean;
};
export const pageFile = (id: string) => ade('pages', `${id}.json`);
export function pages(): Page[] {
  let names: string[] = [];
  try { names = readdirSync(ade('pages')); } catch { /* 아직 없다 */ }
  return names.filter((n) => n.endsWith('.json')).flatMap((n) => readJson<Page>(ade('pages', n)) ?? []).sort((a, b) => a.seq - b.seq);
}
export const savePage = (p: Page) => writeJson(pageFile(p.id), p);
export const dropPage = (id: string) => rmSync(pageFile(id), { force: true });

export type Profile = { id: string; label: string; scope: 'default' | 'isolated' | 'imported' };
export function profiles(): { profiles: Profile[]; default: string } {
  const saved = readJson<{ profiles: Profile[]; default: string }>(ade('profiles.json'));
  return saved ?? { profiles: [{ id: 'default', label: 'Default', scope: 'default' }], default: 'default' };
}
export const saveProfiles = (v: ReturnType<typeof profiles>) => writeJson(ade('profiles.json'), v);
export function safeProfile(id: string): string {
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/.test(id)) throw new BrowserError('invalid_argument', `프로필 이름은 글자·숫자·._- 로 64자까지입니다: ${id}`);
  return id;
}
export const profileLabel = (id: string) => profiles().profiles.find((p) => p.id === id)?.label ?? id;

export type Keeper = { pid: number; port: string; ws: string; headed: boolean };
export const keeperFile = (profile: string) => ade(`${profile}.keeper.json`);
export const usedFile = (profile: string) => ade(`${profile}.used`);
/** 내려받는 중인 명령. 명령마다 파일 하나(이름은 pid)이고, 상주가 받는 상황을 여기에 적는다 */
export const wantDir = (profile: string) => ade(`${profile}.want`);
export type Want = { frame: string; guid?: string; state?: string };
/** 은석님이 「창으로 열기」로 여신 탭 */
export const handFile = (profile: string) => ade(`${profile}.hand`);
/** 상주가 마지막으로 정한 받기 설정 */
export type Applied = { want: number[]; hand: string };
export const appliedFile = (profile: string) => ade(`${profile}.applied`);
export const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** 살아서 대답하는 크롬만 돌려준다. pid 만으로는 다른 프로세스일 수 있다 */
export async function running(profile: string): Promise<(Keeper & { cdp: Cdp }) | null> {
  const k = readJson<Keeper>(keeperFile(profile));
  if (!k || !alive(k.pid)) return null;
  try { return { ...k, cdp: await connect(k.ws) }; } catch { return null; }
}

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** 한 프로필의 크롬은 하나다. 같이 띄우려는 명령들은 폴더 자물쇠로 줄을 세운다 */
export async function locked<T>(name: string, f: () => Promise<T>): Promise<T> {
  const lock = ade(`${name}.lock`);
  for (const end = Date.now() + 40_000; ;) {
    try { mkdirSync(lock); break; } catch {
      if (age(lock) > 30_000) rmSync(lock, { recursive: true, force: true });
      else if (Date.now() > end) throw new BrowserError('browser_unavailable', '브라우저를 띄우는 다른 명령이 끝나지 않습니다');
      else await sleep(50);
    }
  }
  try { return await f(); } finally { rmSync(lock, { recursive: true, force: true }); }
}

/** 프로필의 크롬에 붙는다. 없으면 상주를 띄운다. 호출자는 locked(profile) 안에 있어야 한다 */
export async function launch(profile: string, headed = process.env.ADE_BROWSER_HEADED === '1') {
  const have = await running(profile);
  if (have) return have;
  // 앞 크롬의 탭은 함께 사라졌다
  for (const p of pages()) if (p.profile === profile) dropPage(p.id);
  rmSync(keeperFile(profile), { force: true });
  touch(usedFile(profile));
  const log = openSync(ade(`${profile}.log`), 'w', 0o600);
  const child = spawn(process.execPath, [join(import.meta.dirname, 'keeper.ts'), profile, headed ? 'headed' : 'headless'], { detached: true, stdio: ['ignore', log, log] });
  closeSync(log);
  child.unref();
  for (const end = Date.now() + 30_000; Date.now() < end && child.exitCode === null; await sleep(50)) {
    if (!existsSync(keeperFile(profile))) continue;
    const up = await running(profile);
    if (up) return up;
  }
  const why = readFileSync(ade(`${profile}.log`), 'utf8').trim().split('\n').at(-1);
  throw new BrowserError('browser_unavailable', `크롬을 띄우지 못했습니다: ${why || '응답이 없습니다'}`);
}

export const shortHash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);

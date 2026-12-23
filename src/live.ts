// 지금 살아 있는 Claude 세션. Claude Code 가 스스로 적는 등록부(~/.claude/sessions/<pid>.json)가 정본이다.
// 띄울 때 준 번호는 믿지 않는다. /clear·/branch·계정 전환으로 대화 번호가 바뀌고, 등록부에는 1초 안에 새 번호가 적힌다.
import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type Status = 'idle' | 'busy' | 'waiting' | 'shell';
export type Live = {
  pid: number; sid: string; cwd: string; name: string; status: Status;
  /** waiting 일 때 무엇을 기다리는지(input needed · permission prompt …) */
  waitingFor: string;
  since: number;
  /** 이 세션이 붙은 우리 터미널 번호. 다른 앱에서 연 것이면 '' */
  term: string;
};
type Entry = { pid: number; sessionId: string; cwd: string; name?: string; status?: string; waitingFor?: string; statusUpdatedAt?: number; entrypoint: string; procStart?: string };

/** 밖에 기대는 것. 시험에서 바꿔 끼운다 */
export const sys = {
  home: homedir(),
  /** 다른 앱의 세션이 사라지고 이만큼 지나도 돌아오지 않으면 닫으신 것으로 본다(ms) */
  leftFor: 60_000,
  alive: (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } },
  run: (cmd: string, args: string[]) => new Promise<string>((ok, no) => {
    execFile(cmd, args, { timeout: 15_000, maxBuffer: 32 * 1024 * 1024 }, (e, out) => (e && !out ? no(new Error(`${cmd} ${args[0]} 실행 실패`)) : ok(out)));
  }),
};

const STATUS: string[] = ['idle', 'busy', 'waiting', 'shell'] satisfies Status[];
const known = new Map<string, Partial<Entry>>();
/** 쓰는 도중에 읽으면 글이 잘려 있다. 그 한순간 때문에 세션이 사라졌다 나타나지 않게 바로 앞에 읽은 것을 쓴다 */
function parse(path: string, text: string): Partial<Entry> | null {
  try { const e = JSON.parse(text) as Partial<Entry>; known.set(path, e); return e; } catch { return known.get(path) ?? null; }
}
async function entries(): Promise<Entry[]> {
  const dir = join(sys.home, '.claude', 'sessions');
  const names = (await readdir(dir)).filter((f) => /^\d+\.json$/.test(f));
  const all = await Promise.all(names.map((f) => readFile(join(dir, f), 'utf8').then((s) => parse(join(dir, f), s), () => null)));
  const alive = all.filter((c): c is Entry => !!c?.pid && sys.alive(c.pid));
  // 모양이 바뀌면 빈 목록이 아니라 오류여야 한다. 「할 일 없음」과 「못 읽음」은 다르다
  if (alive.some((c) => !c.sessionId || !c.entrypoint || (c.status && !STATUS.includes(c.status)))) throw new Error('Claude 세션 등록 파일의 모양이 바뀌었습니다');
  return alive.filter((c) => c.entrypoint === 'cli');
}

/** 프로세스마다 부모를 따라 올라간 번호들. 띄운 뒤에는 바뀌지 않으므로 한 번만 묻는다 */
const lines = new Map<string, number[]>();
const key = (e: Entry) => `${e.pid}:${e.procStart ?? ''}`;
async function parents(es: Entry[]): Promise<void> {
  if (es.every((e) => lines.has(key(e)))) return;
  const up = new Map((await sys.run('ps', ['-axo', 'pid=,ppid='])).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number) as [number, number]));
  for (const e of es) {
    const line: number[] = [];
    for (let p = up.get(e.pid); p && p > 1 && !line.includes(p); p = up.get(p)) line.push(p);
    if (up.has(e.pid)) lines.set(key(e), line);
  }
}

/** shells: 우리 터미널의 셸 프로세스 번호 → 터미널 번호 */
export async function live(shells: Map<number, string>): Promise<Live[]> {
  const es = await entries();
  await parents(es);
  const pids = new Set(es.map((e) => e.pid)), line = (e: Entry) => lines.get(key(e)) ?? [];
  // 세션이 시험 삼아 안에서 또 띄운 Claude 는 은석님이 여신 것이 아니다
  return es.filter((e) => !line(e).some((p) => pids.has(p))).map((e) => ({
    pid: e.pid, sid: e.sessionId, cwd: e.cwd, name: e.name ?? '', status: (e.status ?? 'busy') as Status, waitingFor: e.waitingFor ?? '', since: e.statusUpdatedAt ?? 0,
    term: line(e).map((p) => shells.get(p)).find(Boolean) ?? '',
  }));
}

/** 화면에 보일 짧은 폴더 이름과, 그것을 되돌린 것 */
export const tilde = (p: string) => (p === sys.home || p.startsWith(`${sys.home}/`) ? `~${p.slice(sys.home.length)}` : p);
export const untilde = (p: string) => p.replace(/^~(?=\/|$)/, () => sys.home);

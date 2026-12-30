// 지금 살아 있는 Claude 세션. Claude Code 가 스스로 적는 등록부(~/.claude/sessions/<pid>.json)가 정본이다.
// 띄울 때 준 번호는 믿지 않는다. /clear·/branch·계정 전환으로 대화 번호가 바뀌고, 등록부에는 1초 안에 새 번호가 적힌다.
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export type Status = 'idle' | 'busy' | 'waiting' | 'shell';
export type Live = {
  pid: number; sid: string; cwd: string; name: string; status: Status;
  /** waiting 일 때 무엇을 기다리는지(input needed · permission prompt …) */
  waitingFor: string;
  /** 이 앱이 모르는 상태 낱말. Claude 가 새 판으로 바뀌면 생긴다. 일하는 중으로 치되 글은 넣지 않는다 */
  odd: string;
  since: number;
  /** 이 Claude 가 뜬 때 */
  born: number;
  /** 이 세션이 붙은 우리 터미널 번호. 다른 앱에서 연 것이면 '' */
  term: string;
};
type Entry = { pid: number; sessionId: string; cwd: string; name?: string; status?: string; waitingFor?: string; statusUpdatedAt?: number; entrypoint: string; procStart?: string; startedAt?: number };

/** 밖에 기대는 것. 시험에서 바꿔 끼운다 */
export const sys = {
  home: homedir(),
  /** 임시 폴더. 다른 앱에서 여기 띄웠다 닫은 세션은 시험 삼아 띄운 것이라 이어 여실 것이 없다 */
  temp: [realpathSync(tmpdir()), '/private/tmp'],
  /** 다른 앱의 세션이 사라지고 이만큼 지나도 돌아오지 않으면 닫으신 것으로 본다(ms) */
  leftFor: 60_000,
  /** Claude 가 뜨기를 이만큼은 기다린다 */
  bootFor: 20_000,
  /** 볼 화면이 이만큼 없었으면, 그사이의 물음은 다시 보실 때 새 물음이라고 알리지 않는다 */
  darkFor: 60_000,
  /** 세션이 칸을 닫기 전에 그 보고가 읽히기를 기다리는 시간(ms). 세션이 부르는 명령은 2분이면 끊긴다 */
  judgeFor: 60_000,
  /** 옮겨 올 세션이 오르카에서 꺼지기를 기다리는 시간(ms). 맥이 바쁘면 몇 초씩 걸린다 */
  downFor: 20_000,
  /** 옮겨 온 세션이 여기서 뜨기를 기다리는 시간(ms) */
  upFor: 30_000,
  /** 한 번 살필 때 기록 읽기를 기다리는 시간(ms). 디스크가 밀리면 3MB 를 읽는 데 40초가 걸린 적이 있다. 늦는 세션 하나가 나머지를 멈추지 않게 한다 */
  readFor: 700,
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
/** 등록 파일이 있는 자리 */
const dir = () => join(sys.home, '.claude', 'sessions');
async function entries(): Promise<Entry[]> {
  const names = (await readdir(dir())).filter((f) => /^\d+\.json$/.test(f));
  const all = await Promise.all(names.map((f) => readFile(join(dir(), f), 'utf8').then((s) => parse(join(dir(), f), s), () => null)));
  const alive = all.filter((c): c is Entry => {
    if (!c?.pid) return false;
    if (sys.alive(c.pid)) return true;
    lines.delete(key(c)); // 이 번호를 다른 프로그램이 받으면 다시 따져 봐야 한다
    return false;
  });
  // 모양이 바뀌면 빈 목록이 아니라 오류여야 한다. 「할 일 없음」과 「못 읽음」은 다르다
  if (alive.some((c) => !c.sessionId || !c.entrypoint)) throw new Error('Claude 세션 등록 파일의 모양이 바뀌었습니다');
  return alive.filter((c) => c.entrypoint === 'cli');
}

/** 프로세스마다 부모를 따라 올라간 번호들. 띄운 뒤에는 바뀌지 않으므로 한 번만 묻는다. 등록 파일만 남고 번호는 다른 프로그램이 받은 것은 null */
const lines = new Map<string, number[] | null>();
const key = (e: Partial<Entry>) => `${e.pid}:${e.procStart ?? ''}`;
async function parents(es: Entry[]): Promise<void> {
  if (es.every((e) => lines.has(key(e)))) return;
  const ps = new Map((await sys.run('env', ['TZ=UTC', 'LC_ALL=C', 'ps', '-axo', 'pid=,ppid=,lstart='])).trim().split('\n').map((l) => {
    const [pid, up, ...at] = l.trim().split(/\s+/);
    return [Number(pid), { up: Number(up), at: Date.parse(`${at.join(' ')} UTC`) }];
  }));
  for (const e of es) {
    if (lines.has(key(e)) || !ps.has(e.pid)) continue;
    // 맥을 껐다 켜면 옛 등록 파일의 번호를 엉뚱한 프로그램이 받는다. 그 프로그램은 파일이 마지막으로 적힌 뒤에 태어났다
    const wrote = await stat(join(dir(), `${e.pid}.json`)).then((s) => s.mtimeMs, () => Infinity);
    if (ps.get(e.pid)!.at > wrote + 2000) { lines.set(key(e), null); continue; }
    const line: number[] = [];
    for (let p = ps.get(e.pid)!.up; p > 1 && !line.includes(p); p = ps.get(p)?.up ?? 0) line.push(p);
    lines.set(key(e), line);
  }
}

/** shells: 우리 터미널의 셸 프로세스 번호 → 터미널 번호 */
export async function live(shells: Map<number, string>): Promise<Live[]> {
  const all = await entries();
  await parents(all);
  const es = all.filter((e) => lines.get(key(e)) !== null);
  const pids = new Set(es.map((e) => e.pid)), line = (e: Entry) => lines.get(key(e)) ?? [];
  // 세션이 시험 삼아 안에서 또 띄운 Claude 는 은석님이 여신 것이 아니다
  return es.filter((e) => !line(e).some((p) => pids.has(p))).map((e) => ({
    pid: e.pid, sid: e.sessionId, cwd: e.cwd, name: e.name ?? '', waitingFor: e.waitingFor ?? '', since: e.statusUpdatedAt ?? 0, born: e.startedAt ?? 0,
    // 모르는 낱말 하나 때문에 다른 세션까지 못 보게 되면 안 된다
    status: (STATUS.includes(e.status ?? '') ? e.status : 'busy') as Status, odd: e.status && !STATUS.includes(e.status) ? e.status : '',
    term: line(e).map((p) => shells.get(p)).find(Boolean) ?? '',
  }));
}

/** 화면에 보일 짧은 폴더 이름과, 그것을 되돌린 것 */
export const tilde = (p: string) => (p === sys.home || p.startsWith(`${sys.home}/`) ? `~${p.slice(sys.home.length)}` : p);
export const untilde = (p: string) => p.replace(/^~(?=\/|$)/, () => sys.home);

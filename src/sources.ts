// 카드로 만들 세션 목록. 어느 앱에서 열었든 살아 있는 Claude 세션은 모두 담는다.
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { live, sys, tilde, type Live } from './live.ts';

export type Session = {
  sid: string; name: string; folder: string; path: string | null;
  /** 우리 터미널 번호. 다른 앱에서 연 세션이면 '' */
  terminal: string;
  /** 다른 앱에서 연 세션의 프로세스 번호. 오르카에서 그 칸을 찾아 열 때 쓴다 */
  pid: number;
  /** 창이 떠 있음 / 일하는 중 / 본체는 끝났고 뒤에서 도는 것이 있음 / 멈춤 */
  state: 'window' | 'working' | 'background' | 'idle';
  waitingFor: string;
  /** 이 상태가 된 때 */
  since: number;
};

const STATE = { waiting: 'window', busy: 'working', shell: 'background', idle: 'idle' } as const;
/** 대화를 나누면 붙는 꼬리는 무엇을 하는 세션인지 알려 주지 않는다 */
export const plainName = (s: string) => s.replace(/(?:\s*\((?:Branch|Fork)(?: \d+)?\))+$/, '').trim();

const files = new Map<string, string>();
/** 폴더(cwd)를 알면 바로 찾는다. 기록 폴더가 2천 개가 넘어 다 뒤지면 몇 초씩 걸린다 */
export async function transcriptOf(sid: string, cwd = ''): Promise<string | null> {
  const hit = files.get(sid), root = join(sys.home, '.claude', 'projects'), near = join(root, cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sid}.jsonl`);
  // 복사해 온 대화(봇)는 같은 번호의 기록이 두 곳에 있다. 폴더를 알면 앞서 찾은 것보다 그 폴더의 것이 먼저다
  if (hit && (!cwd || hit === near)) return hit;
  if (cwd && await stat(near).then(() => true, () => false)) { files.set(sid, near); return near; }
  if (hit) return hit;
  const found = (await Promise.all((await readdir(root)).map(async (d) => {
    const p = join(root, d, `${sid}.jsonl`);
    return stat(p).then((s) => ({ p, m: s.mtimeMs }), () => null);
  }))).filter((x) => x !== null).sort((a, b) => b.m - a.m);
  if (found[0]) files.set(sid, found[0].p);
  return found[0]?.p ?? null;
}

export const toSession = async (l: Live): Promise<Session> => ({
  sid: l.sid, name: plainName(l.name) || '이름 없는 세션', folder: tilde(l.cwd), path: await transcriptOf(l.sid, l.cwd),
  terminal: l.term, pid: l.pid, state: STATE[l.status], waitingFor: l.waitingFor, since: l.since,
});
export const sessions = async (shells = new Map<number, string>()): Promise<Session[]> => Promise.all((await live(shells)).map(toSession));

/** 새 세션을 열 만한 폴더. 최근에 글을 치신 곳부터, 그다음 ~/projects 아래 나머지. 친 글은 읽지 않고 폴더와 시각만 꺼낸다 */
export async function folders(): Promise<string[]> {
  const last = new Map<string, number>(), root = join(sys.home, 'projects');
  for (const l of (await readFile(join(sys.home, '.claude', 'history.jsonl'), 'utf8').catch(() => '')).split('\n')) {
    const p = /"project":("(?:[^"\\]|\\.)*")/.exec(l)?.[1];
    if (p) last.set(JSON.parse(p) as string, Number(/"timestamp":(\d+)/.exec(l)?.[1] ?? 0));
  }
  const used = [...last].sort((a, b) => b[1] - a[1]).map(([p]) => p).filter((p) => !/^(?:\/private)?\/tmp\//.test(p) && (p.startsWith('/Volumes/') || existsSync(p)));
  const rest = (await readdir(root, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => join(root, d.name));
  return [...new Set([...used, ...rest.sort()])].map(tilde);
}

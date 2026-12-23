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
export async function transcriptOf(sid: string): Promise<string | null> {
  const hit = files.get(sid);
  if (hit) return hit;
  const root = join(sys.home, '.claude', 'projects');
  const found = (await Promise.all((await readdir(root)).map(async (d) => {
    const p = join(root, d, `${sid}.jsonl`);
    return stat(p).then((s) => ({ p, m: s.mtimeMs }), () => null);
  }))).filter((x) => x !== null).sort((a, b) => b.m - a.m);
  if (found[0]) files.set(sid, found[0].p);
  return found[0]?.p ?? null;
}

export const toSession = async (l: Live): Promise<Session> => ({
  sid: l.sid, name: plainName(l.name) || '이름 없는 세션', folder: tilde(l.cwd), path: await transcriptOf(l.sid),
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

/** 옮겨 오는 동안, 오르카에서 연 세션을 오르카 화면에 띄운다. 열었는지 확인되지 않으면 false */
export async function openInOrca(pid: number): Promise<boolean> {
  // 환경변수 가운데 칸 번호 하나만 꺼내고 나머지는 버린다
  const pane = /\bORCA_PANE_KEY=([0-9a-f-]+:[0-9a-f-]+)/.exec(await sys.run('ps', ['-E', '-ww', '-o', 'command=', '-p', String(pid)]))?.[1];
  if (!pane) return false;
  type Agent = { paneKey?: string; address?: string };
  const all = JSON.parse(await sys.run('orca', ['worktree', 'ps', '--limit', '1000', '--json'])) as { result?: { worktrees?: { agents?: Agent[] }[] } };
  const address = all.result?.worktrees?.flatMap((w) => w.agents ?? []).find((a) => a.paneKey === pane)?.address;
  if (!address) return false;
  const r = JSON.parse(await sys.run('orca', ['terminal', 'switch', '--terminal', address, '--json'])) as { ok?: boolean; result?: { focus?: { navigated?: boolean } } };
  if (!r.ok || r.result?.focus?.navigated === false) return false;
  await sys.run('open', ['-a', 'Orca']);
  return true;
}

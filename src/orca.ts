// 오르카에서 하시던 세션을 이리로 옮겨 올 때 쓰는 것. 오르카의 배치 기록은 읽기만 한다. 오르카를 걷어내고 나면 이 파일째 지운다.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sys, type Live, type Status } from './live.ts';
import { prompt } from './prompt.ts';
import { transcriptOf } from './sources.ts';
import type { Layout } from './tabs.ts';

export type Theirs = {
  /** 오르카의 칸 번호 「탭:칸」 */
  key: string;
  /** 꺼져 있는 대화면 0. gone 은 꺼져 있는데 대화 기록마저 지워져 이을 수 없는 것 */
  pid: number; sid: string; folder: string; status: Status | 'off' | 'gone';
  /** 은석님이 오르카 탭에 붙이신 이름과, 오르카가 지은 이름 */
  name: string; title: string;
  since: number;
  /** 오르카의 터미널 번호. 다른 세션들이 이 번호로 편지를 보내므로 옮겨 온 뒤에도 그대로 쓴다. 모르면 '' */
  term: string;
};

/** 오르카에서 연 프로세스마다 칸 번호와 터미널 번호. 환경변수에서 둘만 꺼내고 나머지는 버린다 */
async function panes(pids: number[]): Promise<Map<number, { key: string; term: string }>> {
  if (!pids.length) return new Map();
  // 묻는 사이에 모두 끝났으면 ps 는 실패로 답한다. 못 읽은 것과는 다르다
  const out = await sys.run('ps', ['-E', '-ww', '-o', 'pid=,command=', '-p', pids.join(',')]).catch((e) => { if (pids.some(sys.alive)) throw e; return ''; });
  return new Map(out.split('\n').flatMap((l) => {
    const key = / ORCA_PANE_KEY=([0-9a-f-]+:[0-9a-f-]+)/.exec(l)?.[1];
    return key ? [[parseInt(l, 10), { key, term: / ORCA_TERMINAL_HANDLE=(term_[\w-]{1,64})(?: |$)/.exec(l)?.[1] ?? '' }] as const] : [];
  }));
}

type Split = { type: 'leaf'; leafId: string } | { type: 'split'; direction: string; ratio?: number; first: Split; second: Split };
type Tab = { id: string; customTitle?: string | null; generatedTitle?: string | null };
type Asleep = { paneKey: string; agent: string; providerSession?: { id?: string; cwd?: string }; updatedAt?: number };
type Book = { tabs: Map<string, Tab & { at: number }>; roots: Map<string, Split>; asleep: Asleep[]; bad: boolean };
/** 오르카가 적어 둔 탭과 나눔, 칸마다 마지막 대화. 읽지 못하면 비어 있다. 그래도 떠 있는 세션은 옮길 수 있다 */
function book(): Book {
  const path = join(sys.home, 'Library/Application Support/Orca/profiles/local-default/profile-state.db'), b: Book = { tabs: new Map(), roots: new Map(), asleep: [], bad: !existsSync(path) };
  if (b.bad) return b;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    for (const r of db.prepare("select part_key, payload from profile_state_document_parts where domain='workspaceSession' order by ordinal").all() as { part_key: string; payload: string }[]) {
      const [kind, id] = JSON.parse(r.part_key) as string[];
      if (kind === 'tabsByWorktree') for (const t of JSON.parse(r.payload) as Tab[]) b.tabs.set(t.id, { ...t, at: b.tabs.size });
      if (kind === 'terminalLayoutsByTabId') { const { root } = JSON.parse(r.payload) as { root?: Split }; if (root) b.roots.set(id, root); }
      if (kind === 'sleepingAgentSessionsByPaneKey') b.asleep.push(JSON.parse(r.payload) as Asleep);
    }
  } catch { b.bad = true; /* 오르카가 새 판에서 모양을 바꿨다 */ } finally { db?.close(); }
  return b;
}
/** 그 기록을 읽지 못하는가. 그러면 꺼져 있는 대화가 없는 것이 아니라 모르는 것이다 */
export const unread = (): boolean => book().bad;
const tabOf = (key: string) => key.split(':')[0];

/** 옮겨 올 수 있는 것: 오르카에 떠 있는 세션과, 탭은 있는데 꺼져 있는 대화 */
export async function theirs(lives: Live[]): Promise<Theirs[]> {
  const out = lives.filter((l) => !l.term), at = await panes(out.map((l) => l.pid)), b = book();
  const named = (key: string) => { const t = b.tabs.get(tabOf(key)); return { key, name: t?.customTitle?.trim() ?? '', title: t?.generatedTitle?.trim() ?? '' }; };
  const on: Theirs[] = out.flatMap((l) => { const x = at.get(l.pid); return x ? [{ ...named(x.key), term: x.term, pid: l.pid, sid: l.sid, folder: l.cwd, status: l.status, since: l.since }] : []; });
  const off = await Promise.all(b.asleep.flatMap((s) => {
    const { id = '', cwd = '' } = s.providerSession ?? {};
    // 그 칸에 다른 대화가 떠 있거나, 그 대화가 다른 데 떠 있으면 꺼진 것이 아니다
    return s.agent === 'claude' && id && cwd && b.tabs.has(tabOf(s.paneKey)) && !on.some((x) => x.key === s.paneKey) && !lives.some((l) => l.sid === id)
      ? [transcriptOf(id, cwd).then((path): Theirs => ({ ...named(s.paneKey), term: '', pid: 0, sid: id, folder: cwd, status: path ? 'off' : 'gone', since: s.updatedAt ?? 0 }))] : [];
  }));
  // 한 탭에 나눠 두신 칸은 보시던 차례(왼쪽 위부터)로 놓는다
  const leaves = (n?: Split): string[] => (!n ? [] : n.type === 'leaf' ? [n.leafId] : [...leaves(n.first), ...leaves(n.second)]);
  const order = (x: Theirs) => (b.tabs.get(tabOf(x.key))?.at ?? Infinity) * 100 + leaves(b.roots.get(tabOf(x.key))).indexOf(x.key.split(':')[1]);
  return [on, ...['off', 'gone'].map((s) => off.filter((x) => x.status === s))].flatMap((g) => g.toSorted((x, y) => order(x) - order(y)));
}

/** 오르카에서 한 탭에 나눠 두신 모양. 이미 옮겨 온 칸(moved: 칸 번호 → 우리 터미널)만 담는다 */
export function layoutOf(key: string, moved: Map<string, string>): Layout | null {
  const shape = (n: Split): Layout | null => {
    if (n.type === 'leaf') { const term = moved.get(`${tabOf(key)}:${n.leafId}`); return term ? { term } : null; }
    const a = shape(n.first), b = shape(n.second);
    // vertical 은 옆으로 나란히
    return a && b ? { dir: n.direction === 'vertical' ? 'row' : 'col', at: Math.min(0.94, Math.max(0.06, n.ratio ?? 0.5)), kids: [a, b] } : a ?? b;
  };
  const root = book().roots.get(tabOf(key));
  return root ? shape(root) : null;
}

/** 정품 자리를 그대로 부른다. 이 앱의 터미널에서 서버를 띄우면 PATH 에서는 대역(bin/orca)이 먼저 잡힌다 */
export const ORCA_CLI = '/Applications/Orca.app/Contents/Resources/bin/orca';
export const orca = async (...args: string[]) => JSON.parse(await sys.run(ORCA_CLI, [...args, '--json'])) as { ok?: boolean; result?: any };
/** 끄면 사라질 글이 그 화면에 있으면 옮기지 않을 까닭을, 없으면 '' 을 준다 */
export async function unsaid(term: string): Promise<string> {
  const t = (await orca('terminal', 'read', '--terminal', term, '--screen').catch(() => null))?.result?.terminal as { source?: string; tail?: string[]; draft?: string } | undefined;
  if (t?.source !== 'screen' || !t.tail) return '오르카 화면을 읽지 못해 쓰다 만 글이 있는지 모릅니다. 오르카를 켜 두고 다시 해 주세요';
  // 오르카는 입력 칸의 글을 화면에서 지우고 따로 준다. Claude 가 흐리게 띄운 추천 글도 섞이는데, 가를 길이 없다
  const p = prompt(t.tail.join('\n')), draft = t.draft?.trim() || p.draft;
  if (draft === null) return '입력 칸이 보이지 않습니다. 떠 있는 창이나 기록 보기를 닫고 다시 해 주세요';
  return draft ? `입력 칸에 글이 있습니다: 「${draft.slice(0, 40)}」. 옮기면 사라지니 먼저 보내거나 지워 주세요(흐린 글이면 Claude 가 띄운 추천입니다)` : p.stashed ? '치워 두신 글(⌃S)이 있습니다' : '';
}
/** 꺼져 있는 대화가 있던 칸의 터미널 번호. 그 칸에 셸이 살아 있으면 다른 일을 하고 계실 수 있어 '' 을 준다 */
export async function asleepAt(key: string): Promise<string> {
  const all = (await orca('terminal', 'list', '--limit', '1000').catch(() => null))?.result?.terminals as { handle: string; tabId: string; leafId: string; connected: boolean }[] | undefined;
  return all?.find((t) => `${t.tabId}:${t.leafId}` === key && !t.connected)?.handle ?? '';
}
/** 비어 있는 칸을 닫는다. 그대로 두면 오르카를 다시 켤 때 옮겨 온 대화를 거기서도 이어 띄운다 */
export const closeThere = async (term: string): Promise<boolean> => !!(await orca('terminal', 'close', '--terminal', term).catch(() => null))?.ok;

/** 오르카에서 연 세션을 오르카 화면에 띄운다. 열었는지 확인되지 않으면 false */
export async function openInOrca(pid: number): Promise<boolean> {
  const pane = (await panes([pid])).get(pid)?.key;
  if (!pane) return false;
  type Agent = { paneKey?: string; address?: string };
  const all = (await orca('worktree', 'ps', '--limit', '1000')).result as { worktrees?: { agents?: Agent[] }[] } | undefined;
  const address = all?.worktrees?.flatMap((w) => w.agents ?? []).find((a) => a.paneKey === pane)?.address;
  if (!address) return false;
  const r = await orca('terminal', 'switch', '--terminal', address);
  if (!r.ok || r.result?.focus?.navigated === false) return false;
  await sys.run('open', ['-a', 'Orca']);
  return true;
}

// worktree: git 작업 폴더 보기·만들기·지우기·이름과 메모
import { realpathSync } from 'node:fs';
import { sep } from 'node:path';
import type { DeskTerm } from '../desk.ts';
import { clean } from '../mail.ts';
import { create, holders, note, pick, remove, repoOf, repos, treeAt, trees, wouldLose, type Repo, type Tree } from '../trees.ts';
import { bad, count, Fail, folders, need, one, str, wrap, type Call, type Commands, type Kit } from './args.ts';

const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
const STATUS = ['todo', 'in-progress', 'in-review', 'completed'] as const;

export async function repoBy(k: Kit, sel: string | undefined, cwd: string): Promise<Repo> {
  if (!sel || sel === 'active' || sel === 'current') {
    const r = await repoOf(cwd);
    if (!r) throw new Fail('repo_not_found', `이 폴더는 git 저장소가 아닙니다: ${cwd}. --repo path:<경로> 로 고르십시오.`);
    return r;
  }
  const [, kind = '', v = sel] = /^(id|name|path):(.*)$/s.exec(sel) ?? [];
  if (kind === 'path' || (!kind && v.startsWith('/'))) {
    const r = await repoOf(v);
    if (!r) throw new Fail('repo_not_found', `git 저장소가 아닙니다: ${v}`);
    return r;
  }
  const hit = (await repos([...await folders(k), cwd])).filter((r) => r.id === v || r.name === v);
  if (hit.length !== 1) throw new Fail(hit.length ? 'selector_ambiguous' : 'repo_not_found', hit.length ? `여러 저장소가 맞습니다. path: 로 고르십시오: ${hit.map((r) => r.path).join(', ')}` : `그런 저장소가 없습니다: ${sel}`);
  return hit[0];
}

export function worktreeCommands(k: Kit): Commands {
  const { mail, room, crew } = k;
  /** 이 작업 폴더에 열려 있는 터미널. 안에 든 다른 작업 폴더의 것은 세지 않는다 */
  const inside = (t: Tree, all: Tree[], live: DeskTerm[]) => live.filter((x) => {
    const at = real(x.folder), holds = (p: string) => at === p || at.startsWith(p + sep);
    return holds(real(t.path)) && !all.some((o) => o.path.length > t.path.length && holds(real(o.path)));
  });
  const face = (t: Tree, all: Tree[], live: DeskTerm[]) => {
    const git = { path: t.path, head: t.head, branch: t.branch, isBare: t.bare, isMainWorktree: t.main };
    return {
      id: t.id, repoId: t.repo.id, projectId: t.repo.id, hostId: 'local', ...git, displayName: t.name, displayNameMode: t.named ? 'manual' : 'automatic', comment: t.comment,
      isArchived: false, lastActivityAt: Math.max(0, ...inside(t, all, live).map((x) => x.out)), workspaceStatus: t.status || 'todo', parentWorktreeId: t.parent || null, childWorktreeIds: all.filter((x) => x.parent === t.id).map((x) => x.id), git,
    };
  };
  const asText = (v: object) => Object.entries(v).map(([a, b]) => `${a}: ${typeof b === 'string' ? clean(b) : JSON.stringify(b)}`).join('\n');
  const single = async (c: Call, t: Tree) => {
    const all = await trees([], t.repo), now = all.find((x) => x.id === t.id) ?? t, worktree = { ...face(now, all, [...(await mail.live()).values()]), environment: { id: 'local', name: 'local' }, parent: all.find((x) => x.id === now.parent)?.path ?? null };
    return wrap(c.flags, { worktree }, asText(worktree));
  };
  const scan = async (c: Call) => {
    const repo = str(c.flags, 'repo'), live = [...(await mail.live()).values()], limit = count(c.flags, 'limit', 500);
    return { live, limit, all: await trees([...live.map((t) => t.folder), c.cwd], repo ? await repoBy(k, repo, c.cwd) : undefined) };
  };
  const chosen = (c: Call) => pick(need(c.flags, 'worktree'), c.cwd, []);

  return {
    'worktree list': {
      use: `[--repo <고르개>] [--limit <n>] [--json]
  ~/projects 와 ~/orca/workspaces 아래, 그리고 열려 있는 세션의 저장소에 딸린 git 작업 폴더를 모두 보여 줍니다.`,
      flags: ['repo', 'limit', 'include-remote', 'fresh'],
      run: async (c) => {
        const { all, live, limit } = await scan(c), worktrees = all.slice(0, limit).map((t) => face(t, all, live)), truncated = all.length > limit;
        return wrap(c.flags, { worktrees, hostScope: { hostIds: ['local'], omittedHostIds: [] }, totalCount: all.length, truncated },
          [...worktrees.map((w) => `${w.id}  ${w.branch}  ${w.path}\ndisplayName: ${clean(w.displayName)}\ncomment: ${clean(w.comment)}\n`), ...(truncated ? [`truncated: showing ${limit} of ${all.length}`] : [])].join('\n') || '작업 폴더가 없습니다.');
      },
    },

    'worktree ps': {
      use: `[--limit <n>] [--json]
  작업 폴더마다 열린 터미널과 세션의 상태를 보여 줍니다. 세션이 열린 것이 먼저 나옵니다.`,
      flags: ['repo', 'limit', 'include-remote', 'fresh', 'agent-wait'],
      run: async (c) => {
        const { all, live, limit } = await scan(c);
        const rows = await Promise.all(all.map((t) => ({ t, on: inside(t, all, live).sort((a, b) => b.out - a.out) })).sort((a, b) => Number(!!b.on.length) - Number(!!a.on.length) || (b.on[0]?.out ?? 0) - (a.on[0]?.out ?? 0)).slice(0, limit).map(async ({ t, on }) => {
          const agents = on.filter((x) => x.sid || crew.lastAt(x.id)).map((x) => { const r = room.row(x.id); return { paneKey: x.id, orcaSessionId: x.sid, state: stateOf(r?.state, r?.asks), agentType: x.sid ? 'claude' : crew.lastAt(x.id)!.agent, displayName: x.title, lastAssistantMessage: r?.line ?? null, stateStartedAt: r?.since ?? 0 }; });
          const f = face(t, all, live);
          return {
            workspaceKind: 'git', worktreeId: t.id, repoId: t.repo.id, hostId: 'local', repo: t.repo.name, path: t.path, branch: t.branch, isArchived: false, isMainWorktree: t.main, parentWorktreeId: f.parentWorktreeId, childWorktreeIds: f.childWorktreeIds,
            displayName: t.name, workspaceStatus: f.workspaceStatus, lastActivityAt: f.lastActivityAt, comment: t.comment, isActive: on.some((x) => x.id === c.from), unread: false, liveTerminalCount: on.length, hasAttachedPty: on.length > 0,
            lastOutputAt: on[0]?.out ?? null, preview: on[0] ? await room.text(on[0].id, 6) : '', status: agents.find((a) => a.state !== 'done')?.state ?? (on.length ? 'active' : 'inactive'), agents,
          };
        }));
        return wrap(c.flags, { worktrees: rows, totalCount: all.length, truncated: all.length > limit },
          rows.map((w) => `${w.repo} ${w.branch}  live:${w.liveTerminalCount}  pty:${w.hasAttachedPty ? 'yes' : 'no'}  unread:no  status:${w.status}\n${w.path}${w.agents.map((a) => `\n  ${a.paneKey}  ${a.state}  ${clean(a.displayName)}`).join('')}`).join('\n\n') || '작업 폴더가 없습니다.');
      },
    },

    'worktree show': { use: `--worktree <고르개> [--json]\n  고르개: active · current · path:<경로> · branch:<브랜치> · name:<이름> · id:<번호>`, flags: ['worktree'], pos: 'worktree', run: async (c) => single(c, await chosen(c)) },
    'worktree current': {
      use: `[--json]`, flags: [],
      run: async (c) => {
        const t = await treeAt(c.cwd);
        if (!t) throw new Fail('selector_not_found', `이 폴더는 git 작업 폴더가 아닙니다: ${c.cwd}`);
        return single(c, t);
      },
    },

    'worktree create': {
      once: true,
      use: `--name <이름> [--repo <고르개>] [--base-branch <커밋>] [--branch <브랜치>] [--comment <글>] [--parent-worktree <고르개> | --no-parent] [--json]
  ~/orca/workspaces/<저장소>/<이름> 에 새 브랜치로 만듭니다. 이미 있는 이름이면 -2, -3 을 붙입니다. 세션을 함께 띄우려면 만든 뒤 orca agent launch 를 쓰십시오.`,
      flags: ['name', 'repo', 'base-branch', 'branch', 'comment', 'parent-worktree', 'no-parent', 'display-name'],
      run: async (c) => {
        const f = c.flags, name = need(f, 'name'), repo = await repoBy(k, str(f, 'repo'), c.cwd), here = await treeAt(c.cwd), up = str(f, 'parent-worktree');
        const parent = f['no-parent'] ? undefined : up ? await pick(up, c.cwd, []) : here && !here.main && here.repo.id === repo.id ? here : undefined;
        const t = await create(repo, { name, base: str(f, 'base-branch'), branch: str(f, 'branch'), comment: str(f, 'comment'), parent: parent?.id });
        if (str(f, 'display-name')) note(t.path, { name: str(f, 'display-name') });
        return single(c, t);
      },
    },

    'worktree set': {
      use: `--worktree <고르개> [--display-name <이름>] [--comment <글>] [--workspace-status <${STATUS.join('|')}>] [--json]
  빈 값을 주면 지웁니다. 이름과 메모는 ADE 만 알고, git 은 건드리지 않습니다.`,
      flags: ['worktree', 'display-name', 'comment', 'workspace-status', 'parent-worktree', 'no-parent'],
      run: async (c) => {
        const f = c.flags, t = await chosen(c), patch: Parameters<typeof note>[1] = {};
        if (f['display-name'] !== undefined) patch.name = clean(String(f['display-name'])).trim();
        if (f.comment !== undefined) patch.comment = clean(String(f.comment));
        if (f['workspace-status'] !== undefined) patch.status = f['workspace-status'] === '' ? '' : one(f, 'workspace-status', STATUS, 'todo');
        if (f['no-parent']) patch.parent = ''; else if (str(f, 'parent-worktree')) patch.parent = (await pick(need(f, 'parent-worktree'), c.cwd, [])).id;
        if (patch.parent === t.id) throw bad('자기 자신을 위 작업 폴더로 둘 수 없습니다.');
        if (!Object.keys(patch).length) throw bad('바꿀 것이 없습니다. --display-name, --comment, --workspace-status 가운데 하나를 쓰십시오.');
        note(t.path, patch);
        return single(c, t);
      },
    },

    'worktree rm': {
      use: `--worktree <고르개> [--delete-branch] [--json]
  커밋하지 않은 변경, 끝나지 않은 git 일(rebase·merge 등), 여기에만 있는 무시된 파일(.env 등), 안에 든 다른 저장소, 열린 터미널이나 이 폴더에서 일하는 프로세스가 있으면 지우지 않습니다. 브랜치는 남깁니다. --delete-branch 는 이미 합쳐진 브랜치만 지웁니다. --force 는 받지 않습니다.`,
      flags: ['worktree', 'force', 'delete-branch', 'run-hooks'], pos: 'worktree',
      run: async (c) => {
        if (c.flags.force) throw new Fail('force_not_allowed', '--force 는 받지 않습니다. 커밋하지 않은 일이 사라지지 않게 은석님이 막아 두신 것입니다. 변경을 커밋하거나 치운 뒤 --force 없이 하십시오.');
        if (/^(active|current)$/.test(need(c.flags, 'worktree'))) throw bad('지울 작업 폴더는 path: 나 id: 로 분명히 적으십시오.');
        const t = await chosen(c), all = await trees([], t.repo);
        // 서버가 막 켜졌으면 목록이 비어 있다. 새로 읽은 다음에 센다
        if (!await room.sure()) throw new Fail('worktree_busy', '지우지 않았습니다: 세션 목록을 읽지 못해 쓰는 중인지 모릅니다.');
        const on = inside(t, all, [...(await mail.live()).values()]);
        if (on.length) throw new Fail('worktree_busy', `지우지 않았습니다: 여기에 열린 터미널이 ${on.length}개 있습니다(${on.slice(0, 3).map((x) => x.id).join(', ')}).`);
        const why = await wouldLose(t);
        if (why) throw new Fail(t.main ? 'worktree_is_main' : 'worktree_dirty', `지우지 않았습니다: ${why}.`);
        // 쓰는 프로세스는 맨 나중에 본다. 살핀 것과 지우는 것 사이에 다른 일을 넣지 않는다
        const held = await holders(t).catch(() => null);
        if (held === null) throw new Fail('worktree_busy', '지우지 않았습니다: 이 맥의 프로세스를 읽지 못해 쓰는 중인지 모릅니다. 잠시 뒤 다시 하십시오.');
        if (held) throw new Fail('worktree_busy', `지우지 않았습니다: 이 폴더에서 일하는 프로세스가 있습니다(${held}). 끝내거나 다른 폴더로 옮긴 뒤 다시 하십시오.`);
        const done = await remove(t, !!c.flags['delete-branch']);
        const said = { kept: `브랜치 ${t.branch.replace('refs/heads/', '')} 는 남겼습니다${c.flags['delete-branch'] ? '(아직 합쳐지지 않아 지우지 않았습니다)' : ''}.`, deleted: '합쳐진 브랜치도 지웠습니다.', none: '' }[done.branch];
        return wrap(c.flags, { removed: true, worktreeId: t.id, path: t.path, branch: t.branch, branchState: done.branch }, `지웠습니다: ${t.path}\n${said}`.trim());
      },
    },
  };
}
/** 정품이 쓰는 네 상태로 */
export const stateOf = (s = '', asks = 0): 'working' | 'blocked' | 'waiting' | 'done' => (s === 'window' ? 'blocked' : asks ? 'waiting' : s === 'working' || s === 'background' || s === 'starting' || s === 'program' ? 'working' : 'done');

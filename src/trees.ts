// git 작업 폴더(worktree). git 이 정본이고, 여기서 따로 적는 것은 붙인 이름과 메모뿐이다(trees.json).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { sys } from './live.ts';
import { keep, readState } from './state.ts';

export type Repo = { id: string; path: string; name: string };
export type Tree = { id: string; repo: Repo; path: string; head: string; /** 떨어져 있으면 '' */ branch: string; bare: boolean; main: boolean; name: string; named: boolean; comment: string; status: string; parent: string };
type Note = { name?: string; comment?: string; status?: string; parent?: string };

/** 글을 남기는 명령은 오래 걸릴 수 있다(큰 저장소를 꺼내거나 지울 때). 묻는 창에 멈추지 않게 한다 */
export const git = (cwd: string, ...args: string[]) => new Promise<string>((ok, no) => {
  execFile('/usr/bin/git', ['-C', cwd, ...args], { timeout: 10 * 60_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } }, (e, out, err) => (e ? no(new Error(err.trim() || e.message)) : ok(out)));
});
const quiet = (cwd: string, ...args: string[]) => git(cwd, ...args).then((s) => s.trim(), () => '');
const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + sep);

const notes = () => readState<Record<string, Note>>('trees.json', {});
export function note(path: string, patch: Note): void {
  const all = notes(), n = { ...all[path], ...patch };
  for (const k of Object.keys(n) as (keyof Note)[]) if (!n[k]) delete n[k];
  if (Object.keys(n).length) all[path] = n; else delete all[path];
  keep('trees.json', all);
}

const repoAt = (path: string): Repo => ({ id: createHash('sha256').update(path).digest('hex').slice(0, 12), path, name: basename(path) });
/** 이 폴더가 든 저장소의 본디 자리. 저장소가 아니면 null */
export async function repoOf(folder: string): Promise<Repo | null> {
  if (folder.startsWith('/Volumes/') || !existsSync(folder)) return null;
  const dir = await quiet(folder, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  return dir ? repoAt(real(basename(dir) === '.git' ? dirname(dir) : dir)) : null;
}
/** 아는 저장소: 열려 있는 세션의 폴더와, ~/projects · ~/orca/workspaces 아래 두 겹까지 */
export async function repos(folders: string[]): Promise<Repo[]> {
  const found = new Set<string>(), sub = (d: string) => { try { return readdirSync(d, { withFileTypes: true }).filter((x) => x.isDirectory() && !x.name.startsWith('.') && x.name !== 'node_modules').map((x) => join(d, x.name)); } catch { return []; } };
  const main = (d: string) => { try { return statSync(join(d, '.git')).isDirectory(); } catch { return false; } };
  for (const root of [join(sys.home, 'projects'), home()]) for (const d of sub(root)) for (const x of [d, ...(main(d) ? [] : sub(d))]) if (main(x)) found.add(real(x));
  for (const r of await Promise.all([...new Set(folders)].map(repoOf))) if (r) found.add(r.path);
  return [...found].sort().map(repoAt);
}

export async function treesOf(repo: Repo, all = notes()): Promise<Tree[]> {
  // 지워진 자리(prunable)는 git 에 이름만 남은 것이다
  return (await quiet(repo.path, 'worktree', 'list', '--porcelain')).split('\n\n').filter((b) => b.startsWith('worktree ') && !/^prunable/m.test(b)).map((b, i) => {
    const of = (k: string) => new RegExp(`^${k} (.*)$`, 'm').exec(b)?.[1] ?? '', path = of('worktree'), branch = of('branch'), n = all[path] ?? {};
    return { id: `${repo.id}::${path}`, repo, path, head: of('HEAD'), branch, bare: /^bare$/m.test(b), main: i === 0, name: n.name ?? (branch.replace('refs/heads/', '') || basename(path)), named: !!n.name, comment: n.comment ?? '', status: n.status ?? '', parent: n.parent ?? '' };
  });
}
export async function trees(folders: string[], only?: Repo): Promise<Tree[]> {
  const rs = only ? [only] : await repos(folders), all = notes(), out: Tree[] = [];
  // 한꺼번에 백 개를 띄우면 맥이 버벅인다
  for (let i = 0; i < rs.length; i += 12) out.push(...(await Promise.all(rs.slice(i, i + 12).map((r) => treesOf(r, all)))).flat());
  return out;
}

export class NoTree extends Error { code: string; constructor(code: string, m: string) { super(m); this.code = code; } }
/** 이 폴더를 담은 작업 폴더 */
export async function treeAt(folder: string): Promise<Tree | null> {
  const repo = await repoOf(folder), at = real(folder);
  return repo ? (await treesOf(repo)).filter((t) => inside(at, real(t.path))).sort((a, b) => b.path.length - a.path.length)[0] ?? null : null;
}
/** 정품과 같은 고르개: active·current, path:, branch:, name:, id: */
export async function pick(sel: string, cwd: string, folders: string[]): Promise<Tree> {
  const [, kind = '', v = sel] = /^(id|name|branch|path):(.*)$/s.exec(sel) ?? [], none = (m: string) => new NoTree('selector_not_found', m);
  if (!kind && (sel === 'active' || sel === 'current')) {
    const t = await treeAt(cwd);
    if (!t) throw none(`이 폴더는 git 작업 폴더가 아닙니다: ${cwd}`);
    return t;
  }
  if (kind === 'path' || (!kind && isAbsolute(sel))) {
    const t = await treeAt(resolve(cwd, v));
    if (!t || real(resolve(cwd, v)) !== real(t.path)) throw none(`git 작업 폴더의 맨 위가 아닙니다: ${v}`);
    return t;
  }
  const hit = (await trees([...folders, cwd])).filter((t) => (kind === 'id' ? t.id === v : kind === 'branch' ? t.branch === `refs/heads/${v.replace(/^refs\/heads\//, '')}` : kind === 'name' ? t.name === v : t.id === v || t.name === v));
  if (!hit.length) throw none(`그런 작업 폴더가 없습니다: ${sel}`);
  if (hit.length > 1) throw new NoTree('selector_ambiguous', `여러 작업 폴더가 맞습니다. path: 로 고르십시오: ${hit.slice(0, 5).map((t) => t.path).join(', ')}`);
  return hit[0];
}

/** 새 작업 폴더를 두는 자리. 정품이 쓰던 곳을 이어받는다. 이미 여기에 진짜 저장소들이 있고, 매일 도는 디스크 청소도 이 자리를 본다 */
export const home = () => join(sys.home, 'orca', 'workspaces');
/** 갈라져 나올 자리. 로컬 기본 브랜치가 원격보다 앞서 있으면(아직 안 올린 커밋) 로컬을 쓴다 */
async function baseOf(repo: Repo): Promise<string> {
  const far = await quiet(repo.path, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'), near = far.replace(/^origin\//, '');
  if (!far) return 'HEAD';
  const has = await quiet(repo.path, 'rev-parse', '--verify', '--quiet', `refs/heads/${near}`);
  return has && await git(repo.path, 'merge-base', '--is-ancestor', far, near).then(() => true, () => false) ? near : far;
}
export async function create(repo: Repo, o: { name: string; base?: string; branch?: string; comment?: string; parent?: string }): Promise<Tree> {
  const name = o.name.trim().replace(/\s+/g, '-');
  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,80}$/u.test(name) || name.includes('..')) throw new NoTree('invalid_argument', `작업 폴더 이름으로 쓸 수 없습니다: ${o.name}`);
  const want = o.branch ?? name, base = o.base || await baseOf(repo), at = join(home(), repo.name);
  if (!await quiet(repo.path, 'check-ref-format', '--branch', want)) throw new NoTree('invalid_argument', `브랜치 이름으로 쓸 수 없습니다: ${want}`);
  if (!await quiet(repo.path, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${base}^{commit}`)) throw new NoTree('invalid_argument', `갈라져 나올 커밋을 찾지 못했습니다: ${base}`);
  await mkdir(at, { recursive: true });
  for (let i = 1; i < 100; i++) {
    const tail = i > 1 ? `-${i}` : '', path = join(at, name + tail);
    if (existsSync(path) || await quiet(repo.path, 'rev-parse', '--verify', '--quiet', `refs/heads/${want}${tail}`)) continue;
    await git(repo.path, 'worktree', 'add', '-b', want + tail, path, base);
    note(path, { comment: o.comment, parent: o.parent, ...(name + tail === want + tail ? {} : { name: name + tail }) });
    return (await treesOf(repo)).find((t) => real(t.path) === real(path))!;
  }
  throw new NoTree('invalid_argument', `같은 이름이 너무 많습니다: ${name}`);
}

/** 지우면 잃는 것. 없으면 '' */
export async function wouldLose(t: Tree): Promise<string> {
  if (t.main) return '저장소의 본디 폴더라 지울 수 없습니다';
  // 읽지 못하면 깨끗한지 모른다. 그대로 오류가 되게 둔다
  const dirty = (await git(t.path, 'status', '--porcelain', '--untracked-files=normal')).split('\n').filter(Boolean);
  if (dirty.length) return `커밋하지 않은 변경이 ${dirty.length}개 있습니다(${dirty.slice(0, 3).map((l) => l.slice(3)).join(', ')}${dirty.length > 3 ? ' …' : ''}). 커밋하거나 치운 뒤 다시 하십시오`;
  if (!t.branch && !(await git(t.path, 'for-each-ref', '--count=1', '--contains', 'HEAD')).trim()) return '어느 브랜치에도 없는 커밋이 여기에만 있습니다. 브랜치를 만들어 둔 뒤 다시 하십시오';
  return '';
}
/** 지운다. 억지로 지우는 길(--force)은 두지 않는다. 브랜치는 남기고, 시키면 합쳐진 것만 지운다 */
export async function remove(t: Tree, branch: boolean): Promise<{ branch: 'kept' | 'deleted' | 'none' }> {
  await git(t.repo.path, 'worktree', 'remove', t.path);
  note(t.path, { name: '', comment: '', status: '', parent: '' });
  const b = t.branch.replace('refs/heads/', '');
  if (!b) return { branch: 'none' };
  return { branch: branch && await git(t.repo.path, 'branch', '-d', b).then(() => true, () => false) ? 'deleted' : 'kept' };
}

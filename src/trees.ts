// git 작업 폴더(worktree). git 이 정본이고, 여기서 따로 적는 것은 붙인 이름과 메모뿐이다(trees.json).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, readlink, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { live, sys } from './live.ts';
import { mask } from './mask.ts';
import { keep, readState } from './state.ts';

export type Repo = { id: string; path: string; name: string };
export type Tree = { id: string; repo: Repo; path: string; head: string; /** 떨어져 있으면 '' */ branch: string; bare: boolean; main: boolean; /** 잠가 둔 까닭. 잠그지 않았으면 null */ locked: string | null; name: string; named: boolean; comment: string; status: string; parent: string };
type Note = { name?: string; comment?: string; status?: string; parent?: string };

/** 글을 남기는 명령은 오래 걸릴 수 있다(큰 저장소를 꺼내거나 지울 때). 묻는 창에 멈추지 않게 한다 */
export const git = (cwd: string, ...args: string[]) => new Promise<string>((ok, no) => {
  // 저장소 설정의 core.fsmonitor 는 그 저장소가 고른 프로그램을 돌리고 감시 프로세스를 남긴다
  execFile('/usr/bin/git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '-C', cwd, ...args], { timeout: 10 * 60_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } }, (e, out, err) => (e ? no(Object.assign(new Error(err.trim() || e.message), { code: e.code })) : ok(out)));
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
    return { id: `${repo.id}::${path}`, repo, path, head: of('HEAD'), branch, bare: /^bare$/m.test(b), main: i === 0, locked: /^locked ?(.*)$/m.exec(b)?.[1] ?? null, name: n.name ?? (branch.replace('refs/heads/', '') || basename(path)), named: !!n.name, comment: n.comment ?? '', status: n.status ?? '', parent: n.parent ?? '' };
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

/** 바깥 도구의 자리와 살피는 데 쓰는 시간, 섞인 이름의 폴더에서 훑는 항목 수. 시험에서 바꿔 끼운다 */
export const tools = { find: '/usr/bin/find', lsof: '/usr/sbin/lsof', ms: 60_000, seen: 200_000 };
const output = (cmd: string, args: string[]) => new Promise<string>((ok, no) => {
  // 일부만 읽은 것은 못 읽은 것이다. 끝난 코드가 0 이 아니면 받은 글을 쓰지 않는다
  execFile(cmd, args, { cwd: '/', timeout: tools.ms, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }, (e, out) => (e ? no(e) : ok(out)));
});
const some = (names: string[]) => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ' …' : ''}`;

/** 안에 든 것 가운데 함께 사라지면 안 되는 저장소. git 은 무시하는 자리에 든 것은 말없이 지운다 */
async function nested(t: Tree): Promise<string> {
  const at = real(t.path), other = (await treesOf(t.repo)).find((o) => real(o.path) !== at && inside(real(o.path), at));
  if (other) return `안에 다른 작업 폴더가 있습니다(${other.path}). 그것부터 지운 뒤 다시 하십시오`;
  // 받지 않은 하위 모듈 자리에 든 파일은 status 에도 무시된 목록에도 나오지 않는다
  for (const line of (await git(t.path, 'ls-files', '--stage', '-z')).split('\0')) {
    if (!line.startsWith('160000 ')) continue;
    const sub = join(at, line.slice(line.indexOf('\t') + 1));
    if ((await readdir(sub).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return []; throw e; })).length) return `하위 모듈이 있어 지울 수 없습니다(${sub}). 안의 일을 올렸는지 보신 뒤 직접 치우고 다시 하십시오`;
  }
  // 어느 폴더도 건너뛰지 않는다. node_modules 나 빌드 폴더 안에서도 저장소를 만들어 일할 수 있고, find 는 빠르다
  const found = await output(tools.find, [at, '-mindepth', '2', '-name', '.git', '-print0', '-prune']).catch(() => null);
  if (found === null) return '안을 다 살피지 못해(시간 초과 또는 읽을 수 없는 폴더) 다른 저장소가 있는지 모릅니다. 읽을 수 있게 한 뒤 다시 하십시오';
  // terraform init 이 받아 둔 모듈은 저장소째 받은 것이라도 다시 받으면 된다
  const first = found.split('\0').find((p) => p && !p.includes('/.terraform/modules/'));
  return first ? `안에 다른 저장소가 있습니다(${dirname(first)}). 밖으로 옮기거나 직접 치운 뒤 다시 하십시오` : '';
}

const UNFINISHED = { 'rebase-merge': 'rebase', 'rebase-apply': 'rebase', MERGE_HEAD: 'merge', CHERRY_PICK_HEAD: 'cherry-pick', REVERT_HEAD: 'revert', BISECT_LOG: 'bisect', sequencer: 'cherry-pick 또는 revert' };
/** 끝나지 않은 git 일. 그 상태(rebase 의 autostash 같은 것)는 작업 폴더의 git 폴더에만 있어 함께 사라진다 */
async function unfinished(t: Tree): Promise<string> {
  const dir = (await git(t.path, 'rev-parse', '--absolute-git-dir')).trim();
  if (existsSync(join(dir, 'rebase-apply', 'applying'))) return 'am';
  return Object.entries(UNFINISHED).find(([file]) => existsSync(join(dir, file)))?.[1] ?? '';
}

/** 가려 둔(skip-worktree·assume-unchanged) 파일 가운데 실제로 고친 것. status 는 이것을 말하지 않는다 */
async function hidden(t: Tree): Promise<string[]> {
  const out: string[] = [];
  for (const line of (await git(t.path, 'ls-files', '-v', '--stage', '-z')).split('\0')) {
    const [, tag, mode, sha, path] = /^(\S) (\d+) ([0-9a-f]+) \d\t([\s\S]*)$/.exec(line) ?? [];
    // 소문자는 assume-unchanged, S 는 skip-worktree
    if (!path || mode === '160000' || (tag !== 'S' && tag === tag.toUpperCase())) continue;
    const file = join(t.path, path), info = await lstat(file).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
    // 꺼내 두지 않은 파일(sparse-checkout)은 지워도 잃는 것이 없다
    if (!info) continue;
    let now = '';
    if (info.isSymbolicLink()) {
      const to = await readlink(file);
      now = createHash(sha.length === 40 ? 'sha1' : 'sha256').update(`blob ${Buffer.byteLength(to)}\0${to}`).digest('hex');
    } else if (info.isFile()) now = (await git(t.path, 'hash-object', '--', path)).trim();
    if (now !== sha) out.push(path);
  }
  return out;
}

// 다시 만들 수 있는 것을 가리는 목록과, 무시된 파일을 본디 폴더의 사본과 견주는 방식은
// 정품(MIT, patches/LICENSE-orca.txt)의 regenerable-local-paths.ts·worktree-at-risk-local-files.ts 에서 옮겨 줄였다
// 도구만 쓰는 이름은 통째로 넘긴다. 그 안에는 남의 꾸러미가 넣은 열쇠·문서 예시가 많아 훑지 않는다
const REBUILT = new Set(['node_modules', 'bower_components', '.pnpm-store', '.yarn', '.next', '.nuxt', '.svelte-kit', '.angular', '.expo', '.output', '.vite', '.turbo', '.parcel-cache', '.cache', 'target', '.gradle', '.dart_tool', 'Pods', '_build', '.terraform', 'DerivedData', '.build', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.nyc_output', 'playwright-report']);
// 사람이 파일을 넣어 두기도 하는 이름은 안을 훑어, 다시 만들 수 있다고 아는 것만 넘긴다
const MIXED = new Set(['dist', 'build', 'out', 'vendor', 'coverage', 'test-results']);
const KEY = /^\.env|\.env$|^id_(?:rsa|dsa|ecdsa|ed25519)|^\.(?:npmrc|netrc|pgpass)$|(?:^|[-_.])(?:credentials?|secrets?|service[-_]?account|client[-_]?secret).*\.(?:json|ya?ml|toml|ini|txt)$|\.(?:pem|key|p8|p12|pfx|jks|keystore|kdbx?|mobileprovision|provisionprofile|ppk|ovpn)$/i;
/** 이름만으로는 열쇠인지 모르는 것(번역문의 auth.json, 디자인의 token.json, 이름을 바꿔 넣은 열쇠)은 안을 본다 */
const OPENED = /\.(?:json|ya?ml|txt)$/i;
/** 꾸러미가 넣어 둔 예시와 공개 인증서 묶음 */
const SAMPLE = /^\.env\..*(?:example|sample|dist)$|^cacert\.pem$/;
/** 시험 도구가 test-results 에 스스로 적는 이름. 이 밖의 것은 사람이 모아 둔 증거일 수 있다 */
const TESTED = /^(?:\.last-run\.json|trace\.zip|error-context\.md|test-(?:failed|finished)-\d+\.png|video(?:-\d+)?\.webm|(?:results|junit)\.(?:json|xml)|TEST-[\w.$-]+\.xml)$/;
/** 화면 견주기 그림. 사람도 이렇게 이름 짓기에, 도구가 실패를 적은 폴더에서만 도구의 것으로 본다 */
const SHOT = /^[\w-]+-(?:actual|expected|diff|previous)\.png$/, FAILED = /^(?:trace\.zip|error-context\.md|test-failed-\d+\.png)$/;
/** 도구만 쓰는 꼴(뒤의 것은 istanbul). 이것이 있어야 빌드가 낸 폴더로 본다 */
const MADE = /\.(?:map|d\.[cm]?ts|class|o|dex|py[co])$|(?:^|\/)(?:lcov\.info|clover\.xml|cobertura-coverage\.xml|coverage-final\.json|block-navigation\.js)$/;
/** 번들러가 해시를 붙인 이름인가(index-C3Ow5GDi.js, main.3f2a9c1b.js, chunk-XJ3ZK2QH.js). 사람이 지은 이름(check-OPS-1234.js, summary-Q4Report.js, run-20261228b.js)은 글자의 갈래가 이만큼 섞이지 않는다 */
const hashed = (name: string): boolean => {
  const h = /[-.](\w{8,20})\.(?:[cm]?js|css|woff2?)$/.exec(name)?.[1] ?? '';
  return /^(?!(?:19|20)\d{6})(?=[a-f]*\d)(?=\d*[a-f])[\da-f]+$/.test(h) || (h.length === 8 && ((h.match(/[a-z]+|[A-Z]+|\d+/g)?.length ?? 0) > 4 || /^(?=\w*\d[A-Z])[A-Z2-7]+$/.test(h)));
};
/** 빌드도 내고 사람도 만드는 것. 빌드가 낸 폴더일 때만 넘긴다. 빌드가 내지 않는 문서·영상·압축은 넣지 않는다 */
const SIDE = /\.(?:[cm]?js|css|html?|json|txt|xml|webmanifest|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|wasm|node|a|so|dylib|dll)$/i;
const REMADE = ['.DS_Store', 'Thumbs.db', 'desktop.ini', '.eslintcache', 'next-env.d.ts', '.flutter-plugins', '.flutter-plugins-dependencies', 'Generated.xcconfig', 'flutter_export_environment.sh'];
// .omc 는 기록(state·logs)만 넘긴다. 계획·인계·메모는 사람이 읽는 것이다
const rebuilt = (rel: string, dir: boolean) => (dir ? REBUILT.has(basename(rel)) || /(^|\/)\.omc\/(state|logs)$/.test(rel) : REMADE.includes(basename(rel)) || /\.(pyc|pyo|tsbuildinfo|log)$/.test(rel));
const MOST_FILES = 5_000, CHUNK = 1024 * 1024;

/** 두 파일의 앞 size 바이트가 같은가. 큰 파일을 메모리에 통째로 올리지 않는다. 시간이 다 되면 null */
async function same(a: string, b: string, size: number, end: number): Promise<boolean | null> {
  const x = await open(a), y = await open(b).catch(async (e) => { await x.close(); throw e; });
  try {
    const p = Buffer.alloc(Math.min(size, CHUNK)), q = Buffer.alloc(p.length);
    for (let at = 0; at < size;) {
      if (Date.now() > end) return null;
      const n = (await x.read(p, 0, p.length, at)).bytesRead;
      if (!n || (await y.read(q, 0, n, at)).bytesRead !== n || !p.subarray(0, n).equals(q.subarray(0, n))) return false;
      at += n;
    }
    return true;
  } finally { await x.close(); await y.close(); }
}

/** 폴더 자체가 무시된 것인가. 도구가 만들며 안에 「*」 를 적어 둔 폴더(.venv·.mypy_cache)도 그렇게 본다 */
async function whole(tree: string, rel: string): Promise<boolean> {
  if (/^\*$/m.test(await readFile(join(tree, rel, '.gitignore'), 'utf8').catch(() => ''))) return true;
  // 1 은 「무시되지 않음」이고, 그 밖은 모르는 것이다
  return git(tree, 'check-ignore', '-q', '--', rel).then(() => true, (e: { code?: unknown }) => { if (e.code === 1) return false; throw e; });
}
/** 글 안에 비밀값이 있는가. 너무 크면 있다고 본다 */
const keyed = async (file: string): Promise<boolean> => { if ((await stat(file)).size > CHUNK) return true; const s = await readFile(file, 'utf8'); return mask(s) !== s; };

/** 지우면 되찾을 수 없는 무시된 파일. unsure 는 다 견주지 못한 것 */
async function ignored(t: Tree): Promise<{ lost: string[]; unsure: string }> {
  const at = real(t.path), end = Date.now() + tools.ms, lost: string[] = [];
  let left = MOST_FILES, seen = tools.seen, unsure = '';
  const see = async (rel: string): Promise<void> => {
    if (lost.length > 3 || unsure) return;
    if (--left < 0 || Date.now() > end) { unsure = rel; return; }
    try {
      const mine = join(at, rel), info = await lstat(mine);
      // 심볼릭 링크는 지워도 가리키는 곳이 남는다
      if (info.isDirectory()) {
        for (const x of await readdir(mine, { withFileTypes: true })) await enter(join(rel, x.name), x.isDirectory());
        return;
      }
      if (!info.isFile()) return;
      const theirs = await realpath(join(t.repo.path, rel)).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return ''; throw e; });
      // 본디 폴더의 것이 이 안을 가리키는 링크면 사본이 아니다
      if (!theirs || inside(theirs, at)) return void lost.push(rel);
      const other = await stat(theirs);
      if (!other.isFile() || other.size !== info.size) return void lost.push(rel);
      const equal = await same(mine, theirs, info.size, end);
      if (equal === null) unsure = rel; else if (!equal) lost.push(rel);
    } catch { unsure = rel; }
  };
  /** 다시 만들 수 있는 것인가. 이름이 도구의 것이라도 폴더가 통째로 무시된 것이 아니면(*.csv 만 무시하는 저장소의 data/target) 사람이 만든 폴더일 수 있다 */
  const skip = async (rel: string, dir: boolean): Promise<boolean> => rebuilt(rel, dir) && (!dir || await whole(t.path, rel));
  const enter = async (rel: string, dir: boolean): Promise<void> => {
    if (await skip(rel, dir)) return;
    return dir && (MIXED.has(basename(rel)) || rebuilt(rel, dir)) ? sift(rel) : see(rel);
  };
  /** 섞인 이름의 폴더는 다시 만들 수 있다고 아는 것만 넘기고 나머지를 견준다 */
  const sift = async (top: string): Promise<void> => {
    const kept: string[] = [], name = basename(top);
    // 꾸러미 관리자(composer·go)가 받은 것은 다시 받으면 된다. 열쇠만 본다
    const got = name === 'vendor' && ['autoload.php', 'modules.txt'].some((f) => existsSync(join(at, top, f)));
    let made = false;
    const into = async (dir: string): Promise<void> => {
      try {
        const all = await readdir(join(at, dir), { withFileTypes: true }), failed = all.some((x) => FAILED.test(x.name));
        for (const x of all) {
          if (lost.length > 3 || unsure) return;
          const rel = join(dir, x.name);
          if (--seen < 0 || Date.now() > end) unsure = dir;
          else if (x.isDirectory()) { if (x.name === '_next') made = true; if (!await skip(rel, true)) await into(rel); }
          else if (KEY.test(x.name)) { if (!got || !SAMPLE.test(x.name)) await see(rel); }
          else if (got || rebuilt(rel, false) || (name === 'test-results' && (TESTED.test(x.name) || (failed && SHOT.test(x.name))))) continue;
          // 빌드는 이름에 한글이나 빈칸을 쓰지 않는다
          else if (/[^!-~]/.test(x.name)) await see(rel);
          else if (MADE.test(rel) || hashed(x.name)) made = true;
          // dist·build 의 js 는 표식이 없어도 컴파일한 것이다. out 에는 손으로 쓴 스크립트도 둔다
          else if (/^(?:dist|build)$/.test(name) && /\.(?:[cm]?js|css)$/.test(x.name)) continue;
          else if (SIDE.test(x.name)) kept.push(rel);
          else await see(rel);
        }
      } catch { unsure = dir; }
    };
    await into(top);
    for (const rel of kept) if (!made || (OPENED.test(rel) && await keyed(join(at, rel)))) await see(rel);
  };
  // git 은 무시된 파일만 든 폴더도 폴더로 댄다. 추적되는 build/ 안의 .env 는 낱개로 나오므로 위 폴더 이름으로 넘기지 않는다
  const rows = (await git(t.path, 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory', '--no-empty-directory')).split('\0').filter(Boolean);
  // .env 를 먼저 말한다
  const env = (p: string) => Number(!/(^|\/)\.env[^/]*\/?$/.test(p));
  for (const p of rows.sort((a, b) => env(a) - env(b))) await enter(p.replace(/\/$/, ''), p.endsWith('/'));
  return { lost, unsure };
}

/** HEAD 의 기록(「커밋 한 일」, 옛것부터)에서, 떨어진 채로 있다가 떠난 커밋 */
function departed(log: string[]): string[] {
  const out: string[] = [], did = log.map((l) => l.slice(l.indexOf(' ') + 1));
  let off = false;
  for (const [i, x] of did.entries()) {
    const [, from, to] = /^checkout: moving from (\S+) to (\S+)$/.exec(x) ?? [];
    if (to) {
      if (/^[\da-f]{40,64}$/.test(from)) out.push(from);
      // 「git checkout --detach」 는 「to HEAD」 라고만 적힌다
      off = /^(?:HEAD\b.*|[\da-f]{7,64}|origin\/.+)$/.test(to);
    } else if (off && i) {
      // 떨어진 채로 「git rebase <위> <브랜치>」 나 「git checkout --orphan」 으로 떠나면 checkout 이라 적히지 않는다. 브랜치로 돌아오지 않은 rebase 는 떠난 것이 아니라 다시 쓴 것이다
      const next = did.slice(i + 1).find((d) => /^(?:checkout|rebase(?: \((?:start|finish|abort)\))?): /.test(d)) ?? '';
      if (/^(?:commit \(initial\)|rebase): /.test(x) || (x.startsWith('rebase (start): ') && /^rebase \((?:finish|abort)\): returning to refs\/heads\//.test(next))) { out.push(log[i - 1].split(' ')[0]); off = false; }
    }
  }
  return out;
}
/** 이 작업 폴더만 붙들고 있는 커밋. HEAD 의 기록과 bisect·worktree·rewritten 아래 ref 는 폴더와 함께 사라진다 */
async function stray(t: Tree): Promise<string> {
  const mine = ['refs/bisect', 'refs/worktree', 'refs/rewritten'], tips = t.branch ? [] : ['HEAD'];
  for (const l of (await git(t.path, 'for-each-ref', '--format=%(objecttype) %(objectname) %(refname)', ...mine)).split('\n').filter(Boolean)) {
    const [type, sha, ref] = l.split(' ');
    if (type !== 'commit') return `커밋이 아닌 것을 붙든 ref 가 여기에만 있습니다(${ref}). 다른 이름으로 옮기거나 지운 뒤 다시 하십시오`;
    tips.push(sha);
  }
  // 떨어진 HEAD 를 떠난 자리만 본다. amend·rebase 가 남긴 옛 커밋까지 세면 거의 모든 폴더가 걸린다
  const left = departed((await git(t.path, 'log', '-g', '--format=%H %gs', 'HEAD', '--')).split('\n').filter(Boolean).reverse());
  // 브랜치에 담았다가 그 브랜치에서 다시 쓴 것은 브랜치의 기록에 남아 있어, 폴더를 지워도 되찾는다
  const held = left.length ? new Set((await git(t.path, 'log', '-g', '--branches', '--format=%H', '--')).split('\n')) : null;
  tips.push(...left.filter((sha) => !held!.has(sha)));
  if (!tips.length) return '';
  const only = (await git(t.path, 'rev-list', '--topo-order', '--max-count=1', '--ignore-missing', ...new Set(tips), '--not', ...mine.map((r) => `--exclude=${r}/*`), '--glob=refs/*')).trim();
  return only && `어느 브랜치에도 없는 커밋이 여기에만 있습니다(${only.slice(0, 10)}). git branch <이름> ${only.slice(0, 10)} 로 브랜치를 만들어 둔 뒤 다시 하십시오`;
}

/** 지우면 잃는 것. 없으면 '' */
export async function wouldLose(t: Tree): Promise<string> {
  if (t.main) return '저장소의 본디 폴더라 지울 수 없습니다';
  if (t.locked !== null) return `누가 잠가 둔 작업 폴더입니다${t.locked && `(${t.locked})`}. 잠근 까닭이 끝났는지 보신 뒤 git worktree unlock 으로 푸십시오`;
  const within = await nested(t);
  if (within) return within;
  const going = await unfinished(t);
  if (going) return `끝나지 않은 git 일이 있습니다(${going}). 마치거나 그만둔 뒤 다시 하십시오`;
  // 읽지 못하면 깨끗한지 모른다. 그대로 오류가 되게 둔다
  const dirty = (await git(t.path, 'status', '--porcelain', '--untracked-files=normal')).split('\n').filter(Boolean);
  if (dirty.length) return `커밋하지 않은 변경이 ${dirty.length}개 있습니다(${some(dirty.map((l) => l.slice(3)))}). 커밋하거나 치운 뒤 다시 하십시오`;
  const veiled = await hidden(t);
  if (veiled.length) return `git 이 보지 않게 가려 둔 파일에 고친 것이 있습니다(${some(veiled)}). 가림을 풀고 커밋하거나 되돌린 뒤 다시 하십시오`;
  const { lost, unsure } = await ignored(t);
  if (lost.length) return `git 이 무시하는 파일 가운데 여기에만 있는 것이 있습니다(${some(lost)}). 필요한 것은 옮기고 나머지는 치운 뒤 다시 하십시오`;
  if (unsure) return `git 이 무시하는 파일을 다 견주지 못했습니다(${unsure} 에서 멈춤). 그 폴더를 옮기거나 치운 뒤 다시 하십시오`;
  return stray(t);
}
/** 이 폴더나 그 아래를 현재 폴더로 쓰는 프로세스와 Claude. 없으면 ''. 읽지 못하면 던진다 */
export async function holders(t: Tree): Promise<string> {
  const at = real(t.path), within = (p: string) => inside(real(p).normalize('NFC'), at.normalize('NFC'));
  // +c0 은 명령 이름을 자르지 않게 한다
  const out = await output(tools.lsof, ['+c0', '-a', '-d', 'cwd', '-u', String(process.getuid!()), '-Fpcn']);
  // 우리 자신이 빠졌으면 다 읽은 것이 아니다
  if (!out.split('\n').includes(`p${process.pid}`)) throw new Error('lsof 의 답이 모자랍니다');
  const found = new Map<number, string>();
  let pid = 0, name = '';
  for (const l of out.split('\n')) {
    if (l[0] === 'p') pid = Number(l.slice(1));
    else if (l[0] === 'c') name = l.slice(1);
    else if (l[0] === 'n' && within(l.slice(1))) found.set(pid, name);
  }
  // 등록부 폴더가 아예 없으면 Claude 를 쓴 적이 없는 것이다
  const claudes = await live(new Map()).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return []; throw e; });
  for (const c of claudes) if (within(c.cwd)) found.set(c.pid, 'Claude');
  return some([...found].map(([p, n]) => `${n} pid ${p}`));
}
/** 지운다. 억지로 지우는 길(--force)은 두지 않는다. 브랜치는 남기고, 시키면 합쳐진 것만 지운다 */
export async function remove(t: Tree, branch: boolean): Promise<{ branch: 'kept' | 'deleted' | 'none' }> {
  await git(t.repo.path, 'worktree', 'remove', t.path);
  note(t.path, { name: '', comment: '', status: '', parent: '' });
  const b = t.branch.replace('refs/heads/', '');
  if (!b) return { branch: 'none' };
  return { branch: branch && await git(t.repo.path, 'branch', '-d', b).then(() => true, () => false) ? 'deleted' : 'kept' };
}

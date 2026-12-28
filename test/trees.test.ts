// 작업 폴더 지우기: 되돌릴 수 없으므로 잃는 것이 있거나 모르면 남긴다. 저장소도 프로세스도 진짜이고 모두 임시 폴더다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { git, repo, stage } from './room.ts';

const IGNORE = '.env\nlocal.db\n.worktrees/\nvendor-src/\nnode_modules/\ndist/\nnotes/\n*.log\n';
async function shop(t: TestContext) {
  const s = await stage(t), main = repo(join(s.dir, 'projects', 'shop'));
  writeFileSync(join(main, '.gitignore'), IGNORE);
  git(main, 'add', '.');
  git(main, 'commit', '-qm', 'ignore');
  const mk = async (name: string): Promise<string> => (await s.ok(['worktree', 'create', '--name', name, '--repo', `path:${main}`])).worktree.path;
  const rm = (p: string) => s.json(['worktree', 'rm', '--worktree', `path:${p}`]);
  /** 지우지 않았고, 까닭에 want 가 들어 있다 */
  const kept = async (p: string, want: RegExp, code = 'worktree_dirty') => {
    const r = await rm(p);
    assert.ok(existsSync(p), `지워졌습니다: ${p}`);
    assert.equal(r.error?.code, code, r.error?.message);
    assert.match(r.error.message, want);
    return r.error.message as string;
  };
  const gone = async (p: string) => { const r = await rm(p); assert.ok(r.ok, r.error?.message); assert.equal(existsSync(p), false); };
  const put = (p: string, text: string) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, text); };
  return { ...s, main, mk, rm, kept, gone, put };
}

test('T1: 안에 다른 작업 폴더가 있으면 남긴다', async (t) => {
  const s = await shop(t), w = await s.mk('outer'), inner = join(w, '.worktrees', 'inner');
  git(w, 'worktree', 'add', '-q', '-b', 'inner', inner);
  s.put(join(inner, 'new.txt'), '커밋 안 한 일');
  await s.kept(w, /다른 작업 폴더.*inner/);
  assert.ok(existsSync(join(inner, 'new.txt')));
});

test('T1: 무시된 자리의 독립 저장소, 다른 저장소의 작업 폴더가 있으면 남긴다(node_modules 안도)', async (t) => {
  const s = await shop(t);
  const a = await s.mk('embed');
  repo(join(a, 'vendor-src'));
  await s.kept(a, /저장소.*vendor-src/);
  const b = await s.mk('linked'), other = repo(join(s.dir, 'projects', 'other'));
  git(other, 'worktree', 'add', '-q', '-b', 'x', join(b, 'notes', 'x'));
  await s.kept(b, /저장소.*notes\/x/);
  const c = await s.mk('deep');
  repo(join(c, 'node_modules', 'pkg'));
  await s.kept(c, /node_modules\/pkg/);
});

test('terraform 이 받아 둔 모듈만 있으면 지운다. 잠가 둔 작업 폴더는 까닭을 말하고 남긴다', async (t) => {
  const s = await shop(t), a = await s.mk('tf'), b = await s.mk('held');
  writeFileSync(join(s.main, '.git/info/exclude'), '.terraform/\n');
  repo(join(a, '.terraform', 'modules', 'vpc'));
  await s.gone(a);
  git(s.main, 'worktree', 'lock', '--reason', '배포 중', b);
  await s.kept(b, /잠가 둔 작업 폴더입니다\(배포 중\)/);
  git(s.main, 'worktree', 'unlock', b);
  s.put(join(b, '새 문서.txt'), 'x');
  await s.kept(b, /새 문서\.txt/);
});

test('T1: 다 보지 못하면 남긴다', async (t) => {
  const s = await shop(t), w = await s.mk('locked-dir'), shut = join(w, 'node_modules', 'shut');
  mkdirSync(shut, { recursive: true });
  chmodSync(shut, 0o000);
  t.after(() => chmodSync(shut, 0o755));
  await s.kept(w, /다 살피지 못/);
});

test('T1: 하위 모듈은 남긴다. 받지 않은 하위 모듈 자리에 든 파일도 남긴다', async (t) => {
  const s = await shop(t), sub = repo(join(s.dir, 'projects', 'sub'));
  const a = await s.mk('withsub');
  git(a, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'sub');
  git(a, 'commit', '-qm', 'sub');
  await s.kept(a, /하위 모듈/);
  const b = await s.mk('bare-gitlink');
  git(b, 'update-index', '--add', '--cacheinfo', `160000,${git(sub, 'rev-parse', 'HEAD')},mod`);
  git(b, 'commit', '-qm', 'gitlink');
  s.put(join(b, 'mod', 'only-here.txt'), 'x');
  await s.kept(b, /하위 모듈/);
});

/** 그 폴더를 현재 폴더로 둔 진짜 프로세스 */
async function sitting(t: TestContext, from: string, to: string) {
  const p = spawn('/bin/sh', ['-c', 'cd "$1" && echo ok && exec /bin/sleep 60', 'sh', to], { cwd: from });
  t.after(() => p.kill('SIGKILL'));
  await new Promise((ok) => p.stdout.once('data', ok));
  return p;
}

test('T2: 다른 데서 연 셸이 cd 로 들어가 일하는 폴더는 남기고 누가 붙드는지 말한다. 끝나면 지운다', async (t) => {
  const s = await shop(t), w = await s.mk('한글 이름 공백'), deep = join(w, '하위 폴더');
  mkdirSync(deep);
  const p = await sitting(t, s.dir, deep);
  await s.kept(w, new RegExp(`sleep.*${p.pid}.*다른 폴더로 옮긴 뒤`, 's'), 'worktree_busy');
  const done = new Promise((ok) => p.on('exit', ok));
  p.kill('SIGKILL');
  await done;
  const own = await s.json(['worktree', 'rm', '--worktree', `path:${w}`], { cwd: w });
  assert.equal(own.error?.code, 'worktree_busy', '부른 셸이 그 안에 있어도 남긴다');
  await s.gone(w);
});

test('T2: Claude 등록부가 그 폴더라고 하면 남긴다', async (t) => {
  const s = await shop(t), w = await s.mk('other-claude'), p = await sitting(t, s.dir, s.dir);
  s.put(join(s.dir, '.claude/sessions', `${p.pid}.json`), JSON.stringify({ pid: p.pid, sessionId: 'x1', cwd: w, status: 'busy', entrypoint: 'cli' }));
  await s.kept(w, new RegExp(`Claude.*${p.pid}`, 's'), 'worktree_busy');
});

test('T2: 프로세스를 읽지 못하면 남긴다', async (t) => {
  const s = await shop(t), w = await s.mk('blind'), { tools } = await import('../src/trees.ts') as { tools?: { lsof: string } };
  assert.ok(tools, '바꿔 끼울 자리가 없습니다');
  const was = tools.lsof;
  t.after(() => { tools.lsof = was; });
  for (const bad of ['/usr/bin/false', '/usr/bin/true', join(s.dir, 'none')]) {
    tools.lsof = bad;
    await s.kept(w, /쓰는 중인지 모릅니다/, 'worktree_busy');
  }
});

test('T3: 다시 만들 수 없는 무시된 파일은 이름을 대고 남긴다. 내용은 찍지 않는다', async (t) => {
  const s = await shop(t), a = await s.mk('envonly');
  s.put(join(a, '.env'), 'ONLY_HERE=zzsecret');
  s.put(join(a, 'local.db'), 'data');
  const said = await s.kept(a, /\.env.*local\.db/s);
  assert.ok(!said.includes('zzsecret'));
  const b = await s.mk('dir');
  s.put(join(b, 'notes', 'deep', 'memo.txt'), '여기에만');
  await s.kept(b, /notes/);
  const c = await s.mk('looped');
  s.put(join(c, '.env'), 'X=1');
  symlinkSync(join(c, '.env'), join(s.main, '.env'));
  await s.kept(c, /\.env/);
});

test('T3: 다시 만들 수 있는 것과 본디 폴더에 같은 사본이 있는 것만 있으면 지운다', async (t) => {
  const s = await shop(t), w = await s.mk('clean');
  s.put(join(w, 'node_modules', 'm', 'i.js'), 'x');
  s.put(join(w, 'dist', 'a.js'), 'x');
  s.put(join(w, 'run.log'), 'x');
  for (const p of [s.main, w]) { s.put(join(p, '.env'), 'SAME=1'); s.put(join(p, 'notes', 'n.txt'), 'same'); }
  symlinkSync(join(s.main, '.env'), join(w, 'local.db'));
  await s.gone(w);
});

test('T3: skip-worktree·assume-unchanged 로 가린 수정이 있으면 남기고, 가리기만 했으면 지운다', async (t) => {
  const s = await shop(t);
  for (const flag of ['--skip-worktree', '--assume-unchanged']) {
    const w = await s.mk(flag.slice(2));
    git(w, 'update-index', flag, 'a.txt');
    writeFileSync(join(w, 'a.txt'), '숨은 변경\n');
    await s.kept(w, /가려 둔.*a\.txt/s);
    writeFileSync(join(w, 'a.txt'), 'a\n');
    await s.gone(w);
  }
});

test('T4: 목록을 새로 읽은 뒤에 열린 터미널을 센다', async (t) => {
  const s = await shop(t), w = await s.mk('just-booted');
  s.room.sure = async () => { s.terms[1].folder = w; return true; };
  await s.kept(w, /열린 터미널/, 'worktree_busy');
});

test('T5: 저장소 설정의 core.fsmonitor 프로그램을 돌리지 않는다', async (t) => {
  const s = await shop(t), w = await s.mk('monitored'), mark = join(s.dir, 'ran'), hook = join(s.dir, 'hook.sh');
  writeFileSync(hook, `#!/bin/sh\ntouch '${mark}'\n`, { mode: 0o755 });
  git(s.main, 'config', 'core.fsmonitor', hook);
  await s.ok(['worktree', 'list']);
  await s.gone(w);
  assert.equal(existsSync(mark), false);
});

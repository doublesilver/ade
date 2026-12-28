// 작업 폴더 지우기: 되돌릴 수 없으므로 잃는 것이 있거나 모르면 남긴다. 저장소도 프로세스도 진짜이고 모두 임시 폴더다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, closeSync, existsSync, ftruncateSync, mkdirSync, openSync, rmSync, symlinkSync, writeFileSync, writeSync } from 'node:fs';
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

/** 작업 폴더에 커밋 하나를 쌓고 그 번호를 준다 */
function commit(w: string, name: string, text = name) {
  mkdirSync(join(w, name, '..'), { recursive: true });
  writeFileSync(join(w, name), text);
  git(w, 'add', '-f', name);
  git(w, 'commit', '-qm', name);
  return git(w, 'rev-parse', 'HEAD');
}
/** 멈추라고 일부러 실패시키는 git 명령 */
const stops = (w: string, ...args: string[]) => assert.throws(() => git(w, ...args));
/** a.txt 가 서로 다르게 바뀐 옆 브랜치를 만든다 */
function fork(w: string, side: string) {
  const here = git(w, 'branch', '--show-current');
  git(w, 'checkout', '-q', '-b', side);
  commit(w, 'a.txt', `${side}\n`);
  git(w, 'checkout', '-q', here);
  commit(w, 'a.txt', `${here}\n`);
}
/** 충돌을 HEAD 쪽으로 풀어 status 가 깨끗해지게 한다 */
const ours = (w: string) => { git(w, 'checkout', '-q', 'HEAD', '--', 'a.txt'); assert.equal(git(w, 'status', '--porcelain'), ''); };

test('T6: 끝나지 않은 git 일이 있으면 무엇인지 말하고 남긴다', async (t) => {
  const s = await shop(t);
  const a = await s.mk('rebasing');
  commit(a, 'one');
  writeFileSync(join(a, 'a.txt'), '커밋 안 한 일\n');
  stops(a, 'rebase', '--autostash', '--exec', 'false', 'HEAD~1');
  assert.equal(git(a, 'status', '--porcelain'), '', '넣어 둔 일은 status 에 없다');
  await s.kept(a, /끝나지 않은.*rebase/);

  const cases: [string, RegExp, (w: string) => void][] = [
    ['merging', /끝나지 않은.*merge/, (w) => { fork(w, 'm2'); stops(w, 'merge', 'm2'); ours(w); }],
    ['picking', /끝나지 않은.*cherry-pick/, (w) => { fork(w, 'c2'); stops(w, 'cherry-pick', 'c2'); ours(w); }],
    ['reverting', /끝나지 않은.*revert/, (w) => { commit(w, 'a.txt', '1\n'); commit(w, 'a.txt', '2\n'); stops(w, 'revert', '--no-edit', 'HEAD~1'); ours(w); }],
    ['bisecting', /끝나지 않은.*bisect/, (w) => { git(w, 'bisect', 'start'); }],
    ['applying', /끝나지 않은.*am\b/, (w) => {
      fork(w, 'p2');
      const patch = join(s.dir, 'p.patch');
      writeFileSync(patch, git(w, 'format-patch', '-1', 'p2', '--stdout') + '\n');
      stops(w, 'am', patch);
    }],
    ['sequencing', /끝나지 않은.*cherry-pick/, (w) => {
      fork(w, 's2');
      git(w, 'checkout', '-q', 's2');
      commit(w, 'two');
      git(w, 'checkout', '-q', 'sequencing');
      stops(w, 'cherry-pick', 's2~1', 's2');
      // 첫 것을 손수 커밋하면 CHERRY_PICK_HEAD 는 없고 남은 차례만 있다
      writeFileSync(join(w, 'a.txt'), 'done\n');
      git(w, 'commit', '-qam', 'by hand');
    }],
  ];
  for (const [name, want, make] of cases) {
    const w = await s.mk(name);
    make(w);
    await s.kept(w, want);
  }
});

test('T7: 작업 폴더와 함께 사라지는 ref 만 가리키는 커밋은 남긴다', async (t) => {
  const s = await shop(t);
  for (const ref of ['refs/worktree/keep', 'refs/bisect/bad', 'refs/rewritten/x']) {
    const w = await s.mk(ref.split('/')[1]);
    git(w, 'checkout', '-q', '--detach');
    git(w, 'update-ref', ref, commit(w, 'only-here'));
    await s.kept(w, /어느 브랜치에도 없는 커밋/);
    git(w, 'branch', `saved-${ref.split('/')[1]}`);
    await s.gone(w);
  }
});

test('T8: 추적되는 build/·vendor/ 안에 낱개로 무시된 파일은 남긴다. 통째로 무시된 폴더는 넘긴다', async (t) => {
  const s = await shop(t);
  for (const dir of ['build', 'vendor', 'node_modules']) {
    const w = await s.mk(dir);
    commit(w, `${dir}/tracked.sh`);
    s.put(join(w, dir, '.env'), 'ONLY=1');
    await s.kept(w, new RegExp(`${dir}/\\.env`));
  }
  const w = await s.mk('inner');
  commit(w, 'build/make.sh');
  s.put(join(w, 'build', 'run.log'), 'x');
  s.put(join(w, 'build', 'dist', 'a.js'), 'x');
  await s.gone(w);
});

test('T8: 도구의 이름을 가진 폴더라도 폴더째 무시된 것이 아니면 안의 파일을 본다', async (t) => {
  const s = await shop(t);
  writeFileSync(join(s.main, '.git/info/exclude'), '*.csv\nout/\n');
  for (const [i, file] of ['data/target/customers.csv', 'target/.env', '.cache/.env', 'venv/.env', 'work/.next/a/.env'].entries()) {
    const w = await s.mk(`named${i}`);
    s.put(join(w, file), '여기에만');
    await s.kept(w, new RegExp(file.replaceAll('.', '\\.')));
  }
  // 도구가 만들며 스스로 무시하게 해 둔 폴더와, 무시된 폴더 안의 것은 넘긴다
  const w = await s.mk('selfmade');
  for (const [file, text] of [['.venv/.gitignore', '*\n'], ['.venv/lib/x.py', 'x'], ['py/.mypy_cache/.gitignore', '# Automatically created by mypy\n*\n'], ['py/.mypy_cache/a.json', '{}'], ['out/node_modules/p/.env', 'x'], ['out/a.js.map', '{}']]) s.put(join(w, file), text);
  await s.gone(w);
});

test('T9: 통째로 무시된 out·build·dist·vendor·coverage 안에 다시 만들 수 없는 파일이 있으면 남긴다', async (t) => {
  const s = await shop(t);
  writeFileSync(join(s.main, '.git/info/exclude'), 'out/\nbuild/\nvendor/\ncoverage/\ntarget/\n.venv/\n.next/\nPods/\n');
  const cases = ['out/계약서.hwpx', 'build/a/b/release.JKS', 'vendor/.env.production', 'coverage/손님.csv', 'dist/shop.sqlite3', 'notes/build/견적.pdf', 'out/dist/key.p8'];
  for (const [i, file] of cases.entries()) {
    const w = await s.mk(`mixed${i}`);
    s.put(join(w, file), '여기에만');
    const top = file.split('/');
    await s.kept(w, new RegExp(top.join('/').replaceAll('.', '\\.')));
  }
  const w = await s.mk('toolonly');
  for (const file of ['node_modules/p/key.pem', 'target/a.db', '.venv/cacert.pem', '.next/cache/a.sql', 'Pods/d.pdf', 'out/node_modules/p/x.pem', 'out/app.js', 'out/app.js.map', 'build/main.o']) s.put(join(w, file), 'x');
  for (const p of [s.main, w]) s.put(join(p, 'out', 'same.pdf'), 'same');
  await s.gone(w);
});

test('T9: 빌드가 낸 것이 없는 out·test-results 는 사람이 모아 둔 폴더로 보고, 도구가 낸 것뿐이면 넘긴다', async (t) => {
  const s = await shop(t);
  writeFileSync(join(s.main, '.git/info/exclude'), 'out/\nvendor/\ntest-results/\nplaywright-report/\n');
  for (const [i, file] of ['out/보고.md', 'out/a/사진.png', 'dist/녹화.mov', 'out/자료.json', 'test-results/결제-증거.png', 'test-results/메모/본 것.md'].entries()) {
    const w = await s.mk(`kept${i}`);
    s.put(join(w, file), '여기에만');
    await s.kept(w, new RegExp(file.replaceAll('.', '\\.')));
  }
  const w = await s.mk('made');
  for (const file of ['out/index.html', 'out/_next/a.js', 'out/logo.png', 'test-results/.last-run.json', 'test-results/pay-chromium/test-failed-1.png', 'test-results/pay-chromium/trace.zip', 'test-results/pay-chromium/video.webm', 'test-results/pay-chromium/home-actual.png', 'playwright-report/index.html', 'vendor/autoload.php', 'vendor/composer/ca-bundle/res/cacert.pem', 'vendor/x/schema.sql']) s.put(join(w, file), 'x');
  await s.gone(w);
});

/** 지우지 않고 판정만 묻는다. files 만 있는 폴더로 만든 뒤 본다 */
async function judge(s: Awaited<ReturnType<typeof shop>>, w: string, files: string[]): Promise<string> {
  const { treeAt, wouldLose } = await import('../src/trees.ts');
  for (const d of ['out', 'build', 'dist', 'vendor', 'coverage', 'test-results']) rmSync(join(w, d), { recursive: true, force: true });
  for (const f of files) s.put(join(w, f), f);
  return wouldLose((await treeAt(w))!);
}
const MIXED = 'out/\nbuild/\nvendor/\ncoverage/\ntest-results/\n';

test('T12: 무엇인지 모르는 파일은 빌드가 낸 것 옆에 있어도 남긴다', async (t) => {
  const s = await shop(t), w = await s.mk('unknown');
  writeFileSync(join(s.main, '.git/info/exclude'), MIXED);
  const names = ['id_rsa', 'id_ed25519', 'prod.env', 'x.pfx', 'x.kdbx', 'x.mobileprovision', 'service-account.json', 'dump.tar', 'a.7z', 'a.tar.bz2', 'a.zst', 'a.dump', 'a.bak', 'a.patch', 'a.diff', 'a.yaml', 'a.toml', 'a.sh', 'a.ipynb', 'a.parquet', 'a.tsv', 'a.psd', 'a.numbers', 'a.pages', 'a.drawio', 'a.har', 'a.eml', 'a.mkv', '메모', '보고서.html', '정리 1.png', 'report.md', 'demo.mov', 'src.zip', 'signed.dmg'];
  for (let i = 0; i < names.length; i += 3) for (const top of ['out', 'dist']) {
    const some = names.slice(i, i + 3), said = await judge(s, w, [`${top}/index.html`, `${top}/app.js`, `${top}/app.js.map`, ...some.map((n) => `${top}/${n}`)]);
    for (const n of some) assert.ok(said.includes(`${top}/${n}`), `${top}/${n}: ${said || '지울 수 있음'}`);
  }
  mkdirSync(join(w, 'out'), { recursive: true });
  git(s.dir, 'init', '-q', '--bare', join(w, 'out', 'repo.git'));
  await s.kept(w, /out\/repo\.git/);
});

test('T12: 손으로 쓴 소스와 캐시 폴더는 빌드의 증거가 아니다. 옆의 보고서도 남긴다', async (t) => {
  const s = await shop(t), w = await s.mk('byhand');
  writeFileSync(join(s.main, '.git/info/exclude'), MIXED);
  for (const ext of ['py', 'go', 'rs', 'rb', 'ts', 'tsx', 'java', 'kt', 'swift', 'c', 'cpp', 'h', 'php', 'mjs']) assert.match(await judge(s, w, [`out/fix.${ext}`]), new RegExp(`out/fix\\.${ext}`));
  for (const [files, want] of [
    [['out/analyze.py', 'out/report.md'], ['out/analyze.py', 'out/report.md']],
    [['out/report.html', 'out/style.css'], ['out/report.html', 'out/style.css']],
    [['out/report.md', 'out/.cache/x'], ['out/report.md']],
    [['out/shot.png', 'out/node_modules/a/i.js'], ['out/shot.png']],
    [['dist/report.html', 'dist/style.css', 'dist/run.js'], ['dist/report.html']],
  ]) {
    const said = await judge(s, w, files);
    for (const f of want) assert.ok(said.includes(f), `${f}: ${said || '지울 수 있음'}`);
  }
});

test('T12: 사람이 지은 이름은 번들러의 해시로 보지 않는다', async (t) => {
  const s = await shop(t), w = await s.mk('named');
  writeFileSync(join(s.main, '.git/info/exclude'), MIXED);
  for (const js of ['check-OPS-1234.js', 'fix-PICK-123.js', 'fix-PICK1234.js', 'summary-Q4Report.js', 'run-20261228.js', 'run-20261228b.js', 'assets/chart-overview.js', 'assets/chart-overview.css']) {
    const said = await judge(s, w, [`out/${js}`, 'out/report.html', 'out/shot.png']);
    for (const f of [js, 'report.html', 'shot.png']) assert.ok(said.includes(`out/${f}`), `${js} 옆의 ${f}: ${said || '지울 수 있음'}`);
  }
});

test('T12: 흔한 빌드 산출물뿐이면 여전히 지울 수 있다', async (t) => {
  const s = await shop(t), w = await s.mk('built');
  writeFileSync(join(s.main, '.git/info/exclude'), MIXED);
  for (const files of [
    ['dist/a.js', 'dist/b.cjs', 'dist/c.css'],
    ['dist/a.js', 'dist/a.d.ts', 'dist/a.js.map', 'dist/data.json', 'dist/a.tsbuildinfo'],
    ['out/index.html', 'out/index.txt', 'out/favicon.ico', 'out/logo.svg', 'out/sitemap.xml', 'out/_next/static/chunks/a.js', 'out/_next/static/media/a.woff2'],
    ['dist/index.html', 'dist/manifest.webmanifest', 'dist/logo.png', 'dist/assets/index-BdJxkQab.js', 'dist/assets/index-C3Ow5GDi.css'],
    ['out/main/index.js', 'out/preload/pos.cjs', 'out/main/chunks/src-C3Ow5GDi.js', 'out/renderer/index.html'],
    ['build/index.html', 'build/static/js/main.3f2a1b4c.js', 'build/static/js/main.3f2a1b4c.js.LICENSE.txt', 'build/static/media/a.png'],
    ['out/index.html', 'out/chunk-XJ3ZK2QH.js', 'out/logo.png'],
    ['build/A.class', 'build/main.o', 'build/.DS_Store', 'build/run.log'],
    ['coverage/lcov.info', 'coverage/clover.xml', 'coverage/coverage-final.json', 'coverage/lcov-report/index.html', 'coverage/lcov-report/base.css', 'coverage/lcov-report/block-navigation.js', 'coverage/lcov-report/favicon.png'],
  ]) assert.equal(await judge(s, w, files), '', files.join(' '));
});

test('T13: test-results 에서는 시험 도구가 스스로 쓰는 이름만 넘긴다', async (t) => {
  const s = await shop(t), w = await s.mk('evidence');
  writeFileSync(join(s.main, '.git/info/exclude'), MIXED);
  for (const file of ['결과정리.html', 'qa.json', 'summary.xml', 'ev/login-diff.png', 'ev/home-actual.png']) {
    const said = await judge(s, w, ['test-results/.last-run.json', 'test-results/pay/error-context.md', `test-results/${file}`]);
    assert.ok(said.includes(`test-results/${file}`), `${file}: ${said || '지울 수 있음'}`);
  }
  assert.equal(await judge(s, w, ['.last-run.json', 'junit.xml', 'results.json', 'pay/error-context.md', 'pay/home-actual.png', 'pay/home-expected.png', 'pay/home-diff.png', 'pay/test-failed-1.png', 'pay/trace.zip', 'pay/video-1.webm'].map((f) => `test-results/${f}`)), '');
});

test('T14: composer·go 가 받은 vendor 안에서도 .env 와 열쇠는 남긴다', async (t) => {
  const s = await shop(t), w = await s.mk('vendored');
  writeFileSync(join(s.main, '.git/info/exclude'), MIXED);
  for (const [mark, file] of [['autoload.php', 'vendor/.env'], ['autoload.php', 'vendor/acme/pay/prod.env'], ['modules.txt', 'vendor/deep/a/b/id_rsa'], ['modules.txt', 'vendor/x/release.p12']]) {
    const said = await judge(s, w, [`vendor/${mark}`, 'vendor/x/a.go', file]);
    assert.ok(said.includes(file), `${file}: ${said || '지울 수 있음'}`);
  }
  assert.equal(await judge(s, w, ['vendor/autoload.php', 'vendor/composer/ca-bundle/res/cacert.pem', 'vendor/a/b/.env.example', 'vendor/a/b/README.md', 'vendor/a/b/x.php']), '');
});

test('T14: 빌드가 낸 것 사이에 섞인 열쇠는 이름 앞에 무엇이 붙었든 남기고, 이름으로 모르면 안을 본다', async (t) => {
  const s = await shop(t), w = await s.mk('keys');
  writeFileSync(join(s.main, '.git/info/exclude'), MIXED);
  for (const name of ['gcp-service-account.json', 'prod-credentials.json', 'client_secret_1.json', 'db-secrets.txt']) for (const [top, mark] of [['dist', 'a.js.map'], ['vendor', 'autoload.php']]) {
    const said = await judge(s, w, [`${top}/${mark}`, `${top}/x/${name}`]);
    assert.ok(said.includes(`${top}/x/${name}`), `${top}/${name}: ${said || '지울 수 있음'}`);
  }
  const { treeAt, wouldLose } = await import('../src/trees.ts');
  for (const [name, text, kept] of [
    ['token.json', JSON.stringify({ ['refresh_' + 'token']: 'fake-refresh-value-7788' }), true], ['app.json', JSON.stringify({ db: { ['pass' + 'word']: 'fake7788!' } }), true],
    ['auth.json', JSON.stringify({ login: '로그인', title: '계정 만들기' }), false], ['tokens.json', JSON.stringify({ color: { blue: '#0055ff' } }), false],
  ] as const) {
    await judge(s, w, ['dist/a.js.map']);
    s.put(join(w, 'dist', name), text);
    assert.equal((await wouldLose((await treeAt(w))!)).includes(`dist/${name}`), kept, name);
  }
});

test('T15: 떨어진 HEAD 에 쌓고 떠난 커밋은 남긴다. 브랜치에 담으면 지운다', async (t) => {
  const s = await shop(t);
  for (const [name, ...leave] of [['left', 'checkout', '-q', '--detach', 'main'], ['switched', 'switch', '-q', '-c', 'other', 'main']]) {
    const w = await s.mk(name);
    git(w, 'checkout', '-q', '--detach');
    const sha = commit(w, 'only-here');
    git(w, ...leave);
    await s.kept(w, new RegExp(`어느 브랜치에도 없는 커밋.*${sha.slice(0, 10)}`));
    git(w, 'branch', `saved-${name}`, sha);
    await s.gone(w);
  }
});

test('T15: 떨어진 HEAD 에 쌓은 커밋을 rebase 나 --orphan 으로 떠나도 남긴다. 다시 쓴 것뿐이면 지운다', async (t) => {
  const s = await shop(t);
  for (const [name, up, leave] of [['moved', false, (w: string) => git(w, 'rebase', '-q', 'main', 'moved')], ['ahead', true, (w: string) => git(w, 'rebase', '-q', 'main', 'ahead')], ['orphan', false, (w: string) => { git(w, 'checkout', '-q', '--orphan', 'fresh'); git(w, 'commit', '-qm', 'first'); }]] as const) {
    const w = await s.mk(name);
    git(w, 'checkout', '-q', '--detach');
    const sha = commit(w, `only-${name}`);
    if (up) git(s.main, 'commit', '-q', '--allow-empty', '-m', 'up');
    leave(w);
    await s.kept(w, new RegExp(`어느 브랜치에도 없는 커밋.*${sha.slice(0, 10)}`));
    git(w, 'branch', `saved-${name}`, sha);
    await s.gone(w);
  }
  // 떨어진 채로 다시 쓴 뒤 브랜치에 담았고, 그 브랜치도 rebase 했다
  const w = await s.mk('again');
  git(w, 'checkout', '-q', '--detach');
  commit(w, 'mine');
  git(s.main, 'commit', '-q', '--allow-empty', '-m', 'up2');
  git(w, 'rebase', '-q', 'main');
  git(w, 'checkout', '-q', '-B', 'again');
  git(s.main, 'commit', '-q', '--allow-empty', '-m', 'up3');
  git(w, 'rebase', '-q', 'main');
  await s.gone(w);
});

test('T15: refs/worktree 에만 있는 것은 HEAD 가 브랜치에 있어도 남긴다', async (t) => {
  const s = await shop(t), w = await s.mk('pinned');
  git(w, 'checkout', '-q', '--detach');
  const sha = commit(w, 'only-here');
  git(w, 'update-ref', 'refs/worktree/keep', sha);
  git(w, 'checkout', '-q', 'pinned');
  // 기록이 지워져도 ref 만으로 안다
  git(w, 'reflog', 'expire', '--expire=all', 'HEAD');
  await s.kept(w, new RegExp(`어느 브랜치에도 없는 커밋.*${sha.slice(0, 10)}`));
  git(w, 'branch', 'saved', sha);
  git(w, 'update-ref', 'refs/worktree/note', git(w, 'hash-object', '-w', 'a.txt'));
  await s.kept(w, /refs\/worktree\/note/);
  git(w, 'update-ref', '-d', 'refs/worktree/note');
  await s.gone(w);
});

test('T15: amend·rebase 가 남긴 옛 커밋과 이미 합친 커밋은 잃는 것으로 치지 않는다', async (t) => {
  const s = await shop(t), w = await s.mk('rewritten');
  commit(w, 'one');
  git(w, 'commit', '-q', '--amend', '-m', 'again');
  git(w, 'checkout', '-q', '-b', 'side', 'main');
  commit(w, 'two');
  git(w, 'rebase', '-q', 'rewritten');
  git(w, 'checkout', '-q', '--detach', 'side');
  git(w, 'checkout', '-q', 'side');
  await s.gone(w);
});

test('T9: 섞인 이름의 폴더를 다 훑지 못하면 남긴다', async (t) => {
  const s = await shop(t), w = await s.mk('huge'), { tools } = await import('../src/trees.ts'), was = tools.seen;
  t.after(() => { tools.seen = was; });
  for (let i = 0; i < 6; i++) s.put(join(w, 'dist', `${i}.js`), 'x');
  tools.seen = 3;
  await s.kept(w, /다 견주지 못.*dist/);
  tools.seen = was;
  await s.gone(w);
});

const ALWAYS = ['next-env.d.ts', 'web/tsconfig.tsbuildinfo', '.DS_Store', '.flutter-plugins', '.flutter-plugins-dependencies', 'ios/Flutter/Generated.xcconfig', 'ios/Flutter/flutter_export_environment.sh', 'test-results/results.json', 'e2e/playwright-report/index.html', '.omc/state/x.json', '.omc/logs/a.jsonl', 'app/.omc/state/y.json', 'notes/.omc/logs/z'];
test('T10: 늘 다시 만들어지는 파일만 있으면 지운다. .omc 의 나머지와 개인 설정은 남긴다', async (t) => {
  const s = await shop(t);
  writeFileSync(join(s.main, '.git/info/exclude'), 'next-env.d.ts\n*.tsbuildinfo\n.DS_Store\n.flutter-plugins\n.flutter-plugins-dependencies\nGenerated.xcconfig\nflutter_export_environment.sh\ntest-results/\nplaywright-report/\n.omc/\n.claude/settings.local.json\n.vercel/\n');
  const w = await s.mk('always');
  for (const file of ALWAYS) s.put(join(w, file), 'x');
  await s.gone(w);
  for (const [i, file] of ['.omc/plans/p.md', '.omc/handoffs/h.md', '.omc/notepad.md', '.claude/settings.local.json', '.vercel/project.json'].entries()) {
    const k = await s.mk(`mine${i}`);
    s.put(join(k, '.omc/state/x.json'), 'x');
    s.put(join(k, file), 'x');
    await s.kept(k, new RegExp(file.split('/')[0].replace('.', '\\.')));
  }
  // .omc 에 추적되는 것이 있어 git 이 state 를 따로 대는 때
  const c = await s.mk('tracked-omc');
  commit(c, '.omc/skills/s.md');
  s.put(join(c, '.omc/state/x.json'), 'x');
  s.put(join(c, '.omc/logs/a'), 'x');
  await s.gone(c);
});

test('T11: 40MB 를 넘는 파일도 본디 폴더의 사본과 견준다', async (t) => {
  const s = await shop(t), size = 41 * 1024 * 1024;
  const big = (p: string, last: string) => { mkdirSync(join(p, '..'), { recursive: true }); const fd = openSync(p, 'w'); ftruncateSync(fd, size); writeSync(fd, last, size - 1); closeSync(fd); };
  big(join(s.main, 'notes', 'big'), 'a');
  const w = await s.mk('differs');
  big(join(w, 'notes', 'big'), 'b');
  assert.match(await s.kept(w, /notes/), /여기에만 있는 것/);
  big(join(w, 'notes', 'big'), 'a');
  await s.gone(w);
});

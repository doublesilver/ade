import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { branchOf } from '../src/git.ts';

test('브랜치: 저장소·안쪽 폴더·따로 뺀 작업 폴더·떨어진 커밋·저장소 아님', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gj-git-'))), repo = join(root, 'repo');
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  mkdirSync(join(repo, '안쪽/더'), { recursive: true });
  assert.equal(branchOf(repo), '');
  git('init', '-q', '-b', 'main');
  assert.equal(branchOf(join(repo, '안쪽/더')), 'main', '첫 커밋이 없어도 안다');
  git('commit', '-q', '--allow-empty', '-m', 'x');
  git('worktree', 'add', '-q', '-b', 'feat/결재-2', join(root, 'wt'));
  assert.equal(branchOf(join(root, 'wt')), 'feat/결재-2');
  assert.equal(branchOf(repo), 'main');
  git('checkout', '-q', '--detach');
  assert.equal(branchOf(repo), git('rev-parse', 'HEAD').slice(0, 7));
  rmSync(root, { recursive: true });
});

// ADE 대체: 오르카의 작업공간 대신, 부른 폴더의 git 뿌리(없으면 그 폴더)로 요소 번호의 이름 공간을 가른다.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export async function getBrowserWorktreeSelector(
  flags: Map<string, string | boolean>,
  cwd: string,
  _client: unknown
): Promise<string | undefined> {
  const given = flags.get('worktree');
  if (typeof given === 'string' && given.length > 0 && given !== 'active' && given !== 'current') {
    return given;
  }
  for (let dir = cwd; dir !== dirname(dir); dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) {
      return `path:${dir}`;
    }
  }
  return `path:${cwd}`;
}

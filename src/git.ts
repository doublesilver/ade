// 폴더가 보고 있는 브랜치. 몇 초마다 묻기 때문에 git 을 부르지 않고 파일만 읽는다.
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** 저장소가 아니거나 읽지 못하면 ''. 브랜치에서 떨어져 있으면 커밋 앞 일곱 자리 */
export function branchOf(folder: string): string {
  // 끊긴 공유 폴더를 읽으면 1분 넘게 멈추고, 그동안 서버가 통째로 선다
  if (folder.startsWith('/Volumes/')) return '';
  for (let d = folder; ; d = dirname(d)) {
    const git = join(d, '.git');
    try {
      // 따로 뺀 작업 폴더(worktree)는 .git 이 폴더가 아니라 「gitdir: 자리」가 적힌 파일이다
      const dir = statSync(git).isDirectory() ? git : resolve(d, /^gitdir: (.+)$/m.exec(readFileSync(git, 'utf8'))![1]);
      const head = readFileSync(join(dir, 'HEAD'), 'utf8').trim();
      return /^ref: refs\/heads\/(.+)$/.exec(head)?.[1] ?? head.slice(0, 7);
    } catch { if (dirname(d) === d) return ''; }
  }
}

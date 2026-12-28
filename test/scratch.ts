// 시험이 쓰는 임시 폴더. 시험이 끝나면 지운다. 치우지 않으면 하루에 수천 개, 십 GB 넘게 쌓인다
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const made: string[] = [];
// 시험을 멈추면 신호로 죽는다. 그대로 죽으면 아래 치우기가 돌지 않는다
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.once(s, () => process.exit(1));
process.on('exit', () => { for (const d of made) try { rmSync(d, { recursive: true, force: true }); } catch { /* 아직 쓰는 프로세스가 있으면 둔다 */ } });
export const scratch = (name = ''): string => { const d = mkdtempSync(join(tmpdir(), `gj-${name}`)); made.push(d); return d; };

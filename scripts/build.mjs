// 화면(web/)을 묶어 public/ 에 놓는다. 켜져 있는 화면은 묶음이 바뀐 것을 알아보고 스스로 다시 읽는다.
import { build } from 'esbuild';
import { renameSync, writeFileSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname;
const { outputFiles } = await build({ absWorkingDir: root, entryPoints: { app: 'web/main.ts', phone: 'web/phone.ts' }, outdir: process.argv[2] ?? 'public', bundle: true, format: 'esm', target: 'chrome140', minify: true, legalComments: 'inline', logLevel: 'warning', write: false });
// 켜져 있는 서버나 나란히 도는 시험이 쓰다 만 것을 읽지 않게 한 번에 바꿔 넣는다
for (const f of outputFiles) { writeFileSync(`${f.path}.${process.pid}`, f.contents); renameSync(`${f.path}.${process.pid}`, f.path); }

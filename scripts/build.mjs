// 화면(web/)을 묶어 public/ 에 놓는다. 켜져 있는 화면은 묶음이 바뀐 것을 알아보고 스스로 다시 읽는다.
import { build } from 'esbuild';
const root = new URL('..', import.meta.url).pathname;
await build({ absWorkingDir: root, entryPoints: { app: 'web/main.ts' }, outdir: process.argv[2] ?? 'public', bundle: true, format: 'esm', target: 'chrome140', minify: true, legalComments: 'inline', logLevel: 'warning' });

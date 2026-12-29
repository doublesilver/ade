// npm install 뒤에 한 번 돈다. 오르카(MIT, patches/LICENSE-orca.txt)가 고친 터미널 부품을 입히고, npm 이 빼먹는 실행 권한과 Electron 본체를 넣는다.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('..', import.meta.url).pathname, mods = `${root}node_modules/`;
for (const f of readdirSync(`${root}patches`).filter((x) => x.endsWith('.patch'))) {
  const [, name, version] = /^(.+)@([^@]+)\.patch$/.exec(f), dir = mods + name.replace('__', '/');
  const have = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')).version;
  if (have !== version) throw new Error(`${name}: 고침은 ${version} 용인데 ${have} 가 깔려 있습니다`);
  const mark = `${dir}/.patched`, sum = createHash('sha256').update(readFileSync(`${root}patches/${f}`)).digest('hex');
  if (existsSync(mark)) {
    if (readFileSync(mark, 'utf8') === sum) continue;
    throw new Error(`${name}: 다른 고침이 입혀져 있습니다. node_modules 를 지우고 다시 받아 주세요`);
  }
  execFileSync('patch', ['-p1', '-s', '-N', '-d', dir, '-i', `${root}patches/${f}`], { stdio: 'inherit' });
  writeFileSync(mark, sum);
  console.log(`고침을 입혔습니다: ${name}@${version}`);
}
chmodSync(`${mods}node-pty/prebuilds/darwin-arm64/spawn-helper`, 0o755);
// Electron 은 이제 깔 때가 아니라 처음 부를 때 본체를 받는다. 앱은 부르지 않고 본체를 베껴 만들므로 여기서 받는다
execFileSync(process.execPath, [`${mods}electron/install.js`], { stdio: 'inherit' });

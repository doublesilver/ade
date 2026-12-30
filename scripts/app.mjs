// 맥 앱 셋을 만든다. ADE.app 은 창, ADE Host.app 은 공식 node 실행 파일만 담아 맥의 권한이 붙는 자리,
// ADE Computer Use.app 은 `orca computer` 가 앱을 읽고 누를 때 쓰는 도우미(vendor/orca 의 Swift)다.
//   node scripts/app.mjs build    [--out 폴더] [--sign "서명 이름"]   (서명 이름이 없으면 ad-hoc)
//   node scripts/app.mjs computer [--out 폴더] [--sign "서명 이름"]   (도우미만. 기본 폴더는 dist/)
//   node scripts/app.mjs install [--out 폴더]                        (~/Applications 로 바꿔 넣는다. --out 이 없으면 만든 자리는 비운다)
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const repo = resolve(import.meta.dirname, '..');
const APP = { name: 'ADE', id: 'kr.ingstory.ade' }, HOST = { name: 'ADE Host', id: 'kr.ingstory.ade.host' };
const COMPUTER = { name: 'ADE Computer Use', id: 'kr.ingstory.ade.computer' };
const NODE = `node-v${process.versions.node}-darwin-arm64`;
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const clone = (from, to) => run('/bin/cp', '-Rc', from, to);

function plist(file, values) {
  for (const [key, v] of Object.entries(values)) run('/usr/bin/plutil', '-replace', key, typeof v === 'boolean' ? '-bool' : '-string', String(v), file);
}
const USES = Object.fromEntries(['NSDesktopFolderUsageDescription', 'NSDocumentsFolderUsageDescription', 'NSDownloadsFolderUsageDescription', 'NSLocalNetworkUsageDescription', 'NSAppleEventsUsageDescription'].map((k) => [k, '터미널에서 돌리는 프로그램이 씁니다']));

/** 실행 파일의 LC_UUID 를 앱 고유값으로 바꾼다. 그대로 두면 같은 node·Electron 을 쓰는 다른 앱과 로컬 네트워크 허락이 섞인다(TN3179) */
function uuid(file, id) {
  const b = readFileSync(file);
  if (b.readUInt32LE(0) !== 0xfeedfacf) throw new Error(`${file}: arm64 실행 파일이 아닙니다`);
  for (let i = 0, p = 32; i < b.readUInt32LE(16); i++, p += b.readUInt32LE(p + 4)) {
    if (b.readUInt32LE(p) !== 0x1b) continue;
    const u = createHash('sha256').update(id).digest().subarray(0, 16);
    u[6] = (u[6] & 0x0f) | 0x80;
    u[8] = (u[8] & 0x3f) | 0x80;
    u.copy(b, p + 8);
    return writeFileSync(file, b);
  }
  throw new Error(`${file}: UUID 를 찾지 못했습니다`);
}

const sign = (identity, path, ...more) => run('/usr/bin/codesign', '--force', '--sign', identity, '--timestamp=none', ...more, path);
/** codesign 은 알림을 표준오류로 낸다 */
const signature = (path, ...args) => { const r = spawnSync('/usr/bin/codesign', [...args, path], { encoding: 'utf8' }); return r.stdout + r.stderr; };
function check(path, id, identity) {
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', path);
  const got = /^Identifier=(.*)$/m.exec(signature(path, '-d', '-v'))?.[1];
  if (got !== id) throw new Error(`${path}: 서명 식별자가 ${got} 입니다(${id} 여야 합니다)`);
  // 하드닝이 빠진 도우미는 아무 프로그램이나 코드를 끼워 띄워 그 권한을 빌린다. ADE·Host 는 걸지 않는다
  if (id === COMPUTER.id && !/flags=\S*[(,]runtime[,)]/.test(signature(path, '-d', '-v'))) throw new Error(`${path}: 하드닝(hardened runtime) 없이 서명되었습니다`);
  // ad-hoc 은 만들 때마다 신원이 바뀐다. 이름으로 서명했으면 신원이 내용 지문이 아니라 식별자와 인증서여야 한다
  const need = signature(path, '-d', '-r-');
  if (identity !== '-' && (!need.includes(`identifier "${id}"`) || !need.includes('anchor apple'))) throw new Error(`${path}: 서명 신원이 인증서에 묶이지 않았습니다`);
}

/** nodejs.org 의 묶음을 받아(이미 있으면 그대로) SHASUMS256 과 대조하고 실행 파일을 꺼낸다 */
async function officialNode(into) {
  const dir = process.env.ADE_NODE_DIST ?? join(homedir(), '.cache', 'ade', 'node');
  mkdirSync(dir, { recursive: true });
  for (const f of [`${NODE}.tar.gz`, 'SHASUMS256.txt']) {
    const to = join(dir, f);
    // 판이 바뀌면 지난 판의 지문 목록은 다시 받는다
    if (existsSync(to) && (f !== 'SHASUMS256.txt' || readFileSync(to, 'utf8').includes(NODE))) continue;
    const r = await fetch(`https://nodejs.org/dist/v${process.versions.node}/${f}`);
    if (!r.ok) throw new Error(`nodejs.org 에서 ${f} 을(를) 받지 못했습니다(${r.status})`);
    writeFileSync(to, Buffer.from(await r.arrayBuffer()));
  }
  const tar = join(dir, `${NODE}.tar.gz`);
  const want = readFileSync(join(dir, 'SHASUMS256.txt'), 'utf8').split('\n').find((l) => l.endsWith(`  ${NODE}.tar.gz`))?.split(' ')[0];
  if (!want || createHash('sha256').update(readFileSync(tar)).digest('hex') !== want) throw new Error(`${tar}: SHASUMS256 과 다릅니다. 지우고 다시 받아 주세요`);
  run('/usr/bin/tar', '-xzf', tar, '-C', into, `${NODE}/bin/node`);
  return join(into, NODE, 'bin', 'node');
}

/** 앱에 적어 둘 node 자리. 판올림에도 남게 PATH 의 이름(Homebrew 의 연결)을 먼저 쓴다 */
const nodePath = () => (process.env.PATH ?? '').split(delimiter).map((d) => join(d, 'node'))
  .find((p) => existsSync(p) && realpathSync(p) === realpathSync(process.execPath)) ?? process.execPath;

function hostBundle(to, node, identity) {
  const c = join(to, 'Contents'), bin = join(c, 'MacOS', HOST.name), info = join(c, 'Info.plist');
  mkdirSync(join(c, 'MacOS'), { recursive: true });
  clone(node, bin);
  writeFileSync(info, '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict/></plist>\n');
  plist(info, { CFBundleIdentifier: HOST.id, CFBundleExecutable: HOST.name, CFBundleName: HOST.name, CFBundlePackageType: 'APPL', CFBundleShortVersionString: process.versions.node, CFBundleVersion: process.versions.node, LSUIElement: true, ...USES });
  uuid(bin, HOST.id);
  sign(identity, to);
}

function windowBundle(to, identity) {
  clone(join(repo, 'node_modules/electron/dist/Electron.app'), to);
  const c = join(to, 'Contents'), info = join(c, 'Info.plist'), res = join(c, 'Resources'), code = join(res, 'app');
  renameSync(join(c, 'MacOS/Electron'), join(c, 'MacOS', APP.name));
  rmSync(join(res, 'default_app.asar'));
  rmSync(join(res, 'electron.icns'), { force: true });
  mkdirSync(code);
  for (const f of ['package.json', 'main.mjs', 'preload.cjs', 'offline.html']) cpSync(join(repo, 'shell', f), join(code, f));
  writeFileSync(join(code, 'where.json'), JSON.stringify({ repo, node: nodePath() }));
  cpSync(join(repo, 'shell/icon.icns'), join(res, 'icon.icns'));
  plist(info, {
    CFBundleIdentifier: APP.id, CFBundleExecutable: APP.name, CFBundleName: APP.name, CFBundleDisplayName: APP.name, CFBundleIconFile: 'icon.icns',
    CFBundleShortVersionString: '1.0.0', CFBundleVersion: '1.0.0', ...USES,
    // 시험용: Dock 에도 뜨지 않게
    ...(process.env.ADE_LSUI === '1' ? { LSUIElement: true } : {}),
  });
  const frameworks = join(c, 'Frameworks');
  for (const h of ['', ' (GPU)', ' (Plugin)', ' (Renderer)']) {
    const helper = join(frameworks, `${APP.name} Helper${h}.app`), hc = join(helper, 'Contents');
    renameSync(join(frameworks, `Electron Helper${h}.app`), helper);
    renameSync(join(hc, 'MacOS', `Electron Helper${h}`), join(hc, 'MacOS', `${APP.name} Helper${h}`));
    plist(join(hc, 'Info.plist'), { CFBundleExecutable: `${APP.name} Helper${h}`, CFBundleName: `${APP.name} Helper${h}`, CFBundleIdentifier: `${APP.id}.helper${h.replace(/[ ()]/g, (x) => (x === '(' ? '.' : ''))}` });
  }
  uuid(join(c, 'MacOS', APP.name), APP.id);
  // 안쪽부터 서명한다
  const inner = run('/usr/bin/find', join(frameworks, 'Electron Framework.framework/Versions/A'), '-type', 'f', '(', '-name', '*.dylib', '-o', '-perm', '+111', ')', '!', '-name', 'Electron Framework');
  for (const f of inner.split('\n').filter(Boolean)) sign(identity, f);
  for (const f of run('/bin/ls', frameworks).split('\n').filter((x) => x.endsWith('.framework'))) sign(identity, join(frameworks, f));
  for (const f of run('/bin/ls', frameworks).split('\n').filter((x) => x.endsWith('.app'))) sign(identity, join(frameworks, f));
  sign(identity, to);
}

/** 도우미 앱. Swift 산출물은 dist/swift 에 남아 다음에는 고친 곳만 다시 만든다 */
function computerBundle(to, identity) {
  const source = join(repo, 'vendor/orca/native/computer-use-macos');
  const flags = ['build', '-c', 'release', '--package-path', source, '--scratch-path', join(repo, 'dist/swift'), '-j', '4'];
  run('/usr/bin/swift', ...flags);
  const c = join(to, 'Contents'), bin = join(c, 'MacOS', 'ade-computer-use'), info = join(c, 'Info.plist');
  mkdirSync(join(c, 'MacOS'), { recursive: true });
  mkdirSync(join(c, 'Resources'));
  cpSync(join(run('/usr/bin/swift', ...flags, '--show-bin-path').trim(), 'orca-computer-use-macos'), bin);
  run('/usr/bin/strip', '-x', bin);
  cpSync(join(repo, 'shell/icon.icns'), join(c, 'Resources', 'icon.icns'));
  writeFileSync(info, '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict/></plist>\n');
  plist(info, {
    CFBundleIdentifier: COMPUTER.id, CFBundleExecutable: 'ade-computer-use', CFBundleName: COMPUTER.name, CFBundleDisplayName: COMPUTER.name,
    CFBundleIconFile: 'icon.icns', CFBundlePackageType: 'APPL', CFBundleShortVersionString: '1.0', CFBundleVersion: '1', LSMinimumSystemVersion: '13.4', LSUIElement: true,
    NSAccessibilityUsageDescription: '시키신 앱의 화면을 읽고 조작합니다', NSScreenCaptureUsageDescription: '시키신 앱 창의 모습을 찍습니다',
  });
  // 하드닝이 없으면 아무 프로그램이나 DYLD_INSERT_LIBRARIES 로 띄워 이 앱이 받은 손쉬운 사용·화면 기록을 빌린다. 그 둘은 따로 권한(entitlements)이 필요 없다
  sign(identity, to, '--options', 'runtime');
}

/** 켜져 있는 앱을 갈아치우면 그 앱은 아직 읽지 않은 제 파일을 잃는다 */
function off(out, ...apps) {
  const on = apps.map(({ name }) => join(out, `${name}.app`)).find(running);
  if (on) throw new Error(`켜져 있는 앱이라 새로 만들지 않았습니다(${on}). 끄거나 --out 으로 다른 폴더에 만들어 주세요`);
}
function computer(out, identity) {
  off(out, COMPUTER);
  const work = mkdtempSync(join(tmpdir(), 'ade-build-'));
  try {
    const app = join(work, `${COMPUTER.name}.app`);
    computerBundle(app, identity);
    check(app, COMPUTER.id, identity);
    mkdirSync(out, { recursive: true });
    replace([{ ...COMPUTER, from: app, to: join(out, `${COMPUTER.name}.app`) }], identity, (path) => rmSync(path, { recursive: true, force: true }));
    console.log(`만들었습니다: ${join(out, `${COMPUTER.name}.app`)}`);
  } finally { rmSync(work, { recursive: true, force: true }); }
}

async function build(out, identity) {
  off(out, APP, HOST, COMPUTER);
  const work = mkdtempSync(join(tmpdir(), 'ade-build-'));
  try {
    const node = await officialNode(work);
    const app = join(work, `${APP.name}.app`), host = join(work, `${HOST.name}.app`);
    hostBundle(host, node, identity);
    windowBundle(app, identity);
    const helper = join(work, `${COMPUTER.name}.app`);
    computerBundle(helper, identity);
    check(helper, COMPUTER.id, identity);
    check(host, HOST.id, identity);
    check(app, APP.id, identity);
    // 다 되고 확인한 뒤에만 내놓는다
    mkdirSync(out, { recursive: true });
    const old = join(work, 'old');
    mkdirSync(old);
    replace([[app, APP], [host, HOST], [helper, COMPUTER]].map(([from, { name, id }]) => ({ name, id, from, to: join(out, `${name}.app`) })), identity, (path, name) => {
      const back = `${path}.old`;
      rmSync(back, { recursive: true, force: true });
      renameSync(path, back);
      return back;
    });
    for (const { name } of [APP, HOST, COMPUTER]) rmSync(join(out, `${name}.app.old`), { recursive: true, force: true });
    console.log(`만들었습니다: ${out}`);
  } finally { rmSync(work, { recursive: true, force: true }); }
}

const running = (bundle) => run('/bin/ps', '-axo', 'comm=').split('\n').some((p) => p.startsWith(`${bundle}/`));
const cdhash = (bundle) => /^CDHash=(.*)$/m.exec(signature(bundle, '-d', '-vvv'))?.[1];
/** 맥의 허락이 묶이는 서명 조건에서 식별자를 뺀 것. 같은 팀이라도 인증서의 종류가 다르면 다르다. 인증서로 서명하지 않았으면 '' */
const rule = (bundle) => /^designated => identifier \S+ and (.+)$/m.exec(signature(bundle, '-d', '-r-'))?.[1] ?? '';
/** 옮긴 자리를 돌려준다. /usr/bin/trash 로 버리면 자리를 모른다 */
function trash(path, name) {
  try {
    mkdirSync(join(homedir(), '.Trash'), { recursive: true });
    const to = join(homedir(), '.Trash', `${name} ${Date.now()}.app`);
    renameSync(path, to);
    return to;
  } catch (e) {
    if (e.code !== 'EPERM' && e.code !== 'EACCES') throw e;
    run('/usr/bin/trash', path);
  }
}

/** 놓을 곳 옆에 다 복사해 서명까지 확인한 뒤에만 옛것을 치운다. 중간에 실패해도 쓰던 앱은 그대로다 */
function replace(items, identity, discard) {
  const stage = mkdtempSync(join(items[0].to, '..', '.ade-new-'));
  try {
    const next = items.map((p) => join(stage, `${p.name}.app`));
    items.forEach((p, i) => { clone(p.from, next[i]); check(next[i], p.id, identity); });
    items.forEach((p, i) => {
      const back = existsSync(p.to) ? discard(p.to, p.name) : null;
      try { renameSync(next[i], p.to); } catch (e) { if (back) renameSync(back, p.to); throw e; }
    });
  } finally { rmSync(stage, { recursive: true, force: true }); }
}

/** built: 만든 자리가 기본 자리인가 */
function install(out, built, adhoc) {
  const dest = join(homedir(), 'Applications');
  const pairs = [APP, HOST, COMPUTER].map(({ name, id }) => ({ name, id, from: join(out, `${name}.app`), to: join(dest, `${name}.app`) }));
  for (const p of pairs) if (!existsSync(p.from)) throw new Error(`${p.from} 이(가) 없습니다. 먼저 build 를 돌려 주세요`);
  // 맥의 허락은 서명에 묶인다. 서명이 바뀐 앱을 말없이 넣으면 손쉬운 사용·화면 기록이 풀리고, 셋이 다르면 도우미가 상대를 받지 않는다
  const now = rule(pairs[0].from);
  if (pairs.some((p) => rule(p.from) !== now)) throw new Error('세 앱의 서명이 서로 다릅니다. build 를 다시 해 주세요');
  if (pairs.some((p) => existsSync(p.to) && ![now, ''].includes(rule(p.to)))) throw new Error('깔려 있는 앱과 서명이 다릅니다. 같은 이름으로 build --sign 을 다시 해 주세요');
  if (!now && !adhoc) throw new Error('인증서로 서명하지 않은 앱입니다. 다시 만들 때마다 맥의 허락이 풀립니다. build --sign 으로 만들어 주세요. 그래도 넣으시려면 install --adhoc');
  const [app, host, helper] = pairs, on = [app.to, ...(built ? [app.from] : [])].find(running);
  if (on) throw new Error(`ADE 가 켜져 있습니다(${on}). 끄고 다시 해 주세요`);
  // Host 는 세션을 붙들고 늘 돌 수 있다. 같은 것이면 건드리지 않고, 다를 때만 꺼져 있기를 요구한다
  const sameHost = existsSync(host.to) && cdhash(host.to) === cdhash(host.from);
  const keepHost = !sameHost && running(host.to);
  // 도우미는 돌고 있어도 바꾼다(다음 명령이 새 것을 띄운다). 같은 것이면 두어 권한이 유지되게 한다
  const sameHelper = existsSync(helper.to) && cdhash(helper.to) === cdhash(helper.from);
  const put = [app, ...(sameHost || keepHost ? [] : [host]), ...(sameHelper ? [] : [helper])];
  mkdirSync(dest, { recursive: true });
  // 넣을 때는 서명 이름을 모른다. 온전한지와 식별자만 본다
  replace(put, '-', trash);
  for (const p of put) console.log(`넣었습니다: ${p.to}`);
  // 식별자가 같은 앱이 두 곳에 있으면 맥이 어느 것을 열지 모른다. 두고 온 Host 는 나중에 넣어야 하므로 남긴다
  if (built && !keepHost) for (const p of pairs) if (running(p.from)) console.log(`돌고 있어 남겨 두었습니다: ${p.from}\n  꺼진 뒤에 지워 주세요. 같은 앱이 두 곳에 있으면 맥이 어느 것을 열지 모릅니다`); else rmSync(p.from, { recursive: true, force: true });
  if (keepHost) console.log(`ADE Host 는 그대로 두었습니다. 지금 돌고 있어 바꾸지 않았습니다. 만든 앱 셋은 ${out} 에 남겨 두었습니다.
Host 까지 바꾸려면 이 차례로 해 주세요.
  1. 세션을 모두 닫고 ADE 를 끕니다.
  2. launchd 를 켜 두었으면 서버를 내립니다: launchctl bootout gui/${process.getuid()}/kr.ingstory.ade.server
  3. 10분쯤 뒤에 다시 install 합니다. 세션을 붙들던 프로세스는 빈 채로 10분이 지나야 스스로 내려갑니다.`);
}

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, sign: { type: 'string' }, adhoc: { type: 'boolean' } } });
  const out = resolve(values.out ?? join(homedir(), '.cache', 'ade', 'app'));
  if (positionals[0] === 'build') await build(out, values.sign ?? '-');
  else if (positionals[0] === 'computer') computer(resolve(values.out ?? join(repo, 'dist')), values.sign ?? '-');
  else if (positionals[0] === 'install') install(out, !values.out, !!values.adhoc);
  else throw new Error('쓰는 법: node scripts/app.mjs build|computer [--out 폴더] [--sign "이름"] | install [--out 폴더] [--adhoc]');
} catch (e) {
  console.error(e.stderr ? `${e.message.split('\n')[0]}\n${e.stderr}` : e.message);
  process.exit(1);
}

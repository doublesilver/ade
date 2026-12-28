// 프로필 하나의 크롬을 쥐는 상주. 크롬을 파이프로도 붙들어, 이 프로세스가 죽으면 크롬도 꺼진다.
// 안 쓰는 탭을 닫고, 탭이 없고 안 쓴 지 오래면 크롬을 곱게 끄고(쿠키가 남는다) 끝낸다.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import type { Readable, Writable } from 'node:stream';
import { join } from 'node:path';
import { unbind } from './agent.ts';
import { cdp } from './cdp.ts';
import { age, ade, alive, appliedFile, dropPage, handFile, idleMs, keeperFile, pageFile, pages, privateDir, readJson, root, touch, usedFile, wantDir, writeJson, type Applied, type Keeper, type Want } from './state.ts';

const [profile, mode] = process.argv.slice(2), headed = mode === 'headed';
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
// 크롬이 만드는 쿠키 파일이 0600 이 되게 한다
process.umask(0o077);
const dir = privateDir(join(root(), profile)), portFile = join(dir, 'DevToolsActivePort');
rmSync(portFile, { force: true });
// ADE_BROWSER_NO_WINDOW 는 시험에서 창 띄우는 길을 화면 없이 밟는다
const window = headed && process.env.ADE_BROWSER_NO_WINDOW !== '1';
const chrome = spawn(process.env.ADE_BROWSER_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  ...window ? [] : ['--headless=new'], `--user-data-dir=${dir}`, '--remote-debugging-port=0', '--remote-debugging-pipe',
  // 마지막 탭을 되여는 설정이라야 만료 없는(세션) 로그인 쿠키가 껐다 켜도 남는다
  '--restore-last-session',
  // 쿠키 암호를 맥 키체인에 두지 않는다. 키체인을 묻는 창이 뜨지 않고, 파일은 0600·폴더는 0700 이 지킨다
  '--use-mock-keychain', '--password-store=basic',
  // 크롬은 앞에 없는 탭의 프로세스를 맥의 가장 낮은 순위로 내린다. 맥이 바쁘면 그 탭은 차례가 오지 않아 명령이 30초를 채우고 실패한다
  '--disable-renderer-backgrounding',
  '--no-first-run', '--no-default-browser-check', '--window-size=1280,800', 'about:blank',
], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const input = chrome.stdio[3] as Writable, output = chrome.stdio[4] as Readable;
const pipe = cdp((t) => { input.write(`${t}\0`); }, () => {});
let rest = '';
output.setEncoding('utf8').on('data', (d: string) => {
  const parts = (rest + d).split('\0');
  rest = parts.pop()!;
  for (const p of parts) pipe.feed(p);
});
input.on('error', () => {});

// 페이지를 열기만 해도 파일이 받아지지 않게 막는다. 받기 설정은 이 연결만 바꾼다. 다른 연결이 바꾸면 그 연결이 끊길 때
// 크롬의 기본값(~/Downloads 로 받기)으로 돌아간다. 받는 때는 둘뿐이다: 내려받기 명령이 도는 동안(우리 폴더로)과 「창으로 열기」로 여신 창
let applied: Applied = { want: [], hand: '' };
const started = new Set<string>();
rmSync(handFile(profile), { force: true });
rmSync(wantDir(profile), { recursive: true, force: true });
const wants = () => { try { return readdirSync(wantDir(profile)).filter((f) => /^\d+$/.test(f) && alive(Number(f))).map(Number); } catch { return []; } };
async function downloads() {
  const next: Applied = { want: wants(), hand: readJson<string>(handFile(profile)) ?? '' }, held = privateDir(ade('downloads'));
  await pipe.send('Browser.setDownloadBehavior', next.want.length ? { behavior: 'allowAndName', downloadPath: held, eventsEnabled: true } : { behavior: next.hand ? 'default' : 'deny' });
  // 명령이 가져가지 않은 것(그사이 페이지가 스스로 내린 것)은 남기지 않는다
  if (!next.want.length) { for (const guid of started) rmSync(join(held, guid), { force: true }); started.clear(); }
  applied = next;
  writeJson(appliedFile(profile), next);
}
pipe.on((method, p) => {
  if (method !== 'Browser.downloadWillBegin' && method !== 'Browser.downloadProgress') return;
  if (method === 'Browser.downloadWillBegin') started.add(p.guid);
  for (const pid of wants()) {
    const file = join(wantDir(profile), String(pid)), w = readJson<Want>(file);
    if (!w) continue;
    if (method === 'Browser.downloadWillBegin' && p.frameId === w.frame) writeJson(file, { frame: w.frame, guid: p.guid });
    if (method === 'Browser.downloadProgress' && p.guid === w.guid && p.state !== 'inProgress') writeJson(file, { ...w, state: p.state });
  }
});
await downloads();

let done = false;
function finish() {
  if (done) return;
  done = true;
  if (readJson<Keeper>(keeperFile(profile))?.pid === process.pid) rmSync(keeperFile(profile), { force: true });
  // 본체가 꺼져도 도우미 프로세스가 남는 일이 있어 무리째 거둔다
  try { process.kill(-chrome.pid!, 'SIGKILL'); } catch { /* 이미 없다 */ }
  process.exit(0);
}
chrome.on('exit', finish);
chrome.on('error', (e) => { console.log(e.message); process.exit(1); });

const tabs = async () => (await pipe.send('Target.getTargets')).targetInfos.filter((t: any) => t.type === 'page') as { targetId: string; url: string }[];
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  try {
    // 되여는 탭이 없게 빈 탭 하나만 남기고 끈다
    const open = await tabs();
    await pipe.send('Target.createTarget', { url: 'about:blank' });
    for (const t of open) await pipe.send('Target.closeTarget', { targetId: t.targetId }, undefined, 2000).catch(() => {});
    // 탭과 함께 데몬과 탭 파일도 치운다
    for (const p of pages().filter((x) => x.profile === profile)) { await unbind(p); dropPage(p.id); }
    await pipe.send('Browser.close', {}, undefined, 5000);
    await Promise.race([new Promise((ok) => chrome.once('exit', ok)), sleep(5000)]);
  } catch { /* 아래에서 무리째 끈다 */ }
  finish();
}
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(sig, () => void shutdown());

for (let i = 0; !existsSync(portFile) || !readFileSync(portFile, 'utf8').includes('\n'); i++) {
  if (i > 400) { console.log('DevToolsActivePort 가 생기지 않았습니다'); finish(); }
  await sleep(50);
}
// 권한은 허락한 연결이 살아 있는 동안만 남는다. 명령은 곧 끝나므로 상주가 대신 허락한다
rmSync(ade(`${profile}.grants`), { force: true });
process.on('SIGUSR2', () => {
  const permissions = readJson<string[]>(ade(`${profile}.grants`));
  if (permissions) void pipe.send('Browser.grantPermissions', { permissions }).then(() => writeJson(ade(`${profile}.granted`), permissions), (e) => console.log(e.message));
  void downloads().catch((e) => console.log(e.message));
});
const [port, path] = readFileSync(portFile, 'utf8').split('\n');
// 지난번에 곱게 꺼지지 못했으면 옛 탭이 되살아난다. 주인이 없으므로 닫는다
await sleep(400);
const restored = await tabs();
await pipe.send('Target.createTarget', { url: 'about:blank' });
for (const t of restored) await pipe.send('Target.closeTarget', { targetId: t.targetId }, undefined, 2000).catch(() => {});
// 크롬이 뜨는 데 걸린 시간은 안 쓴 시간이 아니다
touch(usedFile(profile));
writeJson(keeperFile(profile), { pid: process.pid, port, ws: `ws://127.0.0.1:${port}${path}`, headed } satisfies Keeper);

const idle = idleMs();
for (;;) {
  await sleep(Math.max(100, Math.min(5000, idle / 4)));
  if (closing) continue;
  // 상태 폴더가 치워졌거나 다른 상주가 자리를 이었으면 물러난다
  if (!existsSync(ade()) || readJson<Keeper>(keeperFile(profile))?.pid !== process.pid) await shutdown();
  if (closing) continue;
  // 여신 창을 닫으셨거나 내려받기 명령이 죽었으면 다시 막는다
  if (applied.hand && !(await tabs()).some((t) => t.targetId === applied.hand)) rmSync(handFile(profile), { force: true });
  if (applied.hand !== (readJson<string>(handFile(profile)) ?? '') || applied.want.length !== wants().length) await downloads().catch((e) => console.log(e.message));
  let left = 0;
  for (const p of pages().filter((x) => x.profile === profile)) {
    if (age(pageFile(p.id)) < idle) { left++; continue; }
    await pipe.send('Target.closeTarget', { targetId: p.target }, undefined, 2000).catch(() => {});
    await unbind(p);
    dropPage(p.id);
  }
  if (!left && age(usedFile(profile)) > idle) await shutdown();
}

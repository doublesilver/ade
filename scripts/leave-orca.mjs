// 오르카를 걷어낼 때 이 저장소 밖에서 함께 고칠 것. 오르카 앱 자체를 끄거나 지우지는 않는다. 그것은 은석님이 하신다.
//   node scripts/leave-orca.mjs          무엇이 준비됐고 무엇이 바뀌는지 보기만 한다
//   node scripts/leave-orca.mjs apply    고친다. 고친 파일은 먼저 사본을 떠 둔다
//   node scripts/leave-orca.mjs undo     마지막 사본으로 되돌린다. 그 뒤에 달라진 파일은 덮지 않는다
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const home = process.env.ADE_HOME ?? homedir(), repo = resolve(import.meta.dirname, '..'), OURS = join(repo, 'bin', 'orca');
const REAL = process.env.ADE_REAL_ORCA ?? '/Applications/Orca.app/Contents/Resources/bin/orca';
const saves = join(process.env.GYEOLJAE_STATE ?? join(home, '.local', 'state', 'gyeoljae'), 'leave-orca');
const read = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`${f}: 읽지 못했습니다(${e.message})`); } };
/** ADE 의 터미널에서 돌리면 ORCA_* 가 ADE 의 것이다. 그대로 넘기면 정품이 ADE 에 물어 ADE 의 세션을 오르카 것으로 답한다 */
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORCA_')));
/** 정품 앱이 지금 도는가. 맥이 바쁘면 켜져 있어도 제때 답하지 못한다. 앱을 꺼도 세션을 붙든 프로세스는 남으므로 앱 본체만 본다. 셀 수 없으면 여기서 멈춘다 */
const APP = `${process.env.ADE_ORCA_APP ?? '/Applications/Orca.app'}/Contents/MacOS/Orca`, awake = () => execFileSync('/bin/ps', ['-axo', 'comm='], { encoding: 'utf8' }).split('\n').includes(APP);
const orca = (...args) => { try { return JSON.parse(execFileSync(REAL, [...args, '--json'], { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'], env })).result; } catch { return null; } };

// ── 고칠 것
/** 오르카가 심은 훅. 우리 것이나 은석님 것은 그대로 둔다. 오르카가 켜져 있으면 다시 써 넣는다 */
const planted = (x) => /\.orca\/|ORCA_AGENT_HOOK_|orca-agent-hook/.test(JSON.stringify(x));
function unhook(d) {
  let n = 0;
  for (const [event, groups] of Object.entries(d?.hooks ?? {})) {
    if (!Array.isArray(groups)) continue;
    const left = groups.flatMap((g) => {
      if (!Array.isArray(g.hooks)) return planted(g) ? (n++, []) : [g]; // 커서는 묶음 없이 바로 적는다
      const hooks = g.hooks.filter((h) => !planted(h));
      n += g.hooks.length - hooks.length;
      return hooks.length ? [{ ...g, hooks }] : [];
    });
    if (left.length) d.hooks[event] = left; else delete d.hooks[event];
  }
  return n;
}
function unbind(d) {
  let n = 0;
  for (const g of d?.bindings ?? []) for (const [k, v] of Object.entries(g.bindings ?? {})) if (v === 'command:orca-agent-view') { delete g.bindings[k]; n++; }
  if (n) d.bindings = d.bindings.filter((g) => Object.keys(g.bindings ?? {}).length);
  return n;
}
const EDITS = [
  ['.claude/settings.json', unhook, 'Claude 에 심긴 오르카 훅'],
  ['.codex/hooks.json', unhook, 'Codex 에 심긴 오르카 훅'],
  ['.cursor/hooks.json', unhook, 'Cursor 에 심긴 오르카 훅'],
  ['.claude/keybindings.json', unbind, '오르카 화면을 여는 단축키(ctrl+alt+g)'],
];
/** 새 앱 밖(다른 터미널, launchd)에서 부르는 orca. ~/.local/bin 이 /usr/local/bin 보다 앞이라 관리자 비밀번호가 들지 않는다 */
const LINK = join(home, '.local', 'bin', 'orca');
/** existsSync 는 끊긴 연결을 없다고 한다. 그러면 되돌릴 때 은석님 것을 지운다 */
const there = (f) => lstatSync(f, { throwIfNoEntry: false });
const sum = (text) => createHash('sha256').update(text).digest('hex');
const linked = () => { try { return lstatSync(LINK).isSymbolicLink() && resolve(dirname(LINK), readlinkSync(LINK)) === OURS; } catch { return false; } };

// ── 준비됐는가
const LOOKED = join(saves, 'looked.json'), HOUR = 3600_000;
/** 오르카에 남은 세션과 켜져 있는 자동화. 오르카는 켜져 있을 때만 답하고 apply 는 끈 뒤에 하므로, 본 것을 적어 두고 한 시간까지 쓴다. 모르면 null */
function left() {
  const terms = orca('terminal', 'list', '--limit', '1000')?.terminals, autos = orca('automations', 'list')?.automations;
  if (!terms && !autos) {
    if (awake()) return { live: true, when: '' };
    let was = null;
    try { was = read(LOOKED); } catch { /* 깨졌으면 본 적 없는 것으로 친다 */ }
    return was && Date.now() - was.at < HOUR ? { ...was, on: was.on ?? [], live: false, when: ` (${new Date(was.at).toLocaleTimeString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 5)}에 본 것)` } : null;
  }
  // 하나라도 답했으면 켜져 있는 것이다. 못 받은 쪽을 옛것으로 메우지 않는다
  const now = { at: Date.now(), open: terms?.filter((t) => t.connected).length, on: autos?.filter((a) => a.enabled).map((a) => a.name) };
  if (terms && autos) {
    mkdirSync(saves, { recursive: true, mode: 0o700 });
    writeFileSync(LOOKED, JSON.stringify(now), { mode: 0o600 });
  }
  return { ...now, live: true, when: '' };
}
/** 오르카에만 있는 것. 여기서 고치는 일과는 상관없지만, 모르고 오르카를 지우시면 옮겨 올 길이 없어진다 */
async function alone() {
  try {
    const [{ theirs, unread }, { live, sys }, { orcaBots }] = await Promise.all(['orca', 'live', 'bots'].map((f) => import(`../src/${f}.ts`)));
    sys.home = home;
    const tabs = read(join(dirname(saves), 'tabs.json')), ours = [...Object.values(tabs?.terms ?? {}), ...(tabs?.closed ?? [])];
    const talks = (await theirs(existsSync(join(home, '.claude', 'sessions')) ? await live(new Map()) : [])).filter((t) => t.status === 'off' && !ours.some((m) => m.sid === t.sid || m.orca === t.key)), bots = orcaBots().filter((b) => !b.why.startsWith('이미 옮겼')), stuck = bots.filter((b) => b.why && !b.why.startsWith('지금 돌고')), can = bots.filter((b) => !stuck.includes(b));
    return [
      unread() ? '오르카의 기록을 읽지 못해 옮기지 않은 꺼진 대화가 있는지 모름' : talks.length ? `오르카에만 있는 꺼진 Claude 대화 ${talks.length}개. 쓰실 것은 오르카를 지우시기 전에 ADE 에서 ⌘K → 「오르카」로 옮기십시오` : '',
      can.length ? `옮기지 않은 봇 ${can.length}개(${can.map((b) => b.name).join(', ')}). ADE 왼쪽 「봇」의 「+」에서 옮깁니다` : '',
      stuck.length ? `ADE 로 옮길 수 없는 봇 ${stuck.length}개. 오르카를 지우시면 함께 사라집니다: ${stuck.map((b) => `${b.name}(${b.why})`).join(', ')}` : '',
    ].filter(Boolean);
  } catch (e) { return [`오르카에만 있는 대화와 봇을 세지 못했습니다(${e.message})`]; }
}
/** [됐는가, 무엇]. 됐는가가 null 이면 알려 드리기만 하는 것이다 */
async function ready() {
  const autos = read(join(dirname(saves), 'autos.json')) ?? [], app = (n) => existsSync(join(home, 'Applications', `${n}.app`)), here = existsSync(REAL), now = here ? left() : null;
  return [
    [app('ADE') && app('ADE Host'), 'ADE 와 ADE Host 를 ~/Applications 에 설치'],
    [app('ADE Computer Use'), '맥 앱 조작 도우미(ADE Computer Use) 설치'],
    ...(!here ? [[true, '오르카가 이미 없음']] : !now ? [[false, '오르카가 꺼져 있어 남은 세션과 자동화를 알 수 없음. 켜고 이 명령을 한 번 돌려 본 뒤, 끄고 한 시간 안에 다시 하십시오']] : [
      [now.open === 0, now.open === undefined ? '오르카가 남은 세션을 답하지 않음' : `오르카에 남은 세션 ${now.open}개${now.when}`],
      [now.on?.length === 0, now.on ? `오르카에서 켜져 있는 자동화 ${now.on.length}개${now.on.length ? `: ${now.on.join(', ')}` : ''}${now.when}` : '오르카가 켜져 있는 자동화를 답하지 않음'],
      [!now.live, now.live ? '오르카가 켜져 있음. 지운 훅을 다시 써 넣으니 끈 뒤에 apply 하십시오' : '오르카를 끔'],
    ]),
    [autos.some((a) => a.on), `ADE 에서 켜 둔 자동화 ${autos.filter((a) => a.on).length}개`],
    ...(here ? await alone() : []).map((s) => [null, s]),
  ];
}

function plan() {
  const out = [];
  for (const [f, edit, what] of EDITS) {
    const path = join(home, f), d = read(path), n = d ? edit(d) : 0;
    if (n) out.push({ path: realpathSync(path), what: `${what} ${n}개`, text: `${JSON.stringify(d, null, 2)}\n` });
  }
  if (!linked()) out.push({ path: LINK, what: there(LINK) ? '다른 orca 명령이 있던 자리를 ADE 것으로' : '새 앱 밖에서도 orca 명령이 ADE 로 가게', link: OURS });
  return out;
}

function apply() {
  const todo = plan();
  if (!todo.length) return console.log('고칠 것이 없습니다.');
  const dir = join(saves, new Date().toISOString().replace(/[:.]/g, '-'));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const kept = todo.map((t, i) => {
    const had = there(t.path), link = had?.isSymbolicLink() ? readlinkSync(t.path) : null, save = had && link === null ? `${i}-${basename(t.path)}` : null;
    if (save) copyFileSync(t.path, join(dir, save));
    return { path: t.path, save, link, mode: save ? statSync(t.path).mode & 0o777 : null, wrote: t.link ? null : sum(t.text) };
  });
  // 되돌릴 길을 먼저 적어 둔다. 고치다 멈춰도 undo 가 된다
  writeFileSync(join(dir, 'kept.json'), JSON.stringify(kept, null, 2), { mode: 0o600 });
  for (const [i, t] of todo.entries()) {
    const tmp = `${t.path}.ade-tmp`;
    rmSync(tmp, { force: true });
    if (t.link) { mkdirSync(dirname(t.path), { recursive: true }); symlinkSync(t.link, tmp); } else writeFileSync(tmp, t.text, { mode: kept[i].mode });
    renameSync(tmp, t.path);
    console.log(`고침: ${t.what} (${t.path})`);
  }
  console.log(`사본: ${dir}\n되돌리기: node scripts/leave-orca.mjs undo`);
}

function undo() {
  const last = existsSync(saves) ? readdirSync(saves).filter((d) => existsSync(join(saves, d, 'kept.json'))).sort().at(-1) : null;
  if (!last) return console.log('되돌릴 사본이 없습니다.');
  const dir = join(saves, last);
  for (const k of read(join(dir, 'kept.json'))) {
    // 몇 주 뒤에 되돌리실 수도 있다. 그사이 고치신 설정을 옛 사본으로 덮으면 되찾을 길이 없다
    if (k.wrote ? !existsSync(k.path) || sum(readFileSync(k.path, 'utf8')) !== k.wrote : !linked()) { console.log(`그대로 둠(그 뒤에 달라짐): ${k.path}${k.save ? `\n  그때의 사본: ${join(dir, k.save)}` : ''}`); continue; }
    const tmp = `${k.path}.ade-tmp`;
    rmSync(tmp, { force: true });
    if (k.link !== null) symlinkSync(k.link, tmp);
    else if (k.save) { copyFileSync(join(dir, k.save), tmp); execFileSync('/bin/chmod', [k.mode.toString(8), tmp]); }
    else { rmSync(k.path, { force: true }); console.log(`지움(처음에 없던 것): ${k.path}`); continue; }
    renameSync(tmp, k.path);
    console.log(`되돌림: ${k.path}`);
  }
  renameSync(join(dir, 'kept.json'), join(dir, 'undone.json'));
}

const what = process.argv[2] ?? 'show';
if (what === 'show') {
  const now = await ready();
  console.log('준비\n' + now.map(([ok, s]) => `  ${ok ? '됨  ' : ok === null ? '참고' : '아직'} ${s}`).join('\n'));
  const todo = plan();
  console.log('\n고칠 것\n' + (todo.map((t) => `  ${t.what}\n      ${t.path}`).join('\n') || '  없습니다'));
  console.log(`\n그대로 두는 것\n  ~/orca/workspaces (진짜 저장소가 들어 있음), ~/.claude/themes/orca.json (쓰고 계신 테마), 오르카 스킬들(orca 명령으로 우리 안내를 읽음)`);
  if (now.some(([ok]) => ok === false)) console.log('\n아직인 것이 있습니다. 다 된 뒤에 apply 하십시오.');
} else if (what === 'apply') {
  const now = await ready(), no = now.filter(([ok]) => ok === false), notes = now.filter(([ok]) => ok === null);
  if (no.length && !process.argv.includes('--anyway')) { console.error(`아직 준비되지 않아 고치지 않았습니다.\n${no.map(([, s]) => `  ${s}`).join('\n')}`); process.exit(1); }
  apply();
  if (notes.length) console.log(`오르카를 지우시기 전에 볼 것\n${notes.map(([, s]) => `  ${s}`).join('\n')}`);
} else if (what === 'undo') undo();
else { console.error('쓰는 법: node scripts/leave-orca.mjs [apply|undo]'); process.exit(2); }

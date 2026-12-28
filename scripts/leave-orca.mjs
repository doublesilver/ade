// 오르카를 걷어낼 때 이 저장소 밖에서 함께 고칠 것. 오르카 앱 자체를 끄거나 지우지는 않는다. 그것은 은석님이 하신다.
//   node scripts/leave-orca.mjs          무엇이 준비됐고 무엇이 바뀌는지 보기만 한다
//   node scripts/leave-orca.mjs apply    고친다. 고친 파일은 먼저 사본을 떠 둔다
//   node scripts/leave-orca.mjs undo     마지막 사본으로 되돌린다
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const home = process.env.ADE_HOME ?? homedir(), repo = resolve(import.meta.dirname, '..'), OURS = join(repo, 'bin', 'orca');
const REAL = process.env.ADE_REAL_ORCA ?? '/Applications/Orca.app/Contents/Resources/bin/orca';
const saves = join(process.env.GYEOLJAE_STATE ?? join(home, '.local', 'state', 'gyeoljae'), 'leave-orca');
const read = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`${f}: 읽지 못했습니다(${e.message})`); } };
const orca = (...args) => { try { return JSON.parse(execFileSync(REAL, [...args, '--json'], { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] })).result; } catch { return null; } };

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
const linked = () => { try { return lstatSync(LINK).isSymbolicLink() && resolve(dirname(LINK), readlinkSync(LINK)) === OURS; } catch { return false; } };

// ── 준비됐는가
function ready() {
  const autos = read(join(dirname(saves), 'autos.json')) ?? [], theirs = orca('automations', 'list'), terms = orca('terminal', 'list');
  const on = (theirs?.automations ?? []).filter((a) => a.enabled), open = (terms?.terminals ?? []).filter((t) => t.connected);
  const app = (n) => existsSync(join(home, 'Applications', `${n}.app`));
  const orcaHere = existsSync(REAL);
  return [
    [app('ADE') && app('ADE Host'), 'ADE 와 ADE Host 를 ~/Applications 에 설치'],
    [app('ADE Computer Use'), '맥 앱 조작 도우미(ADE Computer Use) 설치'],
    [orcaHere ? terms && !open.length : true, orcaHere ? terms ? `오르카에 남은 세션 ${open.length}개` : '오르카에 남은 세션을 알 수 없음(오르카가 꺼져 있음)' : '오르카가 이미 없음'],
    [orcaHere ? theirs && !on.length : true, orcaHere && !theirs ? '오르카 자동화가 켜져 있는지 알 수 없음' : `오르카에서 켜져 있는 자동화 ${on.length}개${on.length ? `: ${on.map((a) => a.name).join(', ')}` : ''}`],
    [autos.some((a) => a.on), `ADE 에서 켜 둔 자동화 ${autos.filter((a) => a.on).length}개`],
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
    return { path: t.path, save, link, mode: save ? statSync(t.path).mode & 0o777 : null };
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
  const now = ready();
  console.log('준비\n' + now.map(([ok, s]) => `  ${ok ? '됨  ' : '아직'} ${s}`).join('\n'));
  const todo = plan();
  console.log('\n고칠 것\n' + (todo.map((t) => `  ${t.what}\n      ${t.path}`).join('\n') || '  없습니다'));
  console.log(`\n그대로 두는 것\n  ~/orca/workspaces (진짜 저장소가 들어 있음), ~/.claude/themes/orca.json (쓰고 계신 테마), 오르카 스킬들(orca 명령으로 우리 안내를 읽음)`);
  if (now.some(([ok]) => !ok)) console.log('\n아직인 것이 있습니다. 다 된 뒤에 apply 하십시오.');
} else if (what === 'apply') {
  const no = ready().filter(([ok]) => !ok);
  if (no.length && !process.argv.includes('--anyway')) { console.error(`아직 준비되지 않아 고치지 않았습니다.\n${no.map(([, s]) => `  ${s}`).join('\n')}`); process.exit(1); }
  apply();
} else if (what === 'undo') undo();
else { console.error('쓰는 법: node scripts/leave-orca.mjs [apply|undo]'); process.exit(2); }

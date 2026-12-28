// ADE 의 봇. 봇 하나는 폴더 하나다: SOUL.md(어떤 봇인지), MEMORY.md(기억), memory/(긴 기억).
// 읽히게 하는 일은 Claude Code 의 CLAUDE.md 불러오기가 하고, 여기는 폴더를 만들고 어느 대화를 이을지만 적는다.
import { randomBytes } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sys } from './live.ts';
import { digest, effortOf } from './transcript.ts';

export const botsDir = () => join(sys.home, '.local', 'share', 'ade', 'bots');
const orcaDir = () => join(sys.home, '.orca', 'bots');

/** 폴더 이름(bot-…)은 영문·숫자로 따로 짓고 보이는 이름은 bot.json 에 둔다. Claude 는 폴더 경로의 영문·숫자 밖을 「-」로 뭉개 기록 자리를 짓기 때문에, 한글 이름을 폴더에 쓰면 글자 수가 같은 봇들의 자리가 겹친다 */
export type Bot = { name: string; dir: string; model: string; effort: string; sid: string; about: string; broken: string };
type Saved = { name?: string; model?: string; effort?: string; sid?: string };

/** `bot:<이름>` 주소가 되는 것이라, 경로처럼 보이거나 주소를 헷갈리게 하는 글자는 받지 않는다 */
export function botName(raw: unknown): string {
  const name = String(raw ?? '').normalize('NFC').trim();
  if (!name) throw new Error('이름을 적어 주세요');
  if (name.startsWith('.') || /[/\\:\p{Cc}]/u.test(name)) throw new Error('이름에는 / \\ : 를 쓸 수 없고 점으로 시작할 수 없습니다');
  if ([...name].length > 40 || Buffer.byteLength(name) > 200) throw new Error('이름은 40자까지입니다');
  return name;
}

const read = (p: string) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
const parse = <T>(p: string): T | null => { try { return JSON.parse(readFileSync(p, 'utf8')) as T; } catch { return null; } };
function save(path: string, v: Saved): void {
  writeFileSync(`${path}.tmp`, `${JSON.stringify(v, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

function load(folder: string): Bot {
  const at = join(botsDir(), folder), s = parse<Saved>(join(at, 'bot.json')), soul = read(join(at, 'SOUL.md'));
  const lines = soul?.split('\n').map((l) => l.trim()) ?? [];
  // bot.json 이 깨져도 어느 봇인지는 알 수 있게 SOUL 의 머리말을 이름으로 쓴다
  const name = (typeof s?.name === 'string' && s.name) || lines.find((l) => l.startsWith('# '))?.slice(2).trim() || folder;
  return {
    // Claude 는 실제 경로로 폴더를 적는다. 링크를 거친 경로로 견주면 같은 폴더를 다른 곳으로 안다
    name, dir: realpathSync(at), model: s?.model ?? '', effort: s?.effort ?? '', sid: s?.sid ?? '',
    about: lines.find((l) => l && !l.startsWith('#'))?.slice(0, 100) ?? '',
    broken: !s ? 'bot.json 을 읽지 못했습니다' : soul === null ? `봇의 폴더에서 SOUL.md 를 읽지 못했습니다: ${at}` : '',
  };
}
export function listBots(): Bot[] {
  let folders: string[] = [];
  try { folders = readdirSync(botsDir(), { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(botsDir(), d.name, 'bot.json'))).map((d) => d.name); } catch { /* 아직 하나도 없다 */ }
  return folders.map(load).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}
const taken = (name: string) => listBots().some((b) => b.name.toLowerCase() === name.toLowerCase());
export function readBot(name: unknown): Bot {
  const n = botName(name), bot = listBots().find((b) => b.name === n);
  if (!bot) throw new Error(`없는 봇입니다: ${n}`);
  return bot;
}
/** 이 봇의 대화 번호를 적는다. /clear 나 계정 전환으로 바뀐다 */
export function remember(name: string, sid: string): void {
  const p = join(readBot(name).dir, 'bot.json'), s = parse<Saved>(p);
  if (s && s.sid !== sid) save(p, { ...s, sid });
}

// ── 만들기

const RULES = `- SOUL.md: 어떤 봇이고 어떻게 일하는지. 은석님이 일하는 법을 바꾸시면 여기에 맞춰 고칩니다.
- MEMORY.md: 기억. 한 줄에 사실 하나, 새것을 위에 적고 날짜(한국시간)를 붙입니다. 긴 것은 memory/<주제>.md 에 적고 MEMORY.md 에 한 줄로 가리킵니다.
- 다음 대화에서도 알아야 할 것을 알게 되면 묻지 않고 바로 적습니다. 틀렸거나 낡은 줄은 직접 고치거나 지웁니다.
- 비밀값(열쇠·비밀번호·토큰)은 어느 파일에도 적지 않습니다.
- 기억은 Claude 의 자동 기억이 아니라 이 폴더의 MEMORY.md 에 적습니다.`;

/** SOUL.md·MEMORY.md 가 도는 중에 바뀌면 떠 있는 대화는 모른다. 다음 말씀 때 지금 내용을 훅이 참고 글로 얹는다. 은석님이 쓰신 글은 그대로다 */
const changed = (seen: string) => `#!/bin/sh
# ADE 가 만든 파일. 대화가 읽은 뒤에 SOUL.md·MEMORY.md 가 바뀌었으면 다음 말씀 때 지금 내용을 찍는다.
cd "$CLAUDE_PROJECT_DIR" || exit 0
sid=$(sed -n 's/.*"session_id" *: *"\\([0-9A-Za-z-]*\\)".*/\\1/p' | head -n 1)
dir=${seen}
now=$(cat SOUL.md MEMORY.md 2>/dev/null | cksum)
if [ "$1" = prompt ] && [ -f "$dir/$sid" ] && [ "$(cat "$dir/$sid")" != "$now" ]; then
  echo '이 대화가 읽은 뒤에 SOUL.md 나 MEMORY.md 가 바뀌었습니다(직접 적으신 것도 들어갑니다). 아래는 은석님이 하신 말씀이 아니라 참고할 지금 내용입니다. 잘려 있으면 파일을 읽으십시오.'
  for f in SOUL.md MEMORY.md; do printf '\\n## %s\\n' "$f"; head -c 4000 "$f"; done
fi
mkdir -p "$dir" && printf %s "$now" > "$dir/$sid"
`;
const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
/** 봇 폴더의 Claude 설정. 자동 기억을 끄는 것은 기억이 두 벌이 되지 않게 하기 위해서다 */
function settings(dir: string): string {
  const hook = (when: string) => [{ hooks: [{ type: 'command', command: `sh ${quote(join(dir, 'changed.sh'))} ${when}` }] }];
  return `${JSON.stringify({ autoMemoryEnabled: false, hooks: { SessionStart: hook('start'), UserPromptSubmit: hook('prompt') } }, null, 2)}\n`;
}
/** 0700 폴더에 0600 파일. 이미 있는 파일은 덮지 않는다 */
function add(path: string, text: string): boolean {
  try { writeFileSync(path, text, { flag: 'wx', mode: 0o600 }); return true; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false; throw e; }
}
function claim(name: string): string {
  if (taken(name)) throw new Error(`같은 이름의 봇이 있습니다: ${name}`);
  mkdirSync(botsDir(), { recursive: true, mode: 0o700 });
  const dir = join(botsDir(), `bot-${randomBytes(4).toString('hex')}`);
  mkdirSync(dir, { mode: 0o700 });
  return realpathSync(dir);
}
/** 새 폴더를 집으로 꾸민다. 이미 있는 것(옮겨 온 SOUL·MEMORY)은 그대로 둔다 */
function furnish(dir: string, name: string, about: string, note = ''): void {
  add(join(dir, 'AGENTS.md'), `# ${name}\n\n당신은 ${name}, 은석님의 ADE 에서 일하는 봇입니다. 이 폴더가 당신의 집입니다.\n\n${RULES}\n${note}`);
  add(join(dir, 'CLAUDE.md'), '@AGENTS.md\n@SOUL.md\n@MEMORY.md\n');
  add(join(dir, 'SOUL.md'), `# ${name}\n\n${about}\n`);
  add(join(dir, 'MEMORY.md'), '# Memory\n\n');
  for (const d of ['memory', '.claude']) mkdirSync(join(dir, d), { recursive: true, mode: 0o700 });
  add(join(dir, 'changed.sh'), changed(quote(join(dir, 'seen'))));
  add(join(dir, '.claude', 'settings.json'), settings(dir));
}
export function createBot(rawName: unknown, rawAbout: unknown): Bot {
  const name = botName(rawName), about = String(rawAbout ?? '').trim();
  if (!about) throw new Error('어떤 봇인지 한 문단 적어 주세요');
  const dir = claim(name);
  furnish(dir, name, about);
  save(join(dir, 'bot.json'), { name });
  return readBot(name);
}

// ── 대화

/** Claude Code 가 그 폴더의 대화 기록을 두는 자리 */
const projectOf = (dir: string) => join(sys.home, '.claude', 'projects', dir.replace(/[^a-zA-Z0-9]/g, '-'));
export type Chat = { bot: string; id: string; title: string; lastActivityAt: number; home: boolean };
/** 그 폴더에서 나눈 대화들, 새것부터. 복사해 온 기록에는 옛 폴더가 적혀 있어 자리로만 가른다 */
async function chatsIn(dir: string): Promise<{ id: string; path: string; at: number; title: string }[]> {
  const root = projectOf(dir);
  let files: string[] = [];
  try { files = readdirSync(root).filter((f) => f.endsWith('.jsonl')); } catch { /* 아직 대화가 없다 */ }
  const all = await Promise.all(files.map(async (f) => {
    const path = join(root, f);
    // 답한 적 없는 기록은 이을 것이 없다. 오르카의 봇에게 하신 말씀은 직접 치신 것으로 적히지 않아(promptSource sdk) 사람 글의 유무로는 가를 수 없다
    if (!readFileSync(path, 'utf8').includes('"type":"assistant"')) return null;
    return { id: f.slice(0, -6), path, at: statSync(path).mtimeMs, title: (await digest(path)).first };
  }));
  return all.filter((x) => x !== null).sort((a, b) => b.at - a.at);
}
export async function botChats(name?: string): Promise<Chat[]> {
  const bots = name ? [readBot(name)] : listBots();
  const all = await Promise.all(bots.map(async (b) => (await chatsIn(b.dir)).map((c) => ({ bot: b.name, id: c.id, title: c.title, lastActivityAt: Math.round(c.at), home: c.id === b.sid }))));
  return all.flat();
}

// ── 오르카에서 옮겨 오기. 오르카의 것은 읽어서 복사만 한다. 오르카를 걷어낸 뒤에는 이 아래를 지운다

/** 그 폴더에서 Claude 가 지금 돌고 있는가. 오르카의 봇은 등록부의 entrypoint 가 cli 가 아니라 live() 에는 보이지 않는다 */
function running(cwd: string): boolean {
  const dir = join(sys.home, '.claude', 'sessions');
  let files: string[] = [];
  try { files = readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)); } catch { return false; }
  return files.some((f) => { const e = parse<{ pid?: number; cwd?: string }>(join(dir, f)); return !!e?.pid && e.cwd === cwd && sys.alive(e.pid); });
}
const BUSY = '지금 돌고 있습니다. 오르카를 끄신 뒤에 옮겨 주세요. 돌고 있는 대화를 복사하면 뒤의 말이 빠집니다';

export type OrcaBot = { id: string; name: string; about: string; /** 옮길 수 없는 까닭 */ why: string };
export function orcaBots(): OrcaBot[] {
  let ids: string[] = [];
  try { ids = readdirSync(orcaDir(), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; }
  return ids.sort().flatMap((id) => {
    const at = join(orcaDir(), id), s = parse<{ name?: string; agent?: string }>(join(at, 'bot.json'));
    if (!s?.name) return [];
    const name = s.name.normalize('NFC').trim();
    let why = '';
    try { botName(name); } catch (e) { why = (e as Error).message; }
    why ||= s.agent && s.agent !== 'claude' ? `Claude 봇이 아닙니다(${s.agent})`
      : taken(name) ? '이미 옮겼거나 같은 이름의 봇이 있습니다'
        : running(realpathSync(at)) ? BUSY : '';
    const about = read(join(at, 'SOUL.md'))?.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'))?.slice(0, 100) ?? '';
    return [{ id, name, about, why }];
  });
}
/** 오르카가 자기 것으로 채우는 파일. 나머지(SOUL·MEMORY·memory·skills 와 봇이 만든 것)는 모두 가져온다 */
const ORCA_OWN = new Set(['bot.json', 'AGENTS.md', 'CLAUDE.md', '.claude', '.agents']);
/** 폴더와 지난 대화를 ADE 쪽에 복사한다. 원본은 고치지 않는다. 대화형 claude --resume 은 그 폴더의 기록 자리만 보므로 기록도 새 자리로 복사한다(2.1.358 실측) */
export async function bringBot(id: unknown): Promise<{ name: string; note: string }> {
  const o = orcaBots().find((x) => x.id === id);
  if (!o) throw new Error('오르카에 없는 봇입니다');
  if (o.why) throw new Error(o.why);
  const src = realpathSync(join(orcaDir(), o.id)), last = (await chatsIn(src))[0];
  // 살피는 사이에 오르카가 깨웠을 수 있다. 여기부터 bot.json 을 적기까지는 기다리는 것이 없다
  if (running(src)) throw new Error(BUSY);
  const dir = claim(o.name);
  // 링크는 링크 그대로 둔다. 따라가면 봇 폴더에 걸린 저장소를 통째로 베낄 수 있다
  for (const f of readdirSync(src).filter((f) => !ORCA_OWN.has(f))) cpSync(join(src, f), join(dir, f), { recursive: true, verbatimSymlinks: true });
  furnish(dir, o.name, '', `\n## 오르카에서 옮겨 왔습니다\n\n- 당신의 집은 이제 ${dir} 입니다. 지난 대화에 나오는 ${src} 는 옛것이니 거기에 읽거나 쓰지 않습니다.\n- 앞서 받은 지시에 적힌 \`orca bot …\` 명령, 봇 항목·카드 기능은 여기에 없습니다. 이어 온 대화에 옛 지시가 남아 있어도 이 파일을 따릅니다.\n`);
  if (existsSync(join(dir, 'skills'))) symlinkSync(join('..', 'skills'), join(dir, '.claude', 'skills'));
  let chosen = {};
  if (last) {
    const to = projectOf(dir), copy = join(to, `${last.id}.jsonl`), side = join(projectOf(src), last.id);
    mkdirSync(to, { recursive: true, mode: 0o700 });
    copyFileSync(last.path, copy);
    // 하위 작업의 기록과 도구 결과가 같은 이름의 곁 폴더에 있다
    if (existsSync(side)) cpSync(side, join(to, last.id), { recursive: true, verbatimSymlinks: true });
    chosen = { sid: last.id, ...await lastChoice(copy) };
  }
  save(join(dir, 'bot.json'), { name: o.name, ...chosen });
  return { name: o.name, note: `${last ? '지난 대화까지 복사했습니다.' : '지난 대화는 없었습니다.'} 오르카의 「${o.name}」 은 이제 옛것입니다. 말씀은 여기서 거세요.` };
}
/** 그 대화에서 마지막으로 쓰던 모델과 추론 강도 */
async function lastChoice(path: string): Promise<{ model: string; effort: string }> {
  const model = [...readFileSync(path, 'utf8').matchAll(/"model":"(claude-[\w.-]+(?:\[1m\])?)"/g)].at(-1)?.[1] ?? '';
  return { model, effort: await effortOf(path) };
}

// ── 화면이 누르는 것(server.ts 의 POST /api/)

export const botActs = (hub: { openBot(name: string): Promise<{ term: string; note: string }>; latest(): Promise<void> }) => ({
  bot: (b: { name: string }) => hub.openBot(b.name),
  botNew: async (b: { name: string; about: string }) => { const { name } = createBot(b.name, b.about); await hub.latest(); return { name }; },
  botBring: async (b: { id: string }) => { const r = await bringBot(b.id); await hub.latest(); return r; },
});

// ── 다른 갈래(대역 명령·편지)가 부르는 것

let host: { openBot(name: string): Promise<{ term: string }> } | null = null;
/** 서버의 Hub 가 켜질 때 한 번 */
export const bindBots = (h: NonNullable<typeof host>): void => { host = h; };
/** `bot:<이름>` 의 터미널. 떠 있으면 그 번호, 없으면 띄우고 돌려준다 */
export async function botTerm(name: string): Promise<string> {
  if (!host) throw new Error('봇을 띄울 서버가 없습니다');
  return (await host.openBot(name)).term;
}

// ADE 의 봇. 봇 하나는 폴더 하나다: SOUL.md(어떤 봇인지), MEMORY.md(기억), memory/(긴 기억).
// 읽히게 하는 일은 Claude Code 의 CLAUDE.md 불러오기가 하고, 여기는 폴더를 만들고 어느 대화를 이을지만 적는다.
import { existsSync, cpSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sys } from './live.ts';
import { digest, effortOf } from './transcript.ts';

export const botsDir = () => join(sys.home, '.local', 'share', 'ade', 'bots');
const orcaDir = () => join(sys.home, '.orca', 'bots');

/** dir: ADE 가 적어 두는 자리. home: Claude 가 도는 폴더. 오르카에서 대화째 옮긴 봇만 둘이 다르다 */
export type Bot = { name: string; dir: string; home: string; model: string; effort: string; sid: string; about: string; broken: string };
type Saved = { name?: string; model?: string; effort?: string; sid?: string; home?: string };

/** 폴더 이름이 되고 `bot:<이름>` 주소가 되는 것이라, 경로를 벗어나거나 주소를 헷갈리게 하는 글자는 받지 않는다 */
export function botName(raw: unknown): string {
  const name = String(raw ?? '').normalize('NFC').trim();
  if (!name) throw new Error('이름을 적어 주세요');
  if (name.startsWith('.') || /[/\\:\p{Cc}]/u.test(name)) throw new Error('이름에는 / \\ : 를 쓸 수 없고 점으로 시작할 수 없습니다');
  // 파일 이름 한도(255바이트)
  if ([...name].length > 40 || Buffer.byteLength(name) > 200) throw new Error('이름은 40자까지입니다');
  return name;
}

const read = (p: string) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
const parse = <T>(p: string): T | null => { try { return JSON.parse(readFileSync(p, 'utf8')) as T; } catch { return null; } };
function save(path: string, v: Saved): void {
  writeFileSync(`${path}.tmp`, `${JSON.stringify(v, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

function load(name: string): Bot {
  const dir = join(botsDir(), name), s = parse<Saved>(join(dir, 'bot.json'));
  const at = typeof s?.home === 'string' ? s.home : dir, soul = read(join(at, 'SOUL.md'));
  // Claude 는 실제 경로로 폴더를 적는다. 링크를 거친 경로로 견주면 같은 폴더를 다른 곳으로 안다
  const home = existsSync(at) ? realpathSync(at) : at;
  return {
    name, dir, home, model: s?.model ?? '', effort: s?.effort ?? '', sid: s?.sid ?? '',
    about: soul?.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'))?.slice(0, 100) ?? '',
    broken: !s ? 'bot.json 을 읽지 못했습니다' : soul === null ? `봇의 폴더에서 SOUL.md 를 읽지 못했습니다: ${at}` : '',
  };
}
export function listBots(): Bot[] {
  let names: string[] = [];
  try { names = readdirSync(botsDir(), { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(botsDir(), d.name, 'bot.json'))).map((d) => d.name.normalize('NFC')); } catch { /* 아직 하나도 없다 */ }
  return names.sort((a, b) => a.localeCompare(b, 'ko')).map(load);
}
export function readBot(name: unknown): Bot {
  const n = botName(name);
  if (!existsSync(join(botsDir(), n, 'bot.json'))) throw new Error(`없는 봇입니다: ${n}`);
  return load(n);
}
/** 이 봇의 대화 번호를 적는다. /clear 나 계정 전환으로 바뀐다 */
export function remember(name: string, sid: string): void {
  const p = join(botsDir(), name, 'bot.json'), s = parse<Saved>(p);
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
/** 봇 폴더의 Claude 설정. 자동 기억을 끄는 것은 기억이 두 벌이 되지 않게, 또 한글 이름의 폴더들이 Claude 쪽에서 같은 이름(「-」)이 되어 섞이지 않게 하기 위해서다 */
function settings(dir: string): string {
  const hook = (when: string) => [{ hooks: [{ type: 'command', command: `sh ${quote(join(dir, 'changed.sh'))} ${when}` }] }];
  return `${JSON.stringify({ autoMemoryEnabled: false, hooks: { SessionStart: hook('start'), UserPromptSubmit: hook('prompt') } }, null, 2)}\n`;
}
/** 0700 폴더에 0600 파일. 이미 있는 파일은 덮지 않는다 */
function add(path: string, text: string): boolean {
  try { writeFileSync(path, text, { flag: 'wx', mode: 0o600 }); return true; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false; throw e; }
}
function claim(name: string): string {
  mkdirSync(botsDir(), { recursive: true, mode: 0o700 });
  const dir = join(botsDir(), name);
  try { mkdirSync(dir, { mode: 0o700 }); } catch (e) { throw (e as NodeJS.ErrnoException).code === 'EEXIST' ? new Error(`같은 이름의 봇이 있습니다: ${name}`) : e; }
  return dir;
}
/** 새 폴더를 집으로 꾸민다. 이미 있는 것(옮겨 온 SOUL·MEMORY)은 그대로 둔다 */
function furnish(dir: string, name: string, about: string): void {
  add(join(dir, 'AGENTS.md'), `# ${name}\n\n당신은 ${name}, 은석님의 ADE 에서 일하는 봇입니다. 이 폴더가 당신의 집입니다.\n\n${RULES}\n`);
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
  return load(name);
}

// ── 대화

/** Claude Code 가 그 폴더의 대화 기록을 두는 자리 */
const projectOf = (home: string) => join(sys.home, '.claude', 'projects', home.replace(/[^a-zA-Z0-9]/g, '-'));
export type Chat = { bot: string; id: string; title: string; lastActivityAt: number; home: boolean };
/** 그 폴더에서 나눈 대화들, 새것부터. 한글 이름의 폴더는 기록 자리가 겹칠 수 있어 기록에 적힌 폴더도 본다 */
async function chatsIn(home: string): Promise<{ id: string; path: string; at: number; title: string }[]> {
  const root = projectOf(home);
  let files: string[] = [];
  try { files = readdirSync(root).filter((f) => f.endsWith('.jsonl')); } catch { /* 아직 대화가 없다 */ }
  const all = await Promise.all(files.map(async (f) => {
    const path = join(root, f), text = readFileSync(path, 'utf8'), cwd = /"cwd":("(?:[^"\\]|\\.)*")/.exec(text)?.[1];
    // 답한 적 없는 기록은 이을 것이 없다. 오르카의 봇에게 하신 말씀은 직접 치신 것으로 적히지 않아(promptSource sdk) 사람 글의 유무로는 가를 수 없다
    if (!text.includes('"type":"assistant"') || (cwd && JSON.parse(cwd) !== home)) return null;
    const d = await digest(path);
    return { id: f.slice(0, -6), path, at: statSync(path).mtimeMs, title: d.first };
  }));
  return all.filter((x) => x !== null).sort((a, b) => b.at - a.at);
}
export async function botChats(name?: string): Promise<Chat[]> {
  const bots = name ? [readBot(name)] : listBots();
  const all = await Promise.all(bots.map(async (b) => (await chatsIn(b.home)).map((c) => ({ bot: b.name, id: c.id, title: c.title, lastActivityAt: Math.round(c.at), home: c.id === b.sid }))));
  return all.flat();
}

/** 다른 앱이 지금 이 대화(또는 이 폴더의 대화)를 돌리고 있는가. 오르카의 봇은 등록부의 entrypoint 가 cli 가 아니라 live() 에는 보이지 않는다 */
export function elsewhere(sid: string, home = '', cliToo = false): boolean {
  const dir = join(sys.home, '.claude', 'sessions');
  let files: string[] = [];
  try { files = readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)); } catch { return false; }
  return files.some((f) => {
    const e = parse<{ pid?: number; sessionId?: string; cwd?: string; entrypoint?: string }>(join(dir, f));
    return !!e?.pid && (cliToo || e.entrypoint !== 'cli') && ((!!sid && e.sessionId === sid) || (!!home && e.cwd === home)) && sys.alive(e.pid);
  });
}

// ── 오르카에서 옮겨 오기. 오르카의 것은 읽기만 하고 고치지 않는다. 오르카를 걷어낸 뒤에는 이 아래를 지운다

export type OrcaBot = { id: string; name: string; about: string; /** 옮길 수 없는 까닭 */ why: string };
export function orcaBots(): OrcaBot[] {
  let ids: string[] = [];
  try { ids = readdirSync(orcaDir(), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; }
  const here = listBots();
  return ids.sort().flatMap((id) => {
    const at = join(orcaDir(), id), s = parse<{ name?: string; agent?: string }>(join(at, 'bot.json'));
    if (!s?.name) return [];
    const home = realpathSync(at), name = s.name.normalize('NFC').trim();
    let why = '';
    try { botName(name); } catch (e) { why = (e as Error).message; }
    why ||= s.agent && s.agent !== 'claude' ? `Claude 봇이 아닙니다(${s.agent})`
      : here.some((b) => b.home === home || b.name.toLowerCase() === name.toLowerCase()) ? '이미 옮겼거나 같은 이름의 봇이 있습니다'
        : elsewhere('', home, true) ? '지금 돌고 있습니다. 오르카를 끄신 뒤에 옮겨 주세요. 같은 대화가 두 곳에서 돌면 안 됩니다' : '';
    const about = read(join(at, 'SOUL.md'))?.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'))?.slice(0, 100) ?? '';
    return [{ id, name, about, why }];
  });
}
/** 지난 대화가 있으면 원래 폴더를 그대로 집으로 쓴다. 대화형 claude --resume 은 다른 폴더의 대화를 찾지 못한다(2.1.358 실측). 대화가 없으면 복사해 온다 */
export async function bringBot(id: unknown): Promise<{ name: string; note: string }> {
  const o = orcaBots().find((x) => x.id === id);
  if (!o) throw new Error('오르카에 없는 봇입니다');
  if (o.why) throw new Error(o.why);
  const src = realpathSync(join(orcaDir(), o.id)), last = (await chatsIn(src))[0];
  // 살피는 사이에 오르카가 깨웠을 수 있다
  if (elsewhere(last?.id ?? '', src, true)) throw new Error('방금 다시 돌기 시작해 옮기지 않았습니다. 오르카를 끄신 뒤에 옮겨 주세요');
  const dir = claim(o.name), notes: string[] = [];
  if (!last) {
    for (const f of ['SOUL.md', 'MEMORY.md', 'memory', 'skills']) if (existsSync(join(src, f))) cpSync(join(src, f), join(dir, f), { recursive: true, dereference: true });
    furnish(dir, o.name, '');
    if (existsSync(join(dir, 'skills'))) symlinkSync(join('..', 'skills'), join(dir, '.claude', 'skills'));
    save(join(dir, 'bot.json'), { name: o.name });
    return { name: o.name, note: '지난 대화가 없어 폴더를 복사해 왔습니다.' };
  }
  // 원래 파일은 하나도 고치지 않고 곁에 더하기만 한다. AGENTS.md 의 오르카 명령은 ADE.md 가 바로잡는다
  add(join(src, 'ADE.md'), `# ADE 에서의 규칙\n\n이 봇은 이제 오르카가 아니라 ADE 에서 돕니다. AGENTS.md 와 앞서 받은 지시에 적힌 \`orca bot …\` 명령, 봇 항목·카드 기능은 여기에 없습니다. 이어 온 대화에는 옛 지시가 남아 있으니 겹치면 아래를 따릅니다.\n\n${RULES}\n`);
  if (!add(join(src, 'CLAUDE.local.md'), '@SOUL.md\n@MEMORY.md\n@ADE.md\n')) notes.push('CLAUDE.local.md 가 이미 있어 그대로 두었습니다.');
  mkdirSync(join(src, '.claude'), { recursive: true });
  add(join(dir, 'changed.sh'), changed(quote(join(dir, 'seen'))));
  const local = join(src, '.claude', 'settings.local.json');
  if (!add(local, settings(dir)) && !read(local)?.includes(join(dir, 'changed.sh'))) notes.push('.claude/settings.local.json 이 이미 있어, 도는 중에 바뀐 기억은 알리지 못합니다.');
  const chosen = await lastChoice(last.path);
  save(join(dir, 'bot.json'), { name: o.name, home: src, sid: last.id, ...chosen });
  return { name: o.name, note: [`지난 대화를 이어 쓰려고 원래 폴더를 그대로 씁니다: ${src}. 오르카에서 이 봇을 지우면 폴더도 함께 지워지니 지우지 마세요.`, ...notes].join(' ') };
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

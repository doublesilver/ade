// 대역 명령들이 함께 쓰는 것: 인자 읽기, 오류, 정품과 같은 봉투.
import { randomUUID } from 'node:crypto';
import type { Crew } from '../crew.ts';
import type { DeskTerm, Room } from '../desk.ts';
import { clean, type Mail } from '../mail.ts';

export type Flags = Record<string, string | true>;
export type Call = { flags: Flags; from: string; cwd: string; stdin: string | null; signal: AbortSignal; err: (s: string) => void; /** 이 요청의 번호와, 같은 번호로 앞서 해 둔 것(terminal send 만 본다) */ request: string; again: string | null; /** 표가 있는 터미널의 번호인데 그 표 없이 불렀다 */ unproven: (term: string) => boolean };
/** taken 은 이번에 읽은 것으로 친 편지. 답을 못 건네면 되돌린다. fail 이 있으면 결과를 내면서도 실패로 끝난다. keep 은 요청 번호에 적어 둘 것(없으면 out) */
export type Done = { out: string; taken?: string[]; code?: number; fail?: { code: string; message: string }; keep?: string };
export type Command = {
  use: string;
  /** 받는 인자. --json·--help·--full·--environment 는 늘 받는다 */
  flags: string[];
  /** 앞에 -- 가 없는 인자가 들어갈 자리 */
  pos?: string;
  /** pos 다음 자리 */
  pos2?: string;
  /** 두 번 하면 안 되는 일. 요청 번호를 적어 둔다 */
  once?: true;
  run(c: Call): Promise<Done>;
};
export type Commands = Record<string, Command>;
/** 명령들이 기대는 것 */
export type Kit = { room: Room; mail: Mail; crew: Crew; keepaliveMs: number };

export class Fail extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
export const bad = (m: string) => new Fail('invalid_argument', m);
export const notOurs = (id: string, hint = '') => new Fail('terminal_not_found', `${id}: 새 앱에서 연 세션이 아닙니다.${hint}`);
/** 살아 있는 터미널. 목록을 못 읽어 안 보이는 것을 닫혔다고 하면, 부른 세션은 같은 것을 또 연다 */
export async function found({ room, mail }: Kit, id: string, gone: () => Fail): Promise<DeskTerm> {
  const now = (await mail.live()).get(id);
  if (now) return now;
  const sure = await room.sure(), again = (await mail.live()).get(id);
  if (again) return again;
  throw sure ? gone() : new Fail('terminal_unknown', `${id}: 세션 목록을 읽지 못해 열려 있는지 모릅니다. 새로 열지 말고, 잠시 뒤 이 번호로 다시 보십시오.`);
}

/** 정품 오르카의 터미널에서 온 것도 받으므로 꼴만 본다. 길거나 줄바꿈이 든 주소는 표식과 편지 머리줄을 흐트러뜨린다 */
export const HANDLE = /^term_[A-Za-z0-9_-]{1,64}$/;
export const BOOL = new Set(['json', 'peek', 'unread', 'read', 'all', 'wait', 'full', 'help', 'enter', 'screen', 'interrupt', 'focus', 'tab', 'keep-open', 'force', 'delete-branch', 'enabled', 'disabled', 'fresh-session', 'reuse-session', 'tasks', 'messages', 'references', 'no-parent', 'activate', 'new-window', 'ready', 'include-remote', 'fresh', 'preamble', 'include-visual-layouts', 'agent-wait', 'now']);
const COMMON = ['json', 'help', 'full', 'environment'];

export function parse(cmd: Command, args: string[]): Flags {
  const flags: Flags = {};
  for (let i = 0; i < args.length; i++) {
    const m = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(args[i]);
    const seat = [cmd.pos, cmd.pos2].find((x) => x && flags[x] === undefined);
    if (seat && !args[i].startsWith('--')) { flags[seat] = args[i]; continue; }
    if (!m || ![...COMMON, ...(cmd.once ? ['retry-request'] : []), ...cmd.flags].includes(m[1])) throw bad(`모르는 인자입니다: ${args[i]}`);
    const [, key, inline] = m;
    if (BOOL.has(key)) flags[key] = true;
    else {
      const v = inline ?? args[++i];
      if (v === undefined) throw bad(`--${key} 에 값이 없습니다.`);
      flags[key] = v;
    }
  }
  if (flags.environment !== undefined && flags.environment !== 'local') throw bad('이 앱은 이 맥에서만 띄웁니다. --environment 는 local 만 받습니다.');
  return flags;
}
export const str = (f: Flags, k: string) => (typeof f[k] === 'string' ? f[k] : undefined);
export function need(f: Flags, k: string): string {
  const v = str(f, k);
  if (!v) throw bad(`--${k} 가 필요합니다.`);
  return v;
}
export function count(f: Flags, k: string, none: number): number {
  const v = str(f, k);
  if (v === undefined) return none;
  if (!/^[1-9]\d*$/.test(v)) throw bad(`--${k} 는 1 이상의 정수여야 합니다.`);
  return Number(v);
}
const BODY_MAX = 64 * 1024;
/** --글 이나 --글-file. 파일은 bin/orca 가 부른 쪽에서 읽어 stdin 으로 보낸다 */
export function text(c: Call, k: string): string {
  if (c.flags[k] !== undefined && c.flags[`${k}-file`] !== undefined) throw bad(`--${k} 와 --${k}-file 중 하나만 쓰십시오.`);
  const v = c.flags[`${k}-file`] !== undefined ? c.stdin ?? '' : str(c.flags, k) ?? '';
  if (Buffer.byteLength(v) > BODY_MAX) throw bad('본문이 64KiB 를 넘습니다. 파일로 두고 경로를 보내십시오.');
  return v;
}
/** 고른 것 가운데 하나인가 */
export function one<T extends string>(f: Flags, k: string, all: readonly T[], none: T): T {
  const v = (str(f, k) ?? none) as T;
  if (!all.includes(v)) throw bad(`--${k} 는 ${all.join(', ')} 중 하나여야 합니다.`);
  return v;
}

const runtimeId = randomUUID();
/** 터미널·작업 폴더·자동화 쪽 봉투 */
export const wrap = (f: Flags, result: object, asText: string): Done => ({ out: f.json ? JSON.stringify({ id: randomUUID(), ok: true, result, _meta: { runtimeId } }, null, 2) : asText });
export const runtime = runtimeId;
/** 비어 있는 것을 뺀다. 정품도 없는 값은 열쇠째 뺀다 */
export const lean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)) as T;
const word = (v: unknown) => (typeof v === 'string' ? (/^[^\s"]+$/.test(v) ? v : JSON.stringify(v)) : JSON.stringify(v));
/** 정품의 글 판: 이름=값 한 줄. 세션들이 여기서 번호를 뽑아 쓴다 */
export const pairs = (o: object): string => Object.entries(o).map(([k, v]) => `${k}=${Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.map((x) => JSON.stringify(x)).join(',') : word(v)}`).join(' ');
/** 지휘·편지 쪽 봉투. rows 를 주면 글 판은 한 줄에 하나씩 */
export const plain = (f: Flags, result: object, asText = pairs(result)): Done => ({ out: f.json ? JSON.stringify({ ok: true, result }) : clean(asText) });
export const lines = (f: Flags, result: object, rows: object[], none: string, tail: object = {}): Done => plain(f, result, [...(rows.length ? rows.map(pairs) : [none]), ...(Object.keys(tail).length ? [pairs(tail)] : [])].join('\n'));

/** 명령을 부른 터미널. ADE 에서 연 세션이어야 한다 */
export async function caller({ mail }: Kit, c: Call): Promise<string> {
  const id = str(c.flags, 'from') || c.from;
  if (!id) throw new Fail('no_active_sender_terminal', '부른 터미널을 알 수 없습니다(ORCA_TERMINAL_HANDLE 이 비어 있음). --from 에 본인 주소를 적어도 됩니다.');
  if (!HANDLE.test(id)) throw bad('보낸 곳 주소의 꼴이 맞지 않습니다. term_ 뒤에 영문자·숫자·_·- 로 64자까지입니다.');
  if (!(await mail.live()).has(id)) throw notOurs(id);
  return id;
}
/** 열려 있는 세션의 폴더들 */
export const folders = async (k: Kit) => [...(await k.mail.live()).values()].map((t) => t.folder);

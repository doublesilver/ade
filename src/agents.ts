// 띄울 수 있는 세션 셋(Claude·Codex·Antigravity)과, 지시를 건네며 띄우는 한 줄.
// 셋의 입력 칸 모양이 달라 뜬 뒤에 치지 않는다. 지시는 파일에 적고 시작 인자로 넘긴다. 셸이 글을 건드리지 않고, 일부만 들어가는 일도 없다.
import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { shell } from './launch.ts';

export type Agent = 'claude' | 'codex' | 'antigravity';
export const AGENTS: Record<Agent, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
export type Setup = { model?: string; effort?: string; /** 셸에 그대로 칠 덧붙임. 부르는 쪽이 꼴을 먼저 본다 */ args?: string; /** 여럿을 한꺼번에 띄운다. ccr 이 크롬 창을 줄줄이 열지 않게 끈다 */ many?: boolean };

/** 터미널의 PATH 와 같은 자리에서 찾는다(launch.ts 의 spec). 시험에서 바꿔 끼운다 */
export const paths = { dirs: [join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'] };
const bin = (a: Agent) => ({ claude: shell.claude.split(' ')[0], codex: 'codex', antigravity: 'agy' })[a];
const runs = (p: string) => { try { accessSync(p, constants.X_OK); return true; } catch { return false; } };
export const installed = (a: Agent): boolean => { const b = bin(a); return b.startsWith('/') ? runs(b) : paths.dirs.some((d) => runs(join(d, b))); };

const NAMES = '(claude(?:-b)?|ccr|codex|agy|antigravity|gemini)(?=\\s|$)';
/** 앞에서 도는 이 프로그램이, 친 글을 말로 알아듣는 세션인가. 다 뜬 Claude 는 등록부로 알므로 여기 오는 것은 아직 뜨는 중이다 */
export const speaks = (front: string): 'claude' | 'other' | '' => { const n = new RegExp(`(?:^|[\\s/])${NAMES}`).exec(front)?.[1]; return !n ? '' : /^c(?:laude|cr)/.test(n) ? 'claude' : 'other'; };
/** 셸에 칠 이 글이 세션을 띄우는가. 할 말까지 건네면 said 다. 그 말에는 표식이 없어 은석님 말씀으로 읽힌다 */
export function launching(cmd: string): { said: boolean } | null {
  const m = new RegExp(`(?:^|[;&|(\\n])\\s*(?:(?:\\w+=\\S*|exec|env|nohup|command|time)\\s+)*(?:\\S*/)?${NAMES}`).exec(cmd);
  return m && { said: m[0].startsWith('|') || /["'][^"']*\s|\$\(|`|<|[^\x00-\x7f]/.test(cmd.slice(m.index + m[0].length)) };
}

/** 모델 이름과 강도는 셸에 친다. 이 꼴을 벗어나면 명령이 섞일 수 있어 받지 않는다 */
export const WORD = /^[A-Za-z0-9][\w.:/@[\]-]{0,80}$/;

/** file 에 적힌 지시를 첫 말로 건네며 띄운다. file 이 '' 이면 빈 채로 띄운다 */
export function line(a: Agent, { model = '', effort = '', args = '', many = false }: Setup, file = ''): string {
  for (const v of [model, effort]) if (v && !WORD.test(v)) throw new Error(`모델이나 강도의 꼴이 맞지 않습니다: ${v}`);
  const say = file ? `"$(cat '${file}')"` : '';
  const parts = {
    claude: [many && 'CCR_CHROME=0', shell.claude, model && `--model '${model}'`, effort && `--effort ${effort}`, args, say],
    codex: ['codex -c disable_paste_burst=true', model && `--model '${model}'`, effort && `-c model_reasoning_effort=${effort}`, args, say && `-- ${say}`],
    // 은석님이 쓰시는 agy 별칭과 같은 인자다
    antigravity: ['agy --dangerously-skip-permissions', model && `--model '${model}'`, effort && `--effort ${effort}`, args, say && `--prompt-interactive ${say}`],
  };
  return parts[a].filter(Boolean).join(' ');
}

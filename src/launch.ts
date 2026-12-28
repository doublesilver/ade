// 새 터미널을 띄우는 법. 환경은 물려받지 않고 처음부터 짠다. 부모 세션의 번호나 비밀값이 섞이면 새 세션이 남의 세션 행세를 한다.
import { homedir, tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import type { Spec } from './host.ts';
import { sealOf, stateDir } from './state.ts';
import type { Terms } from './terms.ts';

const ROOT = new URL('..', import.meta.url).pathname;
export const ORCA = join(ROOT, 'bin', 'orca');
export const COLORS = { fg: '#ffffff', bg: '#282c34' };
/** 시험에서 바꿔 끼운다. 권한을 묻지 않는 것은 은석님이 지금 쓰시는 방식 그대로이고, 어느 계정으로 띄울지는 ccr 이 고른다 */
export const shell = { file: '/bin/zsh', args: ['-l'], claude: 'ccr --dangerously-skip-permissions' };

export function spec(id: string, tab: string, cwd: string, size: { cols: number; rows: number }): Spec {
  const me = userInfo(), home = homedir();
  return {
    // ccr 이 쓰는 설정이 ~/.zshrc 에만 있어 로그인 셸을 거쳐야 한다
    id, cwd, ...size, file: shell.file, args: shell.args, tag: {}, ...COLORS,
    env: {
      HOME: home, USER: me.username, LOGNAME: me.username, SHELL: shell.file, TMPDIR: tmpdir(), LANG: 'en_US.UTF-8',
      PATH: [join(ROOT, 'bin'), join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
      TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'ADE', FORCE_HYPERLINK: '1',
      ...(process.env.SSH_AUTH_SOCK ? { SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK } : {}),
      // 정품 orca 를 불러도 이 값을 보고 우리 명령으로 넘어온다
      ORCA_CLI_COMMAND: ORCA, ORCA_TERMINAL_HANDLE: id, ORCA_PANE_KEY: `${tab}:${id.replace('term_', '')}`, ADE_SOCK: join(stateDir(), 'cli.sock'), ADE_SEAL: sealOf(id),
    },
  };
}

/** 여러 대화를 한꺼번에 되살릴 때 ccr 이 크롬 창을 줄줄이 열지 않게 끈다. 이어 띄우면 추론 강도는 기본값으로 떨어지므로 하던 대로 준다. 모델은 봇처럼 정해 둔 것이 있을 때만 */
export function command(sid = '', effort = '', model = ''): string {
  // 대화 번호는 bot.json 처럼 세션이 고칠 수 있는 파일에서도 온다. 셸에 그대로 친다
  if (sid && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sid)) throw new Error('대화 번호의 꼴이 아니라 띄우지 않았습니다. 봇이면 그 폴더의 bot.json 에서 sid 를 지워 주십시오');
  // [1m] 은 zsh 가 파일 무늬로 읽어 따옴표가 필요하다
  const flags = `${/^\w[\w.-]*(\[1m\])?$/.test(model) ? ` --model '${model}'` : ''}${/^(low|medium|high|xhigh|max)$/.test(effort) ? ` --effort ${effort}` : ''}`;
  return sid ? `CCR_CHROME=0 ${shell.claude}${flags} --resume ${sid}` : `${shell.claude}${flags}`;
}

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** 셸이 첫 줄을 그린 뒤에 친다. 먼저 치면 글자가 두 번 보인다. 늦게 떠도 글자는 잃지 않으므로 오래 기다리지 않는다 */
export async function typeWhenReady(terms: Terms, id: string, line: string, before = () => {}): Promise<void> {
  let last = '';
  for (let i = 0; i < 40; i++) {
    await sleep(100);
    const now = await terms.text(id, 5);
    if (now && now === last) break;
    last = now;
  }
  // 다른 세션이 그사이 넣은 글이 있으면 지우고 친다. 앞에 남아 있으면 없는 명령이 된다
  before();
  await terms.type(id, `\x15${line}\r`);
}

// Claude 의 입력 칸을 화면에서 읽는다. Claude 의 화면 모양(2.1.357 에서 잰 것)에 기대는 곳은 여기뿐이다.

/** 화면은 좁으면 글을 접으므로 빈칸을 모두 빼고 견준다 */
export const squeeze = (s: string): string => s.replace(/\s+/g, '');

export type Prompt = {
  /** 쓰다 만 글. 입력 칸이 안 보이면(기록 보기, 고르는 창 …) null */
  draft: string | null;
  /** 셸 명령 칸(!)이다. 여기에 넣은 글은 명령으로 실행된다 */
  shell: boolean;
  /** Ctrl+S 로 치워 둔 글이 있다. 자리는 하나뿐이라 또 치우면 먼저 것이 사라진다 */
  stashed: boolean;
  /** 창이 떴는데 입력 칸에 글이 남아 있어 창에 답을 못 하는 상태 */
  blocked: boolean;
  /** 입력 칸 밖의 화면(빈칸을 뺀 것) */
  rest: string;
};

/** 위 줄금인가. 칸이 좁고 세션 이름이 길면 이름이 줄을 다 채워, 앞의 ─ 가 하나만 남거나 아예 없다(2.1.358 에서 잼). 그때는 바로 아래가 입력 칸의 첫 줄인지까지 본다 */
const top = (l: string, below: string) => /^─{3}.*─$/.test(l) || (/^─{0,2} \S.* ─$/.test(l) && /^[❯!]/.test(below));

/** 입력 칸은 화면 맨 아래 두 줄금 사이에 있고, 위 줄금에는 세션 이름이 적히기도 한다. 쓴 글 속의 줄금은 들여 써진다.
 *  글이 길어 첫 줄이 말려 올라가면 ❯ 가 안 보이고, 위 줄금에 「↑ 2 more」가 적힌다 */
function find(screen: string): { ls: string[]; from: number; to: number } | null {
  const ls = screen.split('\n'), to = ls.findLastIndex((l) => /^─{10,}$/.test(l.trimEnd())), from = ls.slice(0, Math.max(to, 0)).findLastIndex((l, i) => top(l.trimEnd(), ls[i + 1]));
  if (from < 0 || !(/^[❯!]/.test(ls[from + 1]) || /↑ \d+ more/.test(ls[from]))) return null;
  // 하위 일꾼의 화면을 열어 두셨으면(아래 목록에서 main 이 비어 있음) 그 칸에 넣은 글은 일꾼에게 간다
  return ls.slice(to + 1).some((l) => /^\s*❯?\s*◯ main\b/.test(l)) ? null : { ls, from, to };
}

/** solid 는 흐린 글자를 뺀 화면이다. 자리 표시와 추천 글은 흐리므로, 여기에 남은 것만 진짜로 쓴 글이다. plain 은 보이는 그대로 */
export function prompt(solid: string, plain = solid): Prompt {
  const s = find(solid), p = find(plain), text = s && s.ls.slice(s.from + 1, s.to).join('\n').trim();
  return {
    draft: text?.startsWith('❯') ? text.slice(1).trim() : text, shell: !!text?.startsWith('!'),
    stashed: !!p?.ls[p.from - 1]?.includes('draft stashed'),
    blocked: !!p && squeeze(p.ls.slice(Math.max(0, p.from - 4), p.from).join('')).includes('Sendorclearyourmessage'),
    rest: squeeze(p ? [...p.ls.slice(0, p.from), ...p.ls.slice(p.to + 1)].join('') : plain),
  };
}

/** 붙여 넣은 글 속의 줄바꿈과 ⌥Enter 는 보낸 것이 아니고, 화살표 같은 것은 글이 아니다 */
const strokes = (d: string) => d.replace(/\x1b\[200~[\s\S]*?\x1b\[201~|\x1b\r/g, 'x').replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|.)/g, '');
/** d 를 치셔서 무언가를 보내셨는가 */
export const entered = (d: string): boolean => strokes(d).includes('\r');
/** d 를 치신 뒤 보내지 않은 글이 남았는가. 입력 칸을 읽을 수 없는 셸이나 프로그램에서 쓴다. was 는 치시기 전의 답 */
export function halfway(d: string, was: boolean): boolean {
  const s = strokes(d), sent = Math.max(...['\r', '\x03', '\x15'].map((c) => s.lastIndexOf(c)));
  return /[^\x00-\x1f\x7f]/.test(s.slice(sent + 1)) || (sent < 0 && was);
}

const lines = new Map<string, Promise<unknown>>();
/** 한 터미널에 기계가 글을 넣는 일은 한 번에 하나씩만 한다. 답과 우편 알림이 함께 들어가면 글이 섞인다 */
export function inTurn<T>(term: string, f: () => Promise<T>): Promise<T> {
  const next = (lines.get(term) ?? Promise.resolve()).then(f, f);
  lines.set(term, next);
  void next.finally(() => { if (lines.get(term) === next) lines.delete(term); }).catch(() => {});
  return next;
}

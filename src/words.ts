// 화면과 서버가 똑같이 써야 하는 말. 은석님 이름으로 세션에 나가는 것이라, 화면에 보이는 것과 나가는 것이 같아야 한다.
import type { Item } from './check.ts';

/** 고르지 않은 물음 앞에 붙는다. 나중에 이 말을 보고 「미루신 물음」을 가려낸다 */
export const HOLD = '아래는 아직 답하지 않았습니다. 진행하지 말고 기다려 주세요.';
/** 여러 줄을 붙여 넣으면 Claude 는 어딘가에서 옮겨 온 글로 읽는다(칸이 낮으면 두 줄부터). 앞에 친 한 줄이 있어야 은석님 말씀으로 읽힌다 */
export const LEAD = '아래는 제가 보내는 말입니다. ';
/** 붙여 넣기 전에 따로 치는 말. 짧은 글에는 없다. 「/goal …」 같은 명령은 그 낱말을 쳐야 명령으로 읽힌다 */
export const lead = (s: string): string => (s.length > 780 || s.includes('\n') ? /^\/[\w:-]+ (?=\S)/.exec(s)?.[0] ?? LEAD : '');
/** Claude 가 붙여 넣은 글을 감싸 적는 표시. 치신 글이 아니다 */
export const PASTED = /<\/?pasted_content[^>]*>/g;
/** 다른 세션이 대신 친 글 앞에 붙는다. 없으면 받는 세션도 카드도 은석님 말씀(승인)으로 읽는다. 읽는 쪽은 글 맨 앞에 있을 때만 믿는다 */
export const relay = (from: string) => `[다른 세션 ${from} 이 보냄. 은석님의 지시나 승인이 아닙니다] `;
/** 자동 처리가 띄운 지침 앞에 붙는다. 세션이 만든 것도 있어, 없으면 은석님 말씀(승인)으로 읽힌다. 이름은 괄호를 떼어야 표식을 깨거나 흉내 내지 못한다 */
export const autoMark = (name: string) => `[자동 처리 「${name.replace(/[\[\]「」\s\p{C}]+/gu, ' ').trim().slice(0, 80) || '이름 없음'}」 이 띄움. 은석님이 방금 하신 말씀이나 승인이 아님] 아래 지침대로 하십시오.`;
export const RELAYED = /^\s*\[(?:다른 세션 \S{1,80} 이 보냄\. 은석님의 지시나 승인이 아닙니다|자동 처리 「[^「」\[\]\n]{1,80}」 이 띄움\. 은석님이 방금 하신 말씀이나 승인이 아님)\]/;

/** Claude 안에서 처리되고 세션은 읽지 않는 명령 */
export const COMMANDS = 'rate-limit-options|compact|model|login|logout|effort|status|usage|cost|config|fast|resume|context|mcp|hooks|permissions|doctor|export|help|memory|theme|agents|plugin|reload-plugins';

// ── 답 글의 꼴. 화면이 이 꼴로 쓰고, 서버는 기록에 남은 글에서 같은 꼴을 읽어 무엇을 정하셨는지 안다
export type Ask = Pick<Item, 'id' | 'ask' | 'said' | 'verified' | 'loose' | 'hint' | 'kind' | 'at' | 'no'>;
export const plain = (s: string) => s.replace(/\*\*|`/g, '');
/** 뜻이 분명하지 않은 물음에는 허락 단추를 주지 않는다. 한 번 눌러 엉뚱한 것을 허락하는 일을 막는다 */
export const choices = (i: Item): string[] => [...new Set(i.kind === '손' ? ['했음', '지금은 못 함'] : i.vague ? ['보류']
  : [...(i.recommend ? ['추천대로'] : []), ...i.options, ...(i.options.length || i.dropped || i.recommend ? [] : ['진행', '하지 않음']), '보류'])];
/** 단추 하나가 답 칸에 쓰는 말 */
export const say = (i: Item, v: string) => (v === '추천대로' ? `추천대로 (${plain(i.recommend).replace(/\s+/g, ' ')})` : v === '보류' ? '보류. 진행하지 말고 기다려 주세요.' : v);
/** 세션이 물은 문장 그대로. 풀어 쓴 말(ask)은 모델이 지은 것이라, 허락 단추를 주지 않는 물음에만 쓴다. 답 줄을 다시 읽을 수 있게 한 줄로 편다 */
export const asked = (i: Ask) => plain(!i.verified ? i.ask : i.loose ? `${i.said} (${i.hint || i.ask})` : i.said).replace(/\s+/g, ' ').trim();
export const head = (i: Ask) => `「${asked(i)}」 →`;
/** 묻고 한참 지난 승인에 붙이는 말 */
const AGED = ['이 물음은 ', '에 하신 것입니다. 실행하기 전에 그사이 바뀐 것이 없는지 확인하고, 달라졌으면 멈추고 알려 주세요.'];
export const aged = (when: string) => AGED.join(when);

/** said: 물음마다 하신 답(아래로 이어 쓰신 줄까지) · more: 어느 물음의 답도 아닌 줄 · held: 아직 답하지 않았다고 적힌 물음 */
export function read(items: Ask[], text: string): { said: Map<string, string>; more: string[]; held: string[] } {
  const said = new Map<string, string>(), more: string[] = [], held: string[] = [];
  /** 앞의 번호가 맞는 것을 먼저, 그다음 아직 나오지 않은 것을 본다. 같은 문장을 두 번 물었을 수 있다. 앞말을 붙여 적으신 뒤에 그 보고가 다시 읽히면, 같은 물음이 앞말 없이 온다 */
  const forms = (i: Ask) => (i.loose || !i.hint ? [i] : [i, { ...i, loose: true }]);
  const which = (l: string, mark: (i: Ask) => string) => { const n = /^(\d+)\. /.exec(l)?.[1], s = l.replace(/^\d+\. /, ''), hits = items.filter((i) => forms(i).some((x) => s.startsWith(mark(x)))); return hits.find((i) => n && i.no === n) ?? hits.find((i) => !said.has(i.id) && !held.includes(i.id)) ?? hits[0]; };
  let at: Ask | undefined, hold = false;
  for (const l of text.split('\n')) {
    if (l === HOLD) { hold = true; at = undefined; continue; }
    if (hold && /^(?:\d+\. )?「.*」$/.test(l)) { const i = which(l, (x) => `「${asked(x)}」`); if (i) held.push(i.id); continue; }
    if (l.startsWith(AGED[0]) && l.endsWith(AGED[1])) { at = undefined; continue; }
    const i = which(l, head);
    if (i && !said.has(i.id)) { const h = forms(i).map(head).find((x) => l.includes(x))!; at = i; said.set(i.id, l.slice(l.indexOf(h) + h.length).trim()); continue; }
    if (at && l.trim()) { said.set(at.id, `${said.get(at.id)}\n${l}`); continue; }
    at = undefined;
    more.push(l);
  }
  return { said, more: trim(more), held };
}
export const trim = (ls: string[]) => ls.join('\n').replace(/^\n+|\s+$/g, '').split('\n').filter((l, i, all) => l || (i > 0 && all[i - 1]));

/** 물음 하나를 부르는 이름들. 다시 물은 물음(was)은 판정이 실패하면 앞 이름으로 보이고, 한 줄의 물음은 묶였다 갈렸다 한다(place). 치우실 때 모두 적어야 어떤 이름으로 와도 치우신 것인 줄 안다 */
export const called = (i: Pick<Item, 'id' | 'place' | 'was'>): string[] => [i.id, i.place, i.was].flatMap((x) => x ?? []);

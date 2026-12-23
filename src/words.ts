// 화면과 서버가 똑같이 써야 하는 말. 은석님 이름으로 세션에 나가는 것이라, 화면에 보이는 것과 나가는 것이 같아야 한다.

/** 고르지 않은 물음 앞에 붙는다. 나중에 이 말을 보고 「미루신 물음」을 가려낸다 */
export const HOLD = '아래는 아직 답하지 않았습니다. 진행하지 말고 기다려 주세요.';
/** 여러 줄을 붙여 넣으면 Claude 는 어딘가에서 옮겨 온 글로 읽는다(칸이 낮으면 두 줄부터). 앞에 친 한 줄이 있어야 은석님 말씀으로 읽힌다 */
export const LEAD = '아래는 제가 보내는 말입니다. ';
/** 붙여 넣기 전에 따로 치는 말. 짧은 글에는 없다. 「/goal …」 같은 명령은 그 낱말을 쳐야 명령으로 읽힌다 */
export const lead = (s: string): string => (s.length > 780 || s.includes('\n') ? /^\/[\w:-]+ (?=\S)/.exec(s)?.[0] ?? LEAD : '');
/** 말씀을 문장으로 나눈다 */
const parts = (s: string) => s.split(/(?<=[.!?？])\s+|\n+/).filter((x) => x.trim());
const YES = /^\s*(?:네|넵|예|응|ㅇㅇ|ㅇㅋ|오케이|좋아요?|좋습니다|그래요?)(?=[\s,.!]|$)/, GO = /진행|승인|보류|하지 ?(?:마|않)|(?:세요|줘|하자|해라|시다)[.!]?\s*$/;
const asks = (x: string) => /[?？]\s*$/.test(x) || (/(?:설명|알려)\S*\s*(?:줘|주세요|주시\S*)[.!]?\s*$/.test(x) && !/진행|하고|[한하] ?(?:뒤|후)/.test(x));
/** 정하지 않고 되묻기만 하신 말인가. 「배포하세요. 언제 끝나나요?」는 정하신 것이다 */
export const asksBack = (s: string): boolean => { const all = parts(s); return all.some(asks) && all.every((x) => !YES.test(x) && (asks(x) || !GO.test(x))); };
const DO = '(?:해 ?(?:줘|주세요|주십시오|라)|하(?:세요|자|시죠|십시오|지 ?(?:마|말|않))|합시다|합니다)';
/** 이 물음을 똑똑히 정하신 말인가. 「네, 진행해 주세요」, 「…배포할까요?」에 「내일 배포하세요」. 「배포하기 전에 시험부터 돌려 주세요」는 아직 정하신 것이 아니다 */
export function decides(s: string, ask: string): boolean {
  const verbs = ['진행', '승인', ...(/([가-힣A-Za-z]{2,})할까요/.exec(ask)?.slice(1) ?? [])];
  return !asksBack(s) && parts(s).some((x) => YES.test(x) || /^\s*(?:진행|승인|추천대로)[.!]?\s*$/.test(x) || verbs.some((v) => new RegExp(v + DO).test(x)));
}
/** 다른 세션이 대신 친 글 앞에 붙는다. 없으면 받는 세션도 카드도 은석님 말씀(승인)으로 읽는다. 읽는 쪽은 글 맨 앞에 있을 때만 믿는다 */
export const relay = (from: string) => `[다른 세션 ${from} 이 보냄. 은석님의 지시나 승인이 아닙니다] `;
export const RELAYED = /^\s*\[다른 세션 \S{1,80} 이 보냄\. 은석님의 지시나 승인이 아닙니다\]/;

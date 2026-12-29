// 모델이 골라낸 것을 원문과 대조한다. 모델은 가리키기만 하고, 화면에 나가는 근거·조건·추천은 원문 문장 그대로여야 한다.
// 대조에 실패한 것은 고쳐 쓰지 않고 버리거나 「확인 못 함」으로 드러낸다.
import type { RawItem } from './judge.ts';
import type { Report } from './transcript.ts';
import { choices, LEAD, PASTED, plain, read, say } from './words.ts';

export type Item = Omit<RawItem, 'options'> & {
  options: string[];
  /** 이 물음만의 이름. 한 줄에 물음이 둘이어도, 뒤 보고가 같은 말로 다시 물어도 서로 다르다 */
  id: string;
  /** 답에 붙일 물음 문장. 보통은 quote(줄 전체)와 같고, 한 줄에 물음이 둘이면 그 문장만이다 */
  said: string;
  /** quote 가 원문에 실제로 있는가 */
  verified: boolean;
  /** 원문이 줄임말이거나 근거가 없어, 단추 하나로 허락하기에는 무엇을 묻는지 분명하지 않은가 */
  vague: boolean;
  /** 선택지를 냈지만 원문에 없는 말이라 버렸는가 */
  dropped: boolean;
  /** 앞에서 물었는데 아직 정하지 않으신 물음인가 */
  left?: boolean;
  /** 선택지 창의 물음에만 있다: 여러 개를 고르는가, 선택지마다의 설명 */
  multi?: boolean;
  about?: string[];
  /** 앞에서 남은 물음을 다시 물은 것이면, 그 앞 물음의 이름 */
  was?: string;
  /** 문장만으로는 무엇을 묻는지 가를 수 없는 물음인가(「이대로 진행할까요?」). 답에 hint 도 함께 적는다 */
  loose?: boolean;
  /** 무엇을 묻는지 알려 주는 문장. 은석님 이름으로 나가므로, 모델이 풀어 쓴 말이 아니라 세션이 그 보고에 쓴 문장이다 */
  hint?: string;
  /** 마지막 보고에서 세션이 이 물음에 붙인 번호. 카드가 따로 번호를 매기면 「2번 진행」이 세션에게는 다른 일이 된다 */
  no?: string;
  at: number;
};

const flat = (s: string) => s.replace(/[*_`#>|~\s“”"'「」『』]/g, '');
/** 문장이 원문에 글자 그대로(강조 기호·따옴표·빈칸 차이는 무시) 있는가. 「지울까요?」처럼 짧은 물음은 다른 말 속에도 들어 있기 쉬워, 한 문장과 통째로 같을 때만 인정한다 */
export const inSource = (quote: string, source: string) => {
  const q = flat(quote);
  return q.length >= 6 ? flat(source).includes(q) : /[?？]$/.test(q) && sentences(source).some((s) => flat(s) === q);
};
export const sentences = (text: string) => text.split('\n').flatMap((l) => tidy(l).split(/(?<=[.?!？])["'”」』)*_`]*\s+|\s·\s/)).map((l) => l.trim()).filter(Boolean);

const tidy = (line: string) => line.replace(/^\s*(?:[-*•>]|#+|\d+[.)])\s+/, '').replace(/^\s*\|\s*|\s*\|\s*$/g, '').replace(/\s*\|\s*/g, ' · ').trim();
/** 물음이 적힌 자리. line 은 줄 전체다 — 「23시 이후」 같은 조건은 물음 바로 옆에 붙어 있는 일이 많아 함께 보여야 한다.
 *  block 은 그 줄과 딸린 줄들(다음 번호나 제목 앞까지)로, 선택지·기한은 이 안에 있어야 인정한다. near 는 그 물음에 이르는 앞말 전부다 */
export type Spot = { at: number; row: number; line: string; block: string; near: string; no: string };
const head = (l: string) => /^(?:#+\s|\s{0,1}\d+[.)]\s|\*\*\d+[.)])/.test(l);
const numbered = (l: string) => /^(?:\s?|#+\s*)(?:\*\*)?\d+[.)](?=[\s*])|^\s*\|/.test(l);
/** 그 줄이 든 번호 항목(표는 한 줄이 한 항목)의 첫 줄. 번호 항목 밖이면 -1 */
function owner(L: string[], i: number): number {
  const top = L.slice(0, i + 1).findLastIndex((l) => /^#/.test(l) || numbered(l));
  if (top < 0 || !numbered(L[top])) return -1;
  // 빈 줄 뒤에 들여 쓰지 않고 시작한 글(굵은 글도)은 목록이 끝난 뒤의 말이다. 번호가 제목에 붙었으면 다음 제목까지가 그 항목이다
  return !/^#/.test(L[top]) && L.slice(top + 1, i + 1).some((l, n) => !L[top + n].trim() && /^(?:\*\*|[^\s\-*•>])/.test(l)) ? -1 : top;
}
const numberOf = (L: string[], i: number) => /^\s*(?:#+\s*)?(?:\*\*)?(\d+)[.)]|^\s*\|\s*(\d+)\s*\|/.exec(L[owner(L, i)] ?? '')?.slice(1).find(Boolean) ?? '';
/** 추천이 이 물음에 대한 것인가. 다른 번호 항목에 적힌 추천을 옮겨 오면 「추천대로」 한 번으로 엉뚱한 답이 나간다 */
function forThis(recommend: string, spot: Spot | undefined, reports: Report[]): boolean {
  const L = spot ? reports.find((r) => r.at === spot.at && r.text.includes(spot.block))?.text.split('\n') : undefined;
  if (!spot || !L) return false;
  const rows = L.flatMap((l, i) => (inSource(recommend, l) ? [i] : [])), mine = owner(L, spot.row);
  if (!rows.length) return inSource(recommend, spot.block);
  // 번호 밖에서 물었으면, 스스로 묻지 않는 번호 항목은 고르시라고 늘어놓은 것이다
  return rows.some((i) => { const o = owner(L, i); return o === -1 || o === mine || (mine === -1 && !/까요|[?？]/.test(L.slice(o, i + 1).join(' '))); });
}
/** 인용이 나오는 자리 모두, 오래된 것부터 */
export const spots = (quote: string, reports: Report[]): Spot[] => reports.flatMap((r) => {
  if (!inSource(quote, r.text)) return [];
  const L = r.text.split('\n'), rows = L.flatMap((l, i) => (inSource(quote, l) ? [i] : []));
  // 여러 줄에 걸친 문장은 한 줄로 찾을 수 없다
  if (!rows.length) return [{ at: r.at, row: -1, line: tidy(quote), block: r.text, near: r.text, no: '' }];
  return rows.map((i, n) => {
    let end = i + 1;
    while (end < L.length && end < i + 14 && !head(L[end])) end++;
    const block = L.slice(Math.max(0, i - 2), end).join('\n'), top = owner(L, i);
    // 앞말은 번호나 제목부터, 없으면 앞 자리의 다음 줄부터다
    const from = top < 0 ? Math.max((rows[n - 1] ?? -1) + 1, L.slice(0, i + 1).findLastIndex((l) => /^#/.test(l))) : top;
    return { at: r.at, row: i, line: tidy(L[i]), block, near: L.slice(from, i + 1).join('\n'), no: numberOf(L, i) };
  });
});

// 한글 받침을 떼어 「켠다」와 「켤까요」, 「닫기」와 「닫을까요」를 같은 줄기로 본다
const open = (s: string) => s.toLowerCase().replace(/[가-힣]/g, (c) => { const n = c.charCodeAt(0) - 0xac00; return String.fromCharCode(0xac00 + n - (n % 28)); });
const TAIL = /(?:하기|한다|합니다|할게요|하세요|해요|으로|에서|까지|부터|만|로|을|를|은|는|이|가|에|의|도|와|과|기|함|음|다)$/;
const stems = (s: string) => s.split(/[^0-9A-Za-z가-힣]+/).filter(Boolean).map((w) => (w.length > 1 ? w.replace(TAIL, '') || w : w));
/** 선택지의 낱말이 모두 물음 근처 원문에 나오는가. 하나라도 없으면 모델이 보탠 말로 본다 */
export const knownOption = (option: string, block: string) => {
  const src = open(block);
  // 「17일」 속의 「7일」을 같은 말로 보지 않는다
  return stems(option).every((w) => (/^\d/.test(w) ? new RegExp(`(?<![\\d.,])${open(w)}`).test(src) : src.includes(open(w))));
};
/** 풀어 쓴 물음에만 있는 낱말. 「이대로 진행할까요?」처럼 문장이 같은 물음은 이것으로 가른다. 말끝은 같은 물음이라도 「배포할까요」 「배포해도 될까요」처럼 달라지므로 떼고 본다 */
const gist = (ask: string, said: string) => {
  const src = open(said);
  return stems(ask).map((w) => w.replace(/(?<=[가-힣]{2})[하할한해했합][가-힣]{0,5}$/, '')).filter((w) => w.length > 1 && !/(?:까요|세요|나요|니까|시오|는지|을지|려고)$/.test(w) && !src.includes(open(w)));
};
const shared = (words: string[], s: string) => { const src = open(s); return words.filter((w) => src.includes(open(w))).length; };
/** 「1번으로 진행할지 알려 주세요」처럼 짧은 물음은 보고가 몇 번 지나면 무엇에 대한 것인지 모른다. 이보다 길면 문장만으로 찾을 수 있다 */
const SHORT = 30, CLUE = 90;
/** 물음만 보아서는 모르는 것을 hint 가 알려 주는가. 알맹이가 절반 넘게 맞지 않는 문장은 엉뚱한 말이다 */
export const bare = (i: Item) => { const words = gist(i.ask, i.said); return flat(i.said).length <= SHORT && !!i.hint && shared(words, i.hint) * 2 > words.length; };
/** 물음의 앞말에서, 거기 없으면 그 보고에서 알맹이가 가장 많이 나오는 문장. 묻는 문장은 고르지 않는다. 다른 물음까지 허락하신 글이 된다 */
function clue(ask: string, spot: Spot, reports: Report[]): string {
  const words = gist(ask, spot.line), most = Math.floor(words.length / 2) + 1;
  const pick = (text: string, least: number) => {
    const all = sentences(text).filter((s) => !ASKS.test(s) && !/[?？]/.test(s) && !inSource(s, spot.line)), top = Math.max(0, ...all.map((s) => shared(words, s)));
    return top >= least ? all.findLast((s) => shared(words, s) === top)! : '';
  };
  const s = words.length ? pick(spot.near, most) || pick(reports.find((r) => r.at === spot.at)?.text ?? '', Math.max(2, most)) || pick(spot.near, 1) : '', t = plain(s).replace(/\[([^\]]+)\]\([^)\s]*\)/g, '$1');
  return t.length > CLUE ? `${t.slice(0, CLUE)}…` : t;
}
/** 같은 말이 여러 자리에 있을 때 어느 자리인지 고른다. 풀어 쓴 물음에만 있는 낱말이 그 앞말에 많이 나오는 쪽, 같으면 최근 쪽.
 *  한 보고에 그런 자리가 둘이면 가르지 못한 것이다(sure 가 아니다). 거기에 번호나 단추를 주면 다른 매장의 일을 허락하게 된다 */
function choose(all: Spot[], raw: RawItem): { spot?: Spot; sure: boolean } {
  const words = gist(raw.ask, raw.quote), hits = all.map((s) => shared(words, s.near)), best = Math.max(0, ...hits);
  const top = all.filter((_, i) => hits[i] === best), spot = top.at(-1);
  return { spot, sure: !!spot && !top.some((s) => s !== spot && s.at === spot.at) && (best > 0 || all.every((s) => flat(s.line) === flat(spot.line))) };
}

const RECOMMENDS = /권합|권하|권해|추천|권장|권고|낫습|낫다|좋겠|좋습니다|안전합니다|제안합/;
const ASKS = /까요|나요|니까|겠어요|을지|할지|주세요|주십시오|주시|바랍니다|부탁|승인|결정|골라|고르|여쭙|말씀|답이 필요|허락/;
/** 이미 했는지·맞는지를 묻는 말. 이것을 「해도 될까요」로 바꾸면 안 한 일을 허락한 것이 된다. 「왜 실패했는지 더 볼까요?」는 허락을 묻는 말이다 */
const isFact = (s: string) => /(?:[셨했됐었았]는지|맞는지)[^.?!\n]{0,14}(?:알려|확인|봐|말씀|답|궁금)/.test(s) && !/까요[?？]?\W*$/.test(s);
/** 모델이 풀어 쓰며 「운영」을 보탰으면, 개발에 내겠다는 말을 운영에 내겠다는 말로 알고 허락하시게 된다 */
const LIVE = /운영|\bprod|실서버|상용/i;
const DATE = /\d{1,2}\s*[/.월-]\s*\d{1,2}|\d{1,2}일|오늘|내일|모레|[월화수목금토일]요일|이번 주|다음 주/;

const sentence = (quote: string) => tidy(quote).replace(/\*\*|`/g, '');
const numbers = (s: string) => s.match(/\d[\d,]{2,}/g) ?? [];

type Found = { i: Item; spot?: Spot };
/** 모델의 항목 하나를 원문과 맞춰 본다. reports 는 오래된 것부터, before 는 마지막 지시보다 앞선 보고다 */
export const settle = (raw: RawItem, reports: Report[], before: Report[]): Item | null => find(raw, reports, before, false, '')?.i ?? null;
/** twin 은 같은 문장의 물음이 또 있는가다. 아니면 같은 줄은 가장 최근 보고의 것만 본다. 되풀이해 물으며 앞말이 바뀌었을 수 있다 */
function find(raw: RawItem, reports: Report[], before: Report[], twin: boolean, order: string): Found | null {
  const now = spots(raw.quote, reports), past = !now.length, all = past ? spots(raw.quote, before) : now;
  const { spot, sure } = choose(twin ? all : all.filter((s) => !all.some((y) => y.at > s.at && flat(y.line) === flat(s.line))), raw);
  if (past && spot) {
    // 앞 보고에만 있는 물음은 뒤에서 다시 말했을 때만 살아 있다
    const later = reports.map((r) => r.text).join('\n'), src = open(later);
    const words = stems(raw.quote).filter((w) => w.length > 1);
    if (!numbers(raw.quote).some((n) => later.includes(n)) && words.filter((w) => src.includes(open(w))).length < 2) return null;
  }
  const quote = spot?.line ?? raw.quote, block = spot?.block ?? '';
  const every = [...before, ...reports];
  const verbatim = (s: string) => every.some((r) => inSource(s, r.text));
  const notes = raw.notes.filter((n) => verbatim(n) && !inSource(n, quote)).map((n) => sentence(n)).slice(0, 2);
  const fact = raw.kind !== '손' && isFact(raw.quote), kind = fact ? '손' : raw.kind;
  const options = kind === '손' ? [] : raw.options.filter((o) => spot && knownOption(o, block));
  return { spot, i: {
    ...raw,
    ask: fact ? sentence(raw.quote) : raw.ask,
    kind, quote, notes, options,
    recommend: RECOMMENDS.test(raw.recommend) && forThis(raw.recommend, spot, every) ? sentence(raw.recommend) : '',
    deadline: /^\d{4}-\d{2}-\d{2}$/.test(raw.deadline) && DATE.test([block, ...notes].join('\n')) ? raw.deadline : '',
    id: '', said: quote,
    verified: !!spot,
    vague: !sure || (kind !== '손' && !ASKS.test(quote)) || (LIVE.test(raw.ask) && !LIVE.test(order) && !every.some((r) => LIVE.test(r.text))),
    dropped: kind !== '손' && options.length < raw.options.length,
    at: spot?.at ?? 0,
    no: sure && spot?.at === reports.at(-1)?.at ? spot?.no : '',
    hint: spot ? clue(raw.ask, spot, every) : '',
  } };
}

/** 문장이 같은 물음끼리는 답 줄에 그 앞말을 덧붙여 가른다. 번호만으로는 하나에 답하신 뒤 남은 것이 무엇인지 모른다. 앞말로도 가르지 못하면 풀어 쓴 말을 적되, 단추로 허락하지는 못하게 한다 */
export const apart = (items: Item[]): Item[] => items.map((i) => {
  const same = items.filter((y) => y !== i && flat(y.said) === flat(i.said)), clear = !!i.hint && same.every((y) => y.hint !== i.hint);
  return !same.length ? i : { ...i, loose: true, hint: clear ? i.hint : '', vague: i.vague || !clear };
});
/** 카드의 물음들을 서로 가른다. 한 줄에 물음이 둘 있으면 답에는 그 문장만 붙이고, 같은 자리의 같은 문장이면 단추로 허락하지 못하게 한다. order 는 은석님의 마지막 지시다 */
export function settleAll(raws: RawItem[], reports: Report[], before: Report[], order = ''): Item[] {
  const all = raws.flatMap((r) => { const x = find(r, reports, before, raws.some((y) => y !== r && flat(y.quote) === flat(r.quote)), order); return x ? [{ ...x, own: sentence(r.quote) }] : []; });
  const told = all.map((x) => (all.some((y) => y !== x && flat(y.i.said) === flat(x.i.said)) ? { ...x, i: { ...x.i, said: x.own } } : x));
  const here = (x: Found, y: Found) => x.i.at === y.i.at && x.spot?.row === y.spot?.row;
  return apart(told.map((x, n) => {
    const { i, spot } = x, twins = told.filter((y) => y !== x && flat(y.i.said) === flat(i.said)), one = twins.some((y) => here(x, y));
    // 두 목록에 같은 번호가 있으면 번호로는 가리킬 수 없다
    const no = told.some((y) => y !== x && y.i.no === i.no && !here(x, y)) ? '' : i.no;
    return { ...i, no, vague: i.vague || one, id: `${i.at}|${flat(i.said)}${twins.length ? `|${one ? n : spot?.row}` : ''}` };
  }));
}

/** 답하지 않아도 되는 인사, 은석님이 아닌 분께 보낼 글 */
const NOT_MINE = /(?:더|다른|추가로|또)\s*(?:필요|궁금|도와|보실|확인하실|시키실|말씀하실|문의|질문)|(?:필요하신|궁금하신) (?:것|점|게|부분)|도와\s*드릴까요|상담창|(?:팀장|이사|대표|매니저|점주|고객|CFO)님,/;
/** 모델이 물음을 하나도 고르지 않았을 때, 마지막 보고의 끝 세 줄에 남아 있는 묻는 문장. 놓친 줄도 모르고 「끝남」으로 보내지 않기 위해서다 */
export function missed(last: Report): Item[] {
  const end = last.text.split('\n').filter((l) => l.trim()).slice(-3).filter((l) => !/^\s*(?:>|\||```)/.test(l));
  const asks = sentences(end.join('\n')).filter((q) => /(?:까요|나요|가요|어요|세요|지요|니까)[?？][)*_`]*$/.test(q) && !NOT_MINE.test(q) && q.split('「').length === q.split('」').length);
  return settleAll(asks.map((q) => ({ ask: sentence(q), quote: q, kind: '선택', recommend: '', options: [], notes: [], deadline: '' })), [last], []);
}

/** 묻거나 부탁하는 줄로 볼 만한 말. 넓게 잡는다 */
export const ASKING = /[?？]["'”」』)*\s]*$|까요|나요|니까|겠어요|할지|셔야|주세요|주십시오|주시|주실|바랍니다|부탁|승인|허락|결정|정하|골라|고르|여쭙|기다리|말씀|필요합니다/;
/** 판정 없이 글만 훑어 찾은, 물음으로 보이는 마지막 문장. 이미 물음으로 잡힌 것(found)은 하나씩 빼고 본다. 없으면 ''. 판정이 실패한 보고에만 기대므로 놓치기보다 헛잡는 쪽을 고른다 */
export function posed(text: string, found: Item[] = []): string {
  const taken = found.flatMap((i) => sentences(i.said)).map(flat);
  return sentences(text).findLast((q) => { const n = taken.indexOf(flat(q)); if (n >= 0) taken.splice(n, 1); return n < 0 && ASKING.test(q) && !NOT_MINE.test(q); }) ?? '';
}
/** 그 문장으로 여쭌 것이 그 뒤에 카드에 올랐는가. 「이대로 진행할까요?」처럼 풀어 써야 아는 물음은 문장이 같아도 다른 일일 수 있다 */
export const raised = (q: string, items: Item[]): boolean => items.some((i) => !gist(i.ask, i.said).length && sentences(i.said).some((s) => flat(s) === flat(q)));

/** 화면이 여러 줄을 붙여 넣으면 앞뒤에 표시가 붙고, 그림은 맨 앞으로 옮겨진다 */
const rowsOf = (text: string) => text.replace(LEAD.trim(), '\n').replace(PASTED, '\n').replace(/\[Image #\d+\]/g, '').split('\n').map((l) => l.trim());
/** 앞서 보여 드린 물음 가운데, 그 뒤에 하신 말씀(차례대로)으로 정하신 것이 똑똑하지 않은 것. 단추로 고르신 것은 정해졌고, 「아직 답하지 않았습니다」 아래에 적힌 것(held)은 정하지 않으셨다. 나머지(ask)는 말씨를 읽어야 안다 */
export function sift(items: Item[], texts: string[]): { held: Item[]; ask: Item[] } {
  const now = new Map<Item, 'held' | 'ask' | 'shut'>(items.map((i) => [i, 'ask']));
  for (const t of texts) {
    const { said, more, held } = read(items, rowsOf(t).join('\n'));
    for (const i of items) {
      const v = said.get(i.id);
      if (now.get(i) === 'shut') continue;
      if (v !== undefined) now.set(i, choices(i).some((x) => say(i, x) === v) ? 'shut' : 'ask');
      // 덧붙이신 말로 정하셨을 수도 있다
      else if (held.includes(i.id)) now.set(i, more.length ? 'ask' : 'held');
      else if (!said.size && !held.length) now.set(i, 'ask');
    }
  }
  const of = (s: string) => items.filter((i) => now.get(i) === s);
  return { held: of('held'), ask: of('ask') };
}
/** 뒤 보고에서 다시 물은 같은 물음인가. 문장이 같아도(한쪽이 다른 쪽을 품어도 같다고 본다) 가리키던 것이 거기 없으면 다른 물음이다 */
export function sameAsk(was: Item, now: Item): boolean {
  if (!inSource(was.said, now.quote) && !inSource(now.quote, was.said)) return false;
  // 「어드민을 운영에 배포할까요?」 뒤의 「운영에 배포할까요?」는 크롤러 이야기일 수 있다. 앞 문장에만 있는 낱말도 본다
  const own = sentences(was.said).find((s) => inSource(now.quote, s)) ?? was.said, words = [...gist(was.ask, was.said), ...gist(own, now.quote)];
  return shared(words, `${now.ask} ${now.quote}`) === words.length;
}

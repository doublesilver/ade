// 모델이 골라낸 것을 원문과 대조한다. 모델은 가리키기만 하고, 화면에 나가는 근거·조건·추천은 원문 문장 그대로여야 한다.
// 대조에 실패한 것은 고쳐 쓰지 않고 버리거나 「확인 못 함」으로 드러낸다.
import type { RawItem } from './judge.ts';
import type { Report } from './transcript.ts';
import { HOLD } from './words.ts';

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
  /** 앞에서 물었는데 은석님이 답을 미루신 물음인가 */
  left?: boolean;
  at: number;
};

const flat = (s: string) => s.replace(/[*_`#>|~\s“”"'「」『』]/g, '');
/** 문장이 원문에 글자 그대로(강조 기호·따옴표·빈칸 차이는 무시) 있는가 */
export const inSource = (quote: string, source: string) => flat(quote).length >= 6 && flat(source).includes(flat(quote));

const tidy = (line: string) => line.replace(/^\s*(?:[-*•>]|#+|\d+[.)])\s+/, '').replace(/^\s*\|\s*|\s*\|\s*$/g, '').replace(/\s*\|\s*/g, ' · ').trim();
/** 물음이 적힌 자리. line 은 줄 전체다 — 「23시 이후」 같은 조건은 물음 바로 옆에 붙어 있는 일이 많아 함께 보여야 한다.
 *  block 은 그 줄과 딸린 줄들(다음 번호나 제목 앞까지)로, 선택지·기한은 이 안에 있어야 인정한다 */
export type Spot = { at: number; line: string; block: string };
const head = (l: string) => /^(?:#+\s|\s{0,1}\d+[.)]\s|\*\*\d+[.)])/.test(l);
/** 인용이 나오는 자리 모두, 오래된 것부터. 글자가 같은 줄은 가장 최근 것 하나로 친다 */
export function spots(quote: string, reports: Report[]): Spot[] {
  const out = new Map<string, Spot>();
  for (const r of reports) {
    if (!inSource(quote, r.text)) continue;
    const L = r.text.split('\n'), rows = L.flatMap((l, i) => (inSource(quote, l) ? [i] : []));
    // 여러 줄에 걸친 문장은 한 줄로 찾을 수 없다
    if (!rows.length) out.set(flat(quote), { at: r.at, line: tidy(quote), block: r.text });
    for (const i of rows) {
      let end = i + 1;
      while (end < L.length && end < i + 14 && !head(L[end])) end++;
      out.delete(flat(L[i]));
      out.set(flat(L[i]), { at: r.at, line: tidy(L[i]), block: L.slice(Math.max(0, i - 2), end).join('\n') });
    }
  }
  return [...out.values()];
}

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
/** 같은 말이 여러 자리에 있을 때 어느 자리인지 고른다. 풀어 쓴 물음(ask)에만 있는 낱말이 그 자리 둘레에 많이 나오는 쪽, 같으면 최근 쪽 */
function choose(all: Spot[], raw: RawItem): { spot?: Spot; sure: boolean } {
  if (all.length < 2) return { spot: all[0], sure: all.length > 0 };
  const said = open(raw.quote), words = stems(raw.ask).filter((w) => w.length > 1 && !said.includes(open(w)));
  const hits = all.map((s) => words.filter((w) => open(s.block).includes(open(w))).length), best = Math.max(...hits);
  return { spot: all.findLast((_, i) => hits[i] === best), sure: best > 0 };
}

const RECOMMENDS = /권합|권하|권해|추천|권장|권고|낫습|낫다|좋겠|좋습니다|안전합니다|제안합/;
const ASKS = /까요|나요|니까|겠어요|을지|할지|주세요|주십시오|주시|바랍니다|부탁|승인|결정|골라|고르|여쭙|말씀|답이 필요|허락/;
/** 이미 했는지·맞는지를 묻는 말. 이것을 「해도 될까요」로 바꾸면 안 한 일을 허락한 것이 된다. 「왜 실패했는지 더 볼까요?」는 허락을 묻는 말이다 */
const isFact = (s: string) => /(?:[셨했됐었았]는지|맞는지)[^.?!\n]{0,14}(?:알려|확인|봐|말씀|답|궁금)/.test(s) && !/까요[?？]?\W*$/.test(s);
const DATE = /\d{1,2}\s*[/.월-]\s*\d{1,2}|\d{1,2}일|오늘|내일|모레|[월화수목금토일]요일|이번 주|다음 주/;

const sentence = (quote: string) => tidy(quote).replace(/\*\*|`/g, '');
const numbers = (s: string) => s.match(/\d[\d,]{2,}/g) ?? [];

/** 모델의 항목 하나를 원문과 맞춰 본다. reports 는 오래된 것부터, before 는 마지막 지시보다 앞선 보고다 */
export function settle(raw: RawItem, reports: Report[], before: Report[]): Item | null {
  const now = spots(raw.quote, reports), past = !now.length;
  const { spot, sure } = choose(past ? spots(raw.quote, before) : now, raw);
  if (past && spot) {
    // 앞 보고에만 있는 물음은 뒤에서 다시 말했을 때만 살아 있다
    const later = reports.map((r) => r.text).join('\n'), src = open(later);
    const words = stems(raw.quote).filter((w) => w.length > 1);
    if (!numbers(raw.quote).some((n) => later.includes(n)) && words.filter((w) => src.includes(open(w))).length < 2) return null;
  }
  const quote = spot?.line ?? raw.quote, block = spot?.block ?? '';
  const all = [...before, ...reports];
  const verbatim = (s: string) => all.some((r) => inSource(s, r.text));
  const notes = raw.notes.filter((n) => verbatim(n) && !inSource(n, quote)).map((n) => sentence(n)).slice(0, 2);
  const fact = raw.kind !== '손' && isFact(raw.quote), kind = fact ? '손' : raw.kind;
  const options = kind === '손' ? [] : raw.options.filter((o) => spot && knownOption(o, block));
  return {
    ...raw,
    ask: fact ? sentence(raw.quote) : raw.ask,
    kind, quote, notes, options,
    recommend: RECOMMENDS.test(raw.recommend) && verbatim(raw.recommend) ? sentence(raw.recommend) : '',
    deadline: /^\d{4}-\d{2}-\d{2}$/.test(raw.deadline) && DATE.test([block, ...notes].join('\n')) ? raw.deadline : '',
    id: '', said: quote,
    verified: !!spot,
    vague: !sure || (kind !== '손' && !ASKS.test(quote)),
    dropped: kind !== '손' && options.length < raw.options.length,
    at: spot?.at ?? 0,
  };
}

/** 카드의 물음들을 서로 가른다. 한 줄에 물음이 둘 있으면 답에는 그 문장만 붙이고, 그래도 구별되지 않으면 단추로 허락하지 못하게 한다 */
export function settleAll(raws: RawItem[], reports: Report[], before: Report[]): Item[] {
  const items = raws.flatMap((r) => { const i = settle(r, reports, before); return i ? [{ i, own: sentence(r.quote) }] : []; });
  const twin = (key: (x: (typeof items)[number]) => string, x: (typeof items)[number]) => items.some((y) => y !== x && flat(key(y)) === flat(key(x)));
  const told = items.map((x) => (twin((y) => y.i.said, x) ? { i: { ...x.i, said: x.own }, own: x.own } : x));
  return told.map(({ i }, n) => {
    const same = told.some((y, m) => m !== n && flat(y.i.said) === flat(i.said));
    return { ...i, vague: i.vague || same, id: `${i.at}|${flat(i.said)}${same ? `|${n}` : ''}` };
  });
}

/** 은석님이 답을 미루신 물음. 이 화면이 만든 답(「아래는 아직 답하지 않았습니다」)과 「2번은 바꿔」처럼 번호로 일부만 답한 글에서 찾는다 */
export function leftovers(humans: Report[], before: Report[]): Item[] {
  const open = new Map<string, { at: number; text: string }>();
  for (const h of humans) {
    const [done, rest] = h.text.split(HOLD);
    for (const m of done.matchAll(/「([^」]+)」\s*→/g)) open.delete(flat(m[1]));
    for (const m of (rest ?? '').matchAll(/「([^」]+)」/g)) open.set(flat(m[1]), { at: h.at, text: m[1] });
  }
  const last = humans.at(-1), asked = before.at(-1);
  if (last && asked && !last.text.includes(HOLD) && !/번만|나머지|전부|모두|다\s|둘\s*다/.test(last.text)) {
    const told = new Set([...last.text.matchAll(/(\d+)\s*번/g)].map((m) => m[1]));
    const rows = asked.text.split('\n').flatMap((l) => { const m = /^\s*(?:\*\*)?(\d+)[.)]\s/.exec(l); return m && /까요|주세요|주십시오/.test(l) ? [{ n: m[1], text: sentence(l) }] : []; });
    if (rows.some((r) => told.has(r.n))) for (const r of rows) if (!told.has(r.n)) open.set(flat(r.text), { at: asked.at, text: r.text });
  }
  return [...open].map(([key, { at, text }]) => ({ ask: text, quote: text, said: text, id: `left|${at}|${key}`, kind: '선택', recommend: '', options: [], notes: [], deadline: '', verified: true, vague: false, dropped: false, left: true, at }));
}
/** 두 물음이 같은 문장인가(한쪽이 다른 쪽을 품어도 같다고 본다) */
export const sameAsk = (a: string, b: string) => inSource(a, b) || inSource(b, a);
/** 답에서 고르지 않은 물음 앞에 붙이는 말. 화면(app.js)과 여기가 같은 글을 쓴다 */
export { HOLD };

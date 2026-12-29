// 하루를 마구잡이로 굴린다. 일부만 답하시고, 되물으시고, 읽기 전에 딴 말씀을 하시고, 계정이 바뀌고, 앱이 꺼지고, 판정이 실패하는 일이 어떤 차례로 겹쳐도
// 정하지 않으신 물음은 남고 정하신 물음은 되살아나지 않아야 한다. 모델은 글에 적힌 표시(#번호#)를 보고 늘 맞게 답하는 것으로 친다.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Card } from '../src/cards.ts';
import type { Item } from '../src/check.ts';
import type { Fate } from '../src/judge.ts';
import type { Session } from '../src/sources.ts';
import { scratch } from './scratch.ts';

process.env.GYEOLJAE_STATE = scratch();
let app = await import('../src/cards.ts'), opened = 0;
const { empty } = await import('../src/transcript.ts'), { answered, put } = await import('../src/state.ts'), { choices, LEAD, say } = await import('../src/words.ts'), { answer, answers } = await import('../web/draft.ts');

let seed = 0, skew = 0, down = '', clock = Date.now() - 3600_000, asked = 0;
const real = Date.now, at = () => (clock += 7);
const chance = (p: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 < p; };
const one = <X>(all: readonly X[]): X => all.find((_, i) => chance(1 / (all.length - i)))!;
/** 보고마다 다른 표. 긴 숫자는 카드 번호처럼 보여 가려지기도 한다 */
const tag = (t: number) => String(t).replace(/\d/g, (d) => '영일이삼사오육칠팔구'[Number(d)]);
const no = (s: string) => Number(/#(\d+)#/.exec(s)![1]), marks = (word: string, s: string) => [...s.matchAll(new RegExp(`${word}#(\\d+)#`, 'g'))].map((m) => Number(m[1]));

/** 보고에서 물음 고르기: 「까요?」로 끝나는 줄 가운데 마쳤다고 적히지 않은 것 */
const pickAsks = (text: string) => {
  const src = text.split(/\n\n(?=\[보고 )/).filter((x) => x.startsWith('[보고 ')).join('\n'), did = marks('마침', src);
  return [...new Set(src.split('\n').filter((l) => /까요\?$/.test(l)).map((l) => l.replace(/^\d+\. /, '')))].filter((l) => !did.includes(no(l)));
};
/** 남은 물음의 처지: 정한다고 적으셨거나 답 줄이 있으면 정함, 세션이 마쳤으면 지남, 아니면 셋 가운데 아무것 */
const fateOf = (q: string, said: string, told: string): Fate => (marks('정함', said).includes(no(q)) || new RegExp(`「[^\n]*#${no(q)}#[^\n]*」 → `).test(said) ? '정함' : marks('마침', told).includes(no(q)) ? '지남' : one(['되물음', '미룸', '빠짐']));
const fail = (what: string) => { if (down === what || down === '둘 다') throw new Error('한도'); };
const hook = () => Object.assign(app.deps, {
  ask: async (text: string) => { fail('물음 고르기'); return { title: '일', items: pickAsks(text).map((q) => ({ ask: q, quote: q, kind: '선택', recommend: '', options: [], notes: [], deadline: '' })), plans: [], done: '', running: '' }; },
  fates: async (text: string) => {
    fail('남은 물음 가리기');
    const [qs, ...talk] = text.split('\n\n'), of = (who: string) => talk.join('\n\n').split(/\n\n(?=\[(?:은석님|세션)\])/).filter((x) => x.startsWith(who)).join('\n');
    return { items: qs.split('\n').slice(1).map((q, i) => ({ no: i + 1, fate: fateOf(q, of('[은석님]'), of('[세션]')) })) };
  },
});

/** 한 차례 안에서 끝나는 일. 판정이 실패하는 동안에는 이 가운데 둘까지만 겹친다. 그보다 오래 읽지 못한 차례는 다시 읽지 않는다 */
const SHORT = ['단추', '직접 쓰기', '글로 일부', '글로 모두', '되물음', '딴 말', '보고 더', '멈춤', '치움', '치우고 보고 더'] as const;
const DOING = [...SHORT, '계정', '껐다 켬', '두 번 말씀', '다시 물음', '못 읽음', '두 번 못 읽음', '판정 실패', '판정 실패'] as const;
async function day(n: number): Promise<void> {
  seed = n + 1;
  let g = empty(), sid = `하루 ${n}`;
  const open = new Set<number>(), trail: string[] = [`${n}일째`];
  const me = (): Session => ({ sid, name: '세션', folder: '', terminal: 't', path: 'p', state: 'idle', pid: 1, waitingFor: '', since: 0 });
  const see = async () => { for (let i = 0; i < 9; i++) { const c = app.toCard(me(), g); await new Promise((ok) => setTimeout(ok, 1)); if (c.by !== 'pending' && i > 1) break; } return app.toCard(me(), g); };
  const human = (text: string) => { const h = { at: at(), text }; g = { ...g, human: h, humans: [...g.humans, h].slice(-12), before: [...g.before, ...g.reports].slice(-40), reports: [], halted: false }; };
  const speak = (did: number[], qs: number[]) => { const t = at(); g = { ...g, reports: [...g.reports, { at: t, text: [`정리 ${tag(t)} 입니다.`, ...did.map((q) => `마침#${q}# 했습니다.`), ...qs.map((q, i) => `${i + 1}. 물음 ${'가나다라마바사'[q % 7]}#${q}# 할까요?`)].join('\n') }] }; };
  /** 새로 물을 수도 있는 보고. did 는 정하신 대로 마친 일이고, 가끔은 정하지 않으신 일을 스스로 해 버린다 */
  const report = (did: number[] = []) => {
    const own = [...open].filter(() => chance(.05)), qs = one([[], [0], [0, 0]]).map(() => ++asked);
    own.forEach((q) => open.delete(q));
    qs.forEach((q) => open.add(q));
    speak([...did, ...own], qs);
    trail.push(`보고(새로 ${qs} 마침 ${did} 스스로 ${own})`);
  };
  /** 물음 가운데 얼마를 글로 정하신다 */
  const settle = (p: number, or: string) => { const qs = [...open].filter(() => chance(p)); qs.forEach((q) => open.delete(q)); human(qs.map((q) => `정함#${q}#`).join(' ') || or); return qs; };
  /** 카드에서 보내신다 */
  const send = (items: Item[], text: string) => { answered.set(answers(items, text).map((i) => `${sid}|${i}`), { how: 'sent', why: '', t: at() }); human(text.includes('\n') ? `${LEAD}\n\n<pasted_content id="a">\n${text}\n</pasted_content id="a">` : text); };
  const act = async (e: typeof DOING[number], { items, key, seen }: Card): Promise<void> => {
    let did: number[] = [];
    trail.push(e);
    if (e === '보고 더') return report();
    if (e === '계정') { sid += '′'; return; }
    if (e === '껐다 켬') { app = await import(`../src/cards.ts?${++opened}`) as typeof app; hook(); return; }
    if (e === '멈춤') { human('멈출 말'); g = { ...g, halted: true }; return; }
    if (e === '다시 물음') { const qs = [...open].filter(() => chance(.6)); human('그게 뭐야'); speak([], qs); trail.push(`다시 ${qs}`); return; }
    if (e === '못 읽음' || e === '두 번 못 읽음') { for (let k = e === '못 읽음' ? 1 : 2; k; k--) { if (chance(.5)) report(); human('로그 봐 줘'); report(); } return; }
    if (e === '치움' || e === '치우고 보고 더') {
      if (!key || !(items.length || seen.length)) return;
      put.set(app.putKeys({ key, items, seen }), { why: '이미 처리함', t: at() });
      await see();
      // 말씀까지 이으셨으면 읽지 못한 보고도 함께 끝난 것이다. 새 보고만 왔으면 보여 드린 것만 끝난 것이다. 요약하지 못한 보고는 원문을 보여 드렸다
      if (e === '치움') { open.clear(); human('다음 일'); } else [...items.map((i) => no(i.said)), ...marks('물음 [가-힣]', [...g.before, ...g.reports].filter((r) => seen.includes(r.at)).map((r) => r.text).join('\n'))].forEach((q) => open.delete(q));
      return report();
    }
    if (e === '두 번 말씀') { human('첫 말'); did = settle(.5, '둘째 말'); }
    else if (e === '글로 일부' || e === '글로 모두') did = settle(e === '글로 모두' ? 1 : .5, '그냥 말');
    else if (e === '되물음' || e === '딴 말' || !items.length) send(items, e === '되물음' ? '그게 뭐야' : '로그 봐 줘');
    else {
      let text = '';
      for (const i of items) if (chance(.5)) { text = answer(items, text, i.id, e === '단추' ? say(i, one(choices(i))) : one(['진행, 단 밤에만', '하지 마세요', '그건 두 매장만'])); open.delete(no(i.said)); did.push(no(i.said)); }
      send(items, text || '음 뭐지');
    }
    if (chance(.3)) report();
    report(chance(.7) ? did : []);
  };

  human('시작');
  // 앱이 세션을 처음 본 뒤, 첫 보고를 읽기 전에 다음 말씀을 하시기도 한다
  if (chance(.3)) { app.toCard({ ...me(), state: 'working' }, g); report(); human('로그 봐 줘'); }
  report();
  for (let step = 0; step < 9; step++) {
    const c = await see();
    assert.deepEqual([['pending', 'failed'].includes(c.by), c.items.map((i) => no(i.said)).sort((a, b) => a - b)], [false, [...open].sort((a, b) => a - b)], trail.join(' > '));
    const e = one(DOING);
    if (e !== '판정 실패') { await act(e, c); continue; }
    down = one(['물음 고르기', '남은 물음 가리기', '둘 다']);
    trail.push(`${down} 실패`);
    for (let k = one([1, 2]); k; k--) { await act(one(SHORT), await see()); await see(); }
    trail.push('다시 됨');
    down = '';
    skew += 700_000;
  }
}

test('하루를 어떻게 굴려도 정하지 않으신 물음은 남고, 정하신 물음은 되살아나지 않는다', async () => {
  Date.now = () => real() + skew;
  hook();
  const from = Number(process.env.FROM ?? 0);
  try { for (let n = from; n < from + Number(process.env.DAYS ?? 60); n++) await day(n); } finally { Date.now = real; }
  assert.ok(asked > 100, `물음 ${asked}개`);
});

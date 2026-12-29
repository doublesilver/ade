// 읽지 못한 보고가 섞인 하루를 마구잡이로 굴린다. 카드를 치우시면 그 카드에 보인 것만 끝나야 한다. 보신 적 없는 물음이 함께 사라지거나, 치우신 것이 돌아오거나, 멈춘 세션이 「끝남」에 묻히면 안 된다.
// 이미 답하신 물음이 경고로 한 번 더 적히는 것은 막지 않는다. 글자만 보고 거두면 답하지 않으신 것까지 사라진다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Card } from '../src/cards.ts';
import type { Item } from '../src/check.ts';
import type { Fate } from '../src/judge.ts';
import type { Session } from '../src/sources.ts';
import { empty } from '../src/transcript.ts';
import { scratch } from './scratch.ts';

process.env.GYEOLJAE_STATE = scratch();
const { clear, deps, doubt, toCard } = await import('../src/cards.ts'), { called, choices, say } = await import('../src/words.ts'), { answer } = await import('../web/draft.ts');

let seed = 1, clock = Date.now(), last = 0, asked = 0, warned = 0, late = 0, halts = 0, retold = 0, slow = 0;
const real = Date.now, at = () => (clock += 7), beat = () => new Promise((r) => setTimeout(r, 1));
const chance = (p: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 < p; };
const one = <X>(all: X[]): X => all.find((_, i) => chance(1 / (all.length - i)))!;
/** 보고마다 다른 표. 긴 숫자는 카드 번호처럼 보여 가려지기도 한다 */
const tag = (t: number) => String(t).replace(/\d/g, (d) => '영일이삼사오육칠팔구'[Number(d)]);
const no = (s: string) => Number(/#(\d+)#/.exec(s)?.[1] ?? 0);
const X = '이대로 할까요?', name = (q: number) => `물음 ${'가나다라마바사'[q % 7]}#${q}#`;
/** 묻는 꼴 다섯. 넷째는 글만 훑어서는 묻는 줄 모르고, 다섯째는 문장이 다른 물음과 똑같다 */
const line = (q: number) => [`${name(q)} 할까요?`, `**정해 주실 것:**\n1. ${name(q)} 정하기`, `${name(q)} 은 은석님이 승인하신 뒤에 합니다.`, `${name(q)} 은 로그인해야 이어집니다.`, `${name(q)} 건을 준비했습니다.\n${X}`][q % 5];
/** 앞에서 물은 것을 줄여서 다시 하는 말 */
const brief = (q: number) => `${name(q)} 은 그대로 기다립니다.`;
/** 아직 읽히지 않는 보고의 때와, 무엇을 묻는지 풀어 쓰지 못한 채 단추로 답하신 물음 */
const stuffed = new Set<number>(), pressed = new Set<number>();
const other: Session = { sid: '다른 세션', name: '세션', folder: '', terminal: 'z', path: 'p', state: 'idle', pid: 2, waitingFor: '', since: 0 };
/** 못 읽음이 잇달아도 모두 쉬는 일이 없게 때를 넘기고 하나를 읽힌다 */
const cheer = async (min = 31) => { clock += min * 60_000; toCard(other, { ...empty(), human: { at: clock - 9, text: '해줘' }, reports: [{ at: clock - 8, text: `쉼 ${tag(clock)}` }] }); await beat(); await beat(); };
const face = (c: Card) => [c.put, c.lane, c.maybe, c.items.map((i) => i.id), c.origin.map((r) => r.at)];

async function day(n: number): Promise<void> {
  seed = n * 7919 + 3;
  // 하루만 따로 돌려도 같은 번호가 나와야 실패를 되풀이해 볼 수 있다
  last = (n + 1) * 100;
  let g = empty(), shown: number[] = [], saw = false, turn = 0;
  const me = { ...other, sid: `${n}일`, terminal: 't', pid: 1 }, open = new Set<number>(), cleared = new Set<number>(), done = new Set<number>(), shut = new Set<number>(), trail = [`${n}일째`];
  const told: { at: number; turn: number; text: string; qs: number[] }[] = [], blind = (t: number) => told.some((r) => r.turn === t && stuffed.has(r.at));
  const human = (text: string) => { const h = { at: at(), text }; g = { ...g, human: h, humans: [...g.humans, h].slice(-12), before: [...g.before, ...g.reports].slice(-40), reports: [], stuck: null }; shown = []; turn++; trail.push(`말씀(${text})`); };
  const speak = (text: string, qs: number[], bad: boolean) => { const t = at(); if (bad) stuffed.add(t); told.push({ at: t, turn, text, qs }); g = { ...g, reports: [...g.reports, { at: t, text }], stuck: null }; saw = false; };
  const report = () => {
    const ask = () => { if (!chance(.4)) return []; if (open.size && chance(.35)) return [one([...open])]; asked++; open.add(++last); return [last]; };
    const mid = ask(), end = ask(), bad = chance(.4);
    speak([`정리 ${tag(clock)}`, ...mid.map(line), '하나를 했다.', '둘을 했다.', '셋을 했다.', '넷을 했다.', ...end.map(line)].join('\n'), [...mid, ...end], bad);
    trail.push(`보고(${bad ? '막힘 ' : ''}가운데 ${mid} 끝 ${end})`);
  };
  /** 카드의 물음은 몇 번인가. 끝줄만 보고 찾은 물음은 풀어 쓴 말이 없다 */
  const of = (i: Item) => no(i.ask) || told.find((r) => r.at === i.at)!.qs.findLast((q) => q % 5 === 4)!;
  /** 앞에서 물은 것을 줄여서 다시 기다린다고 한다. 치우신 것이면 새로 여쭌 셈이다 */
  const remind = (q: number) => { const bad = chance(.4); if (cleared.delete(q)) shown = shown.filter((x) => x !== q); open.add(q); retold++; speak(`정리 ${tag(clock)}\n${brief(q)}\n하나를 했다.`, [q], bad); trail.push(`${bad ? '막힘 ' : ''}다시 기다림(${q})`); };
  /** 똑같은 글로 또 보고한다. 치우셨거나 정하신 것을 다시 물은 셈이라, 그것이 보이든 안 보이든 따지지 않는다 */
  const again = () => { const r = told.at(-1)!; for (const q of r.qs) { cleared.delete(q); done.delete(q); } speak(r.text, r.qs, stuffed.has(r.at)); trail.push('같은 보고'); };
  const look = async () => { let c = toCard(me, g); for (let i = 0; i < 6; i++) { await beat(); c = toCard(me, g); } return c; };
  const shut_ = async (c: Card, here: string, wait: boolean) => {
    const dark = new Set(told.map((r) => r.turn).filter(blind)), items = c.items.map(of), page = [...c.origin.filter((r) => r.raw).map((r) => r.text), c.by === 'failed' ? c.report : ''].join('\n');
    // 그려 둔 카드를 보시는 사이에 다시 읽혔다. 보신 것만 끝난다
    if (wait) { stuffed.clear(); await cheer(61); await cheer(61); slow++; trail.push('다시 읽힌 뒤에 누름'); if ((await look()).key !== c.key) return false; }
    clear(toCard(me, g), '이미 처리함', { ids: c.items.flatMap(called), seen: c.seen, stuck: !!c.stuck });
    const now = toCard(me, g);
    if (!wait) assert.deepEqual([now.put, doubt(now)], ['이미 처리함', ''], `치워지지 않음: ${here}`);
    if (!wait && chance(.4)) {
      clear(now, null);
      assert.deepEqual(face(await look()), face(c), `되돌아오지 않음: ${here}`);
      return false;
    }
    // 카드에 보인 것만 끝난다. 보이지 않은 보고에서도 물었으면 거기서 다시 올라올 수 있다
    const pages = told.filter((r) => page.includes(r.text));
    pages.forEach((r) => shut.add(r.at));
    for (const q of new Set([...items, ...pages.flatMap((r) => r.qs)])) if (told.filter((r) => r.qs.includes(q)).every((r) => pages.includes(r) || !dark.has(r.turn) || items.includes(q))) { open.delete(q); cleared.add(q); } else open.delete(q);
    saw = !!c.stuck;
    trail.push(c.stuck ? '멈춘 것을 보고 치움' : '치움');
    return true;
  };
  human('시작');
  report();
  for (let step = 0; step < 9; step++) {
    await cheer();
    const c = await look(), items = c.items.map(of), raw = c.origin.filter((r) => r.raw), page = [...raw.map((r) => r.text), c.by === 'failed' ? c.report : ''].join('\n'), here = `${trail.join(' > ')} => ${c.lane} ${c.by} [${items}] 경고 ${c.maybe} 원문 ${raw.map((r) => told.find((x) => x.at === r.at)?.qs)}`;
    if (doubt(c)) warned++;
    assert.ok(!raw.some((r) => shut.has(r.at)) && !cleared.has(no(c.maybe)), `치우신 경고가 돌아옴: ${here}`);
    assert.ok(c.put || !items.some((q) => cleared.has(q) || done.has(q)), `끝난 물음이 카드에 있음: ${here}`);
    if (!c.put) for (const q of [...open]) {
      const last = told.findLast((r) => r.qs.includes(q))!, seen = items.includes(q) || page.includes(`#${q}#`);
      // 두 차례가 지난 경고는 거둔다
      if (!seen && last.turn < turn - 2) { open.delete(q); continue; }
      assert.ok(seen, `물음 ${q} 이 말없이 사라짐: ${here}`);
      assert.ok(items.includes(q) || doubt(c), `물음 ${q} 이 있을 수 있다고 알리지 않음: ${here}`);
    } else assert.deepEqual([...open], [], `치운 카드에 묻힘: ${here}`);
    // 읽지 못한 새 보고가 와도, 이 차례에 보여 드린 물음은 그대로 있다
    if (c.by === 'failed' && !c.put) assert.deepEqual(shown.filter((q) => open.has(q) && !items.includes(q)), [], `보이던 물음이 카드에서 사라짐: ${here}`);
    shown = items;
    if (g.stuck && !saw) { halts++; assert.ok(['답할 것', '손이 필요한 것', '묵은 물음'].includes(c.lane) && c.stuck, `멈춘 세션이 묻힘: ${here}`); }
    const can = (x: Card) => (x.items.length || x.seen.length) && x.key && !x.put;
    if (can(c) && chance(.2)) { if (await shut_(c, here, chance(.3)) && chance(.7)) report(); continue; }
    if (chance(.15)) { stuffed.clear(); await cheer(61); await cheer(61); late++; trail.push('다시 읽힘'); continue; }
    if (!g.stuck && chance(.12)) {
      g = { ...g, stuck: { at: at(), text: "You've hit your limit" } };
      saw = false;
      trail.push('멈춤');
      // 멈춘 줄 모르고 바로 치우신다
      clock += 5000;
      const soon = toCard(me, g);
      if (can(soon) && chance(.5)) await shut_(soon, `${here} 멈춘 지 5초`, false);
      continue;
    }
    if (chance(.12)) { again(); continue; }
    const old = [...open, ...cleared].filter((q) => !done.has(q));
    if (old.length && chance(.2)) { remind(one(old)); continue; }
    if (chance(.25)) { report(); continue; }
    let text = '';
    const said: string[] = [];
    // 단추로 고르시거나 글로 정하신다. 같은 물음이 앞말과 줄임말로 둘 보이면 하나에만 답하실 수도 있다
    const picked = c.put ? [] : c.items.filter(() => chance(.4));
    for (const i of picked) { if (!no(i.ask)) pressed.add(of(i)); if (chance(.5) || !no(i.ask)) text = answer(c.items, text, i.id, say(i, one(choices(i)))); else said.push(`정함#${of(i)}#`); }
    for (const q of picked.map(of)) { open.delete(q); if (c.items.every((i) => of(i) !== q || picked.includes(i))) done.add(q); }
    human([said.join(' '), text].filter(Boolean).join('\n') || '딴 말');
    if (open.size && chance(.2)) remind(one([...open])); else report();
  }
}

/** 보고의 줄마다 무엇을 물었는지. 줄여서 다시 한 말은 앞에서 물은 문장을 집는다 */
function pick(src: string, text: string) {
  const L = text.split('\n'), first = (q: number) => L.findIndex((l) => no(l) === q && !l.endsWith('기다립니다.'));
  const items = src.split('\n').flatMap((l) => { const q = no(l), i = first(q), ask = (L[i] ?? l).replace(/^\d+\. /, ''); return q ? [{ ask, quote: L[i + 1] === X ? X : ask }] : []; });
  return items.filter((x, i) => items.findIndex((y) => y.ask === x.ask) === i).map((x) => ({ ...x, kind: '선택' as const, recommend: '', options: [], notes: [], deadline: '' }));
}
test('읽지 못한 보고가 어떻게 섞여도, 치우신 카드에 보인 것만 끝나고 나머지는 말없이 사라지지 않는다', async () => {
  Object.assign(deps, {
    ask: async (text: string) => {
      const src = text.split(/\n\n(?=\[보고 )/).filter((x) => x.startsWith('[보고 ')).join('\n');
      if ([...stuffed].some((t) => src.includes(`정리 ${tag(t - 7)}\n`))) throw new Error('한도');
      return { title: '일', items: pick(src, text), plans: [], done: '', running: '' };
    },
    fates: async (text: string) => { const [qs, ...talk] = text.split('\n\n'), all = talk.join('\n'); return { items: qs.split('\n').slice(1).map((q, i) => ({ no: i + 1, fate: (all.includes(`정함#${no(q)}#`) || (pressed.has(no(q)) && all.includes(`「${X}」 → `)) || new RegExp(`「[^\n]*#${no(q)}#[^\n]*」 → `).test(all) ? '정함' : '미룸') as Fate })) }; },
  });
  Date.now = () => clock;
  const from = Number(process.env.FROM ?? 0);
  try { for (let n = from; n < from + Number(process.env.DAYS ?? 60); n++) await day(n); } finally { Date.now = real; }
  assert.ok(asked > 100 && warned > 50 && late > 10 && halts > 10 && retold > 20 && slow > 5, `물음 ${asked}개, 경고 ${warned}번, 다시 읽힘 ${late}번, 멈춤 ${halts}번, 다시 기다림 ${retold}번, 늦게 누름 ${slow}번`);
});

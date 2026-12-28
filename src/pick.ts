// 선택지 창(AskUserQuestion)에 카드에서 고르신 것을 넣는다. 창의 모양(Claude 2.1.358 에서 잰 것)에 기대는 곳은 여기뿐이다.
// 보이는 창이 카드의 물음과 같고 누른 것이 화면에 그대로 나타났을 때만 다음 글쇠로 간다. 어긋나면 더 누르지 않고 터미널에 맡긴다.
// 허락을 묻는 창과 폴더를 믿는지 묻는 창은 다루지 않는다. 거기서 누르는 것은 은석님이 보지 않으신 명령의 승인이다.
import { inTurn, prompt, squeeze } from './prompt.ts';
import type { Door, Sent } from './send.ts';
import type { Question } from './transcript.ts';

/** 물음 하나에 고르신 것. at: 고르신 선택지의 차례(0부터) · text: 직접 쓰신 한 줄 */
export type Choice = { at: number[]; text: string };
export type Window = Door & {
  /** 화면에 보이는 그대로(흐린 글자까지) */
  plain(): Promise<string>;
  /** 이 창에 전해진 답. 아직 창이 떠 있으면 null */
  got(): Promise<{ answers: Record<string, string> | null } | null>;
  /** 지금 터미널의 크기. 창이 다 안 들어가는 작은 칸은 고르는 동안만 키운다 */
  size(): Promise<{ cols: number; rows: number }>;
  resize(cols: number, rows: number): Promise<void>;
};

type Row = { text: string; on: boolean; here: boolean };
/** ask: 선택지 위의 줄들(물음. 마지막 장에서는 고르신 것들) · tail: 맨 끝에 보이는 글 두 줄 · done: 커서가 맨 아래 「Submit」·「Next」에 있다
 *  cut: 칸이 작아 다 보이지 않는다. 위가 잘렸으면(「↑ 9 more lines」) ask 에 창 앞의 화면이 섞여 있고, 선택지를 몇 개만 보이기도 한다(「+1 more option」. 줄 수에서 8을 뺀 것의 반까지)
 *  shut: 입력 칸에 글이 남아 있어 창이 글쇠를 받지 않는다 */
export type Sight = { ask: string[]; rows: Row[]; tail: string; done: boolean; shut: boolean; cut: boolean };

const RULE = /^─{10,}$/, SHUT = /^  (?:Send or clear your message|You can answer in)/, HELP = /^  (?:↑\/↓|←\/→|enter|space|esc|ctrl\+g) to /, CUT = /^ ↑ \d+ more lines?(?: ·|$)|^  \+\d+ more options?$/, LAST = /^  [❯ ]    (?:Submit|Next)$/;
export function sight(screen: string): Sight | null {
  const all = screen.split('\n').map((l) => l.trimEnd()), end = all.findLastIndex((l, i) => SHUT.test(l) || (l && squeeze(all.slice(Math.max(0, i - 2), i + 1).join('')).endsWith('esctocancel')));
  // 맨 아래 도움말은 칸이 좁으면 앞에서부터 빠지고, 더 좁으면 두세 줄로 접힌다
  let foot = end;
  while (foot > end - 3 && all[foot] && !SHUT.test(all[foot]) && !HELP.test(all[foot])) foot--;
  if (end < 0 || !(SHUT.test(all[foot]) || HELP.test(all[foot]))) return null;
  const cut = CUT.test(all[foot - 1] ?? ''), ls = all.slice(0, cut ? foot - 1 : foot);
  const top = cut ? 0 : ls.findLastIndex((l, i) => /^  Ask(?: ·|  )/.test(l) && RULE.test(ls[i - 1] ?? '')), one = ls.findLastIndex((l) => /^  [❯ ] 1\. /.test(l));
  if (top < 0 || (!cut && (one <= top || ls.slice(top).some((l) => RULE.test(l))))) return null;
  const rows: Row[] = [];
  let done = false;
  for (const l of ls.slice(Math.max(one, 0)).filter(Boolean)) {
    // 선택지는 넷째 칸에서 시작하고, 설명과 접힌 줄은 그보다 들여 쓴다
    const m = /^  ([❯ ]) (\d)\. (?:\[([ ✔])\] )?(.*)$/.exec(l);
    if (m && Number(m[2]) === rows.length + 1) rows.push({ text: m[4], on: m[3] === '✔', here: m[1] === '❯' });
    else if (LAST.test(l)) done = l.includes('❯');
    else if (rows.length) rows.at(-1)!.text += ` ${l.trim()}`;
  }
  return { ask: ls.slice(top + 1, Math.max(one, 0)).map((l) => l.replace(/^  │/, '')), rows, tail: ls.filter((l) => l && !LAST.test(l)).slice(-2).join(''), done, shut: SHUT.test(all[foot]), cut };
}

/** 창은 좁으면 접히고 글머리가 붙으므로 글자와 숫자만 견준다 */
const core = (s: string) => s.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
/** 직접 쓰신 글은 부호까지 같아야 한다. 「1.5배」와 「15배」는 다른 답이다. 접힌 자리의 빈칸과 보이지 않는 글자만 빼고 본다 */
const exact = (s: string) => squeeze(s.normalize('NFC')).replace(/[\p{Cf}\p{Mn}]/gu, '');
/** 이미 골라 둔 줄이면 ✔ 가 붙어 있다 */
const same = (a: string, b: string) => [exact(b), `${exact(b)}✔`].includes(exact(a));
/** 세션이 받은 답은 쉼표가 든 글을 따옴표로 감싸 적는다 */
const told = (a: string, b: string) => { const [x, y] = [a, b].map((s) => exact(s).replace(/["\\]/g, '')); return x === y; };
/** 선택지 위에 이 글이 보이는가. 위가 잘렸으면 바로 윗줄이 이 글의 끝인지만 본다 */
const says = (s: Sight, t: string) => { const near = core(s.ask.findLast((l) => core(l)) ?? ''); return s.cut ? !!near && core(t).endsWith(near) : core(s.ask.join('')) === core(t); };
const EMPTY = 'Type something else';
const fits = (s: Sight, q: Question) => s.rows.length === q.options.length + 1 && says(s, q.question) && q.options.every((o, i) => core(s.rows[i].text).startsWith(core(o.label)));
/** 물음이 여럿이면 마지막에 고르신 것을 모아 보이고 한 번 더 묻는다 */
const review = (s: Sight) => s.rows.length === 2 && s.rows[0].text === 'Submit answers' && s.rows[1].text === 'Cancel';
export const answerOf = (q: Question, p: Choice) => [...p.at.map((i) => q.options[i].label), ...(p.text ? [p.text] : [])].join(', ');

const [UP, DOWN, RIGHT, LEFT] = ['A', 'B', 'C', 'D'].map((c) => `\x1b[${c}`);
const wide = (s: string) => [...s].reduce((n, c) => n + (c.codePointAt(0)! > 0x10ff ? 2 : 1), 0);
/** 이 폭에서 창이 차지하는 줄 수를 넉넉히 어림한 것 */
const tall = (q: Question, cols: number) => { const rows = (s: string) => s.split('\n').reduce((n, l) => n + Math.ceil((wide(l) + 1) / Math.max(10, cols - 16)), 0); return 12 + rows(q.question) + q.options.reduce((n, o) => n + rows(o.label) + (o.description ? rows(o.description) : 0), 0); };
const ROOM = { cols: 100, rows: 60 };
const ODD = '창의 모양이 이 앱이 아는 것과 달라 더 누르지 않았습니다. 터미널에서 골라 주세요';
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** 더 누르지 않기로 한 까닭 */
class Stop extends Error {}

/** sid 는 고르실 때 보시던 대화다. picks 는 물음마다 하나씩이다 */
export const pick = (term: string, sid: string, questions: Question[], picks: Choice[], door: Window): Promise<Sent> => inTurn(term, async () => {
  let typed = false;
  const { cols, rows } = await door.size(), kept = { draft: false }, big = { cols: Math.max(cols, ROOM.cols), rows: Math.max(rows, ROOM.rows) };
  let small = questions.some((q) => tall(q, cols) > rows);
  try {
    small ||= !!sight(await door.plain())?.cut;
    if (small) await door.resize(big.cols, big.rows);
    return await press(sid, questions, picks, { ...door, type: (d) => { typed = true; return door.type(d); } }, kept);
  } catch (e) {
    const why = (e as Error).message;
    if (!typed) return { how: 'refused', why };
    const put = kept.draft ? ' 입력 칸에 쓰시던 글은 치워 두었습니다. 창을 닫으신 뒤 터미널에서 ⌃S 를 누르시면 나옵니다.' : '';
    return e instanceof Stop ? { how: 'left', why: `고르다가 멈췄습니다. ${why}.${put}`.replace('..', '.') } : { how: 'unknown', why: `고르는 중에 끊겨 받았는지 모릅니다. 터미널에서 확인해 주세요 (${why})${put}` };
  } finally {
    // 그사이 은석님이 칸의 크기를 바꾸셨으면 그대로 둔다
    const now = small ? await door.size().catch(() => null) : null;
    if (now?.cols === big.cols && now.rows === big.rows) await door.resize(cols, rows).catch(() => {});
  }
});

/** kept.draft: 쓰다 만 글을 치워 둔 채다 */
async function press(sid: string, questions: Question[], picks: Choice[], door: Window, kept: { draft: boolean }): Promise<Sent> {
  const from = Date.now(), stop = (why: string): never => { throw new Stop(why); }, look = async () => sight(await door.plain());
  const until = async <T>(f: () => Promise<T>, ms = 6000): Promise<NonNullable<T> | null> => { for (const end = Date.now() + ms; ; await sleep(40)) { const v = await f(); if (v) return v; if (Date.now() > end) return null; } };
  const ready = async () => {
    const l = await door.live();
    if (!l) return stop('그 터미널에 Claude 가 떠 있지 않습니다');
    if (l.sid !== sid) stop('그사이 이 칸의 대화가 바뀌었습니다. 다시 보고 골라 주세요');
    if (l.status !== 'waiting' || l.waitingFor !== 'input needed') stop('선택지 창이 떠 있지 않습니다');
    if (door.keyed() > from) stop('그 터미널에서 직접 치셔서 더 누르지 않았습니다. 터미널에서 마저 골라 주세요');
  };
  /** 글쇠를 누르고, 화면이 뜻대로 바뀐 것을 본 뒤에 돌아온다 */
  const key = async (d: string, ok: (s: Sight) => boolean): Promise<Sight> => {
    await ready();
    await door.type(d);
    const s = await until(async () => { const s = await look(); return s && ok(s) ? s : null; });
    if (s) return s;
    await ready(); // 그사이 창을 닫으셨으면 그렇게 말한다
    return stop(ODD);
  };
  await ready();
  // 키운 칸에 창을 다시 그릴 때까지 기다린다. 그래도 위가 잘려 있으면 보이는 만큼으로 견준다
  let s = await until(async () => { const x = await look(); return x?.cut ? null : x; }, 2000) ?? await look() ?? stop(ODD);
  if (s.shut) {
    const p = prompt(await door.screen(), await door.plain());
    if (p.draft) {
      // 치워 두는 자리는 하나뿐이다. 이미 찼는데 또 치우면 먼저 것이 사라진다
      if (p.stashed) stop('입력 칸에 쓰다 만 글이 있고 치워 두신 글도 있어 누르지 않았습니다. 터미널에서 둘 중 하나를 먼저 정리해 주세요');
      await door.type('\x13');
      kept.draft = true;
    }
    // 글을 치운 뒤에도 창은 잠깐 글쇠를 받지 않는다
    s = await until(async () => { const x = await look(); return x?.shut ? null : x; }) ?? stop(ODD);
  }
  const last = questions.length, at = (x: Sight) => { if (review(x)) return last; const [one = -1, more] = questions.flatMap((q, i) => (fits(x, q) ? [i] : [])); return more === undefined ? one : -1; };
  /** 그 물음이 보이게 한다. 터미널에서 앞뒤로 넘겨 두셨을 수도 있다 */
  const go = async (to: number) => {
    for (let n = 0; at(s) !== to; n++) {
      const was = at(s);
      if (was < 0 || n > last) stop(ODD);
      if (was < last) s = await off(s);
      s = await key(was > to ? LEFT : RIGHT, (x) => at(x) >= 0 && at(x) !== was);
    }
  };
  /** 직접 쓰는 줄에 커서가 있으면 숫자와 화살표가 글로 들어간다 */
  const off = async (x: Sight) => (x.rows.at(-1)!.here ? await key(UP, (y) => at(y) === at(x) && !y.rows.at(-1)!.here) : x);
  for (const [i, q] of questions.entries()) {
    await go(i);
    const p = picks[i], free = q.options.length, here = (x: Sight) => at(x) === i;
    // 앞서 이 글을 넣다가 멈췄으면 그대로 이어서 한다. 폰에서는 터미널에 칠 수 없어 여기서 막히면 끝낼 길이 없다
    const had = !!p.text && same(s.rows[free].text, p.text);
    // 글을 치시는 사이에 창이 뜨면 치신 글이 이 줄로 들어온다
    if (s.rows[free].text !== EMPTY && !had) stop('창에 직접 쓰시던 글이 있어 누르지 않았습니다. 터미널에서 마저 골라 주세요');
    s = await off(s);
    /** 물음이 하나뿐이면 이 글쇠로 창이 닫힌다 */
    const leave = async (d: string) => { if (last > 1) s = await key(d, (x) => at(x) >= 0 && !here(x)); else { await ready(); await door.type(d); } };
    // 긴 글은 창을 밀어 올려 선택지가 안 보이기도 한다. 그때는 글의 끝이 보이는지만 본다
    const write = async (on: (x: Sight) => boolean) => { s = await key(`\x1b[200~${p.text}\x1b[201~`, (x) => (here(x) ? on(x) && same(x.rows[free].text, p.text) : x.cut && !!core(x.tail) && core(p.text).endsWith(core(x.tail)))); };
    if (!q.multiSelect) {
      if (!p.text) { await leave(String(p.at[0] + 1)); continue; }
      s = await key(String(free + 1), (x) => here(x) && x.rows[free].here);
      if (!had) await write(() => true);
      await leave('\r');
      continue;
    }
    for (let k = 0; k <= free; k++) {
      const want = k < free ? p.at.includes(k) : had;
      if (s.rows[k].on !== want) s = await key(String(k + 1), (x) => here(x) && x.rows[k].on === want);
    }
    if (p.text && !had) {
      const pos = (x: Sight) => x.rows.findIndex((r) => r.here);
      for (let n = 0; !s.rows[free].here; n++) { if (n > free + 2) stop(ODD); const was = pos(s); s = await key(DOWN, (x) => here(x) && pos(x) !== was); }
      await write((x) => x.rows[free].on);
    }
    if (here(s) && s.rows.some((r, k) => r.on !== (k < free ? p.at.includes(k) : !!p.text))) stop(ODD);
    s = await key('\t', (x) => x.done || (at(x) >= 0 && !here(x)));
    if (s.done) await leave('\r');
  }
  if (last > 1) {
    await go(last);
    // 앞 물음의 답이 그사이 달라졌으면 내지 않는다
    if (!says(s, questions.map((q, i) => `${q.header ?? ''} ${answerOf(q, picks[i])}`).join(' '))) stop('창에 모인 답이 고르신 것과 달라 내지 않았습니다. 터미널에서 확인해 주세요');
    await ready();
    await door.type('1');
  }
  const got = await until(door.got, 10_000);
  // 치워 둔 글은 창이 닫혀도 돌아오지 않는다. 빈 입력 칸에서 한 번 더 눌러야 나온다
  if (kept.draft) await until(async () => { const p = prompt(await door.screen(), await door.plain()); if (p.draft !== '' || !p.stashed || door.keyed() > from) return p.draft; await door.type('\x13'); return true; }, 3000).catch(() => null);
  if (!got) return { how: 'unknown', why: '골랐지만 받았는지 확인하지 못했습니다. 터미널에서 확인해 주세요' };
  if (!questions.every((q, i) => told(got.answers?.[q.question] ?? '', answerOf(q, picks[i])))) return { how: 'unknown', why: '세션이 받은 답이 고르신 것과 다를 수 있습니다. 대화에서 확인해 주세요' };
  return { how: 'sent', why: '' };
}

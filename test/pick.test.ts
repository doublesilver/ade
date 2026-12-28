// 선택지 창에 대신 답하기. 화면 자료는 진짜 Claude 2.1.358 에서 찍은 것이고, 가짜 창은 그것과 똑같이 그리고 똑같이 반응한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { sight, type Choice } from '../src/pick.ts';
import { prompt } from '../src/prompt.ts';
import { rig } from './rig.ts';

const shot = Object.fromEntries(readFileSync(join(import.meta.dirname, 'data/ask-screens.txt'), 'utf8').split(/^=== /m).filter(Boolean).map((b) => [b.slice(0, b.indexOf('\n')), b.slice(b.indexOf('\n') + 1)]));
const seen = (name: string) => { assert.ok(shot[name], name); return sight(shot[name])!; };

test('진짜 창의 화면을 읽는다', () => {
  const one = seen('한 개 고르기, 넓은 칸');
  assert.deepEqual([one.ask.join('').trim(), one.rows.map((r) => r.here), one.shut, one.cut, one.done], ['어느 쪽으로 할까요?', [true, false, false], false, false, false]);
  assert.deepEqual(one.rows.map((r) => r.text), ['왼쪽 왼쪽 을 고르면 그렇게 합니다', '오른쪽 오른쪽 을 고르면 그렇게 합니다', 'Type something else']);
  assert.deepEqual([seen('글이 남아 있어 멎은 창').shut, seen('글을 막 치운 창').shut], [true, true]);
  const many = seen('여러 개 고르기, 둘 켬');
  assert.deepEqual([many.rows.map((r) => r.on), many.rows[3].text, many.done], [[true, false, true, false], 'Type something else', false], '「Next」 줄이 마지막 선택지에 붙지 않는다');
  assert.deepEqual(seen('모아 보기').rows.map((r) => r.text), ['Submit answers', 'Cancel']);
  assert.equal(seen('좁은 칸, 접힌 물음').ask.length, 3);
  assert.deepEqual([seen('직접 쓰는 중').rows[2], seen('직접 쓰는 중').done], [{ text: '3시 이전 것 모두', on: true, here: true }, false]);
  assert.deepEqual([seen('맨 아래 Submit').rows.some((r) => r.here), seen('맨 아래 Submit').done], [false, true]);
  assert.equal(seen('여러 줄 물음').rows.length, 4, '물음 속의 「1. 접수」 는 선택지가 아니다');
  const cut = seen('칸보다 커서 위가 잘린 창');
  assert.deepEqual([cut.cut, cut.rows.length, cut.rows[4].text], [true, 5, 'Type something else']);
  const long = seen('긴 글에 밀려 선택지가 안 보이는 창');
  assert.deepEqual([long.cut, long.rows, long.tail.endsWith('비가 오면 미룹니다.')], [true, [], true], '좁아서 두 줄로 접힌 도움말도 알아본다');
  assert.deepEqual([seen('낮은 칸, 아래 선택지가 접힘').cut, seen('낮은 칸, 위 선택지가 접힘').cut], [true, true], '선택지를 몇 개만 보이는 창은 다 보이는 것으로 치지 않는다');
});

test('창이 아닌 화면은 창으로 읽지 않는다', () => {
  const rule = '─'.repeat(60);
  for (const s of ['', '$ ls\n', `${rule}\n❯\n${rule}\n  ⏵⏵ auto mode on`, ` Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel · Tab to amend`, `⏺ 화면에 이렇게 보입니다\n  1. 왼쪽\n  esc to cancel 을 누르십시오\n${rule}\n❯\n${rule}`]) assert.equal(sight(s), null, s);
});

const r = await rig(), { hub, terms, wait, row, card } = r;
hub.start();
after(() => r.close());

type Q = { question: string; shown?: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] };
const Q = (question: string, header: string, labels: string[], multiSelect = false): Q => ({ question, header, multiSelect, options: labels.map((label) => ({ label, description: `${label} 을 고르면 그렇게 합니다` })) });
const ONE = [Q('어느 쪽으로 할까요?', '방향', ['왼쪽', '오른쪽'])];
const TWO = [Q('자리는 어디로 할까요?', '자리', ['앞', '뒤']), Q('무엇을 넣을까요?', '재료', ['소금', '설탕', '후추'], true)];
/** 가짜 세션에게 창을 띄우게 하고, 카드가 그 물음을 보일 때까지 기다린다 */
async function asked(qs: Q[], size?: { cols: number; rows: number }) {
  const t = await r.claude(undefined, size ? { size } : {});
  await terms.type(t, `\x1b[200~골라 ${JSON.stringify(qs)}\x1b[201~\r`);
  const c = await wait(() => { const c = card(t); return c?.key?.startsWith('window:') && c.items.length === qs.length ? c : null; }, '카드에 물음이 뜸');
  const sid = row(t)!.sid, ask = c.key.slice('window:'.length);
  const keys: string[] = [], type = terms.type;
  return {
    t, sid, ask, keys, c,
    choose: async (picks: Choice[], n?: string) => { const was = terms.type; terms.type = async (term, d) => { if (term === t) keys.push(d); return type.call(terms, term, d); }; try { return await hub.choose({ n, term: t, sid, ask, picks }); } finally { terms.type = was; } },
    /** 세션이 받은 답 */
    got: () => readFileSync(join(r.home, '.claude/projects/x', `${sid}.jsonl`), 'utf8').split('\n').filter((l) => l.includes('"toolUseResult"')).map((l) => JSON.parse(l).toolUseResult.answers as Record<string, string>).at(-1),
    screen: () => terms.text(t, 60, true),
  };
}
const at = (...k: number[]): Choice => ({ at: k, text: '' }), free = (text: string, ...k: number[]): Choice => ({ at: k, text });

test('카드에서 고르신 것이 그대로 세션에 간다: 하나·직접 쓰기·여러 개·여러 물음', async () => {
  const cases: [string, Q[], Choice[], Record<string, string>, { cols: number; rows: number }?][] = [
    ['하나', ONE, [at(1)], { '어느 쪽으로 할까요?': '오른쪽' }],
    ['직접 쓰기', ONE, [free('3시 반, "비 오면" 다음 날 / 1번은 빼고')], { '어느 쪽으로 할까요?': '3시 반, "비 오면" 다음 날 / 1번은 빼고' }],
    ['글자 없는 말', ONE, [free('?!')], { '어느 쪽으로 할까요?': '?!' }],
    ['두 물음', TWO, [at(1), at(0, 2)], { '자리는 어디로 할까요?': '뒤', '무엇을 넣을까요?': '소금, 후추' }],
    ['여러 개와 직접 쓰기', [TWO[1]], [free('2번은 많이', 1)], { '무엇을 넣을까요?': '설탕, 2번은 많이' }],
    ['좁은 칸', TWO, [free('창가 자리로 해 주세요'), free('식초 조금', 0)], { '자리는 어디로 할까요?': '창가 자리로 해 주세요', '무엇을 넣을까요?': '소금, 식초 조금' }, { cols: 58, rows: 20 }],
    ['칸보다 큰 창', [Q('올리는 때를 언제로 할까요? '.repeat(12).trim(), '때', ['오늘 밤', '내일 새벽', '다음 주'])], [at(2)], { ['올리는 때를 언제로 할까요? '.repeat(12).trim()]: '다음 주' }, { cols: 58, rows: 14 }],
    ['여러 줄 물음', [Q('라운드 1 | 모호도: 65%\n\n셋으로 읽었습니다.\n1. 접수\n2. 판단\n\n이대로 할까요?', '모호도', ['그대로 한다 (추천)', '하지 않는다'])], [at(0)], { '라운드 1 | 모호도: 65%\n\n셋으로 읽었습니다.\n1. 접수\n2. 판단\n\n이대로 할까요?': '그대로 한다 (추천)' }],
  ];
  for (const [name, qs, picks, want, size] of cases) {
    const a = await asked(qs, size), s = await a.choose(picks);
    assert.deepEqual([s.how, s.why, a.got()], ['sent', '', want], name);
    await terms.drop(a.t);
  }
});

test('터미널에서 앞뒤로 넘기거나 골라 두신 것이 있어도, 카드에서 고르신 것만 남는다', async () => {
  const a = await asked(TWO);
  await terms.type(a.t, '1');
  await wait(async () => (await a.screen()).includes('무엇을 넣을까요?'), '둘째 물음');
  await terms.type(a.t, '2');
  await wait(async () => (await a.screen()).includes('[✔] 설탕'), '설탕이 켜짐');
  const s = await a.choose([at(1), at(0)]);
  assert.deepEqual([s.how, s.why, a.got()], ['sent', '', { '자리는 어디로 할까요?': '뒤', '무엇을 넣을까요?': '소금' }]);
});

test('쓰다 만 글이 있으면 치워 두었다가 되돌린다', async () => {
  const a = await asked(ONE);
  // 창이 뜨기 전에 쓰시던 글: 입력 칸에 남고 창은 글쇠를 받지 않는다
  await terms.type(a.t, '\x1b');
  await wait(() => row(a.t)?.state === 'idle', '창이 닫힘');
  await terms.type(a.t, `\x1b[200~골라 ${JSON.stringify(ONE)}\x1b[201~\r\x1b[200~쓰던 글\x1b[201~`);
  const c = await wait(() => { const c = card(a.t); return c?.items.length && c.key.startsWith('window:') && c.key !== `window:${a.ask}` ? c : null; }, '새 창');
  await wait(async () => sight(await a.screen())?.shut, '글이 남아 창이 멎음');
  const s = await hub.choose({ term: a.t, sid: a.sid, ask: c.key.slice(7), picks: [at(0)] });
  assert.deepEqual([s.how, s.why, a.got()], ['sent', '', { '어느 쪽으로 할까요?': '왼쪽' }]);
  await wait(async () => { const p = prompt(await a.screen()); return p.draft === '쓰던 글' && !p.stashed; }, '쓰던 글이 돌아옴');
});

test('누르면 안 될 때는 누르지 않는다', async () => {
  const a = await asked(ONE);
  const no = async (what: string, o: Partial<{ sid: string; ask: string; picks: Choice[] }>, why: RegExp) => { const s = await hub.choose({ term: a.t, sid: a.sid, ask: a.ask, picks: [at(0)], ...o }); assert.equal(s.how, 'refused', what); assert.match(s.why, why, what); };
  await no('다른 대화', { sid: 'ffffffff-0000-4000-8000-000000000000' }, /대화가 바뀌/);
  await no('다른 창', { ask: 'toolu_other' }, /창/);
  await no('물음보다 적게', { picks: [] }, /고르/);
  await no('없는 선택지', { picks: [at(7)] }, /고르/);
  await no('한 개 고르기에 둘', { picks: [at(0, 1)] }, /고르/);
  await no('아무것도 안 고름', { picks: [at()] }, /고르/);
  assert.equal(a.got(), undefined);
  // 창에 쓰시던 글
  await terms.type(a.t, '\x1b[B\x1b[B쓰던 말');
  await wait(async () => (await a.screen()).includes('3. 쓰던 말'), '창에 글을 쓰심');
  await no('창에 쓰시던 글', {}, /직접 쓰시던 글/);
  assert.ok((await a.screen()).includes('3. 쓰던 말'), '쓰시던 글은 그대로 있다');
  // 닫힌 창
  await terms.type(a.t, '\x1b');
  await wait(() => row(a.t)?.state === 'idle', '창이 닫힘');
  await no('닫힌 창', {}, /창/);
  assert.equal(a.got(), undefined);
});

test('화면의 물음이 카드와 다르거나 도중에 직접 치시면 멈춘다', async () => {
  // 화면이 다른 물음을 보이면 하나도 누르지 않는다
  const odd = await asked([{ ...ONE[0], shown: '운영 서버를 지울까요?' }]), s = await odd.choose([at(0)]);
  assert.deepEqual([s.how, odd.keys], ['refused', []]);
  assert.match(s.why, /창의 모양이/);
  // 둘째 물음부터 다르면 첫 물음까지만 고르고, 어디서 멈췄는지 말한다
  const half = await asked([TWO[0], { ...TWO[1], shown: '무엇을 지울까요?' }]), h = await half.choose([at(1), at(0)]);
  assert.deepEqual([h.how, half.keys, half.got()], ['left', ['2'], undefined]);
  assert.match(h.why, /^고르다가 멈췄습니다/);
  await wait(() => card(half.t)?.sent?.how === 'left', '까닭이 카드에 남음');
  // 넣는 사이에 치시면 거기서 손을 뗀다
  const busy = await asked(TWO), type = terms.type;
  terms.type = async (term, d) => { const r = await type.call(terms, term, d); if (term === busy.t) hub.touch(term, 'x'); return r; };
  try { const b = await hub.choose({ term: busy.t, sid: busy.sid, ask: busy.ask, picks: [at(1), at(0)] }); assert.equal(b.how, 'left'); assert.match(b.why, /직접 치셔서/); } finally { terms.type = type; }
  assert.equal(busy.got(), undefined);
});

test('끝이 같은 물음이 섞여 있어도 보이는 물음에만 고르고, 똑같은 물음이 둘이면 누르지 않는다', async () => {
  const like = [Q('할까요?', '가', ['예', '아니오']), Q('운영 배포를 할까요?', '나', ['예', '아니오'])], a = await asked(like);
  await terms.type(a.t, '\x1b[C');
  await wait(async () => (await a.screen()).includes('운영 배포'), '둘째 물음으로 넘겨 두심');
  const s = await a.choose([at(0), at(1)]);
  assert.deepEqual([s.how, a.got()], ['sent', { '할까요?': '예', '운영 배포를 할까요?': '아니오' }]);
  const twin = await asked([like[0], like[0]]), t = await twin.choose([at(0), at(1)]);
  assert.deepEqual([t.how, twin.keys], ['refused', []]);
});

test('글을 넣다가 멈췄으면 같은 답을 다시 보내 이어서 끝낸다', async () => {
  for (const [qs, picks, want] of [
    [ONE, [free('내일 아침에')], { '어느 쪽으로 할까요?': '내일 아침에' }],
    [TWO, [at(1), free('식초도 조금', 0)], { '자리는 어디로 할까요?': '뒤', '무엇을 넣을까요?': '소금, 식초도 조금' }],
  ] as [Q[], Choice[], Record<string, string>][]) {
    const a = await asked(qs), type = terms.type;
    // 글을 넣자마자 자판을 치신 것으로 만들어 멈추게 한다
    terms.type = async (term, d) => { const r = await type.call(terms, term, d); if (term === a.t && d.startsWith('\x1b[200~')) hub.touch(term, 'x'); return r; };
    try { assert.equal((await hub.choose({ term: a.t, sid: a.sid, ask: a.ask, picks })).how, 'left'); } finally { terms.type = type; }
    await wait(() => card(a.t)?.sent?.how === 'left', '멈춘 까닭이 카드에 남음');
    // 다른 답이면 창에 남은 글 때문에 거절하고, 멈춰 있다는 표시는 그대로 둔다
    const other = await a.choose(picks.map((p) => (p.text ? { ...p, text: '다른 말' } : p)));
    assert.notEqual(other.how, 'sent');
    await wait(() => card(a.t)?.sent?.how === 'left', '표시가 남아 있음');
    const s = await a.choose(picks);
    assert.deepEqual([s.how, s.why, a.got()], ['sent', '', want]);
  }
});

test('멈춘 뒤에 답을 고치셨으면, 부호 하나만 달라도 창에 남은 옛 답을 내지 않는다', async () => {
  for (const [old, now, many] of [['1.5배로', '15배로', false], ['-3도', '3도', false], ['A/B 둘 다 빼기!', 'A B 둘 다 빼기?', true]] as const) {
    const a = await asked([Q('얼마로 할까요?', '값', ['두 배', '세 배'], many)]), type = terms.type;
    terms.type = async (term, d) => { const r = await type.call(terms, term, d); if (term === a.t && d.startsWith('\x1b[200~')) hub.touch(term, 'x'); return r; };
    try { assert.equal((await hub.choose({ term: a.t, sid: a.sid, ask: a.ask, picks: [free(old)] })).how, 'left'); } finally { terms.type = type; }
    await new Promise((ok) => setTimeout(ok, 50));
    const s = await a.choose([free(now)]);
    assert.deepEqual([s.how, /직접 쓰시던 글/.test(s.why), a.got()], ['refused', true, undefined], `${old} → ${now}`);
    assert.deepEqual([(await a.choose([free(old)])).how, a.got()], ['sent', { '얼마로 할까요?': old }]);
  }
});

test('작은 칸에서는 고르는 동안만 터미널을 키우고, 끝나면 되돌린다', async () => {
  const big = [Q('올리는 때를 언제로 할까요?', '때', ['오늘 밤에 올리고 지켜본다', '내일 새벽에 올린다', '다음 주로 미룬다', '올리지 않는다'], true)], a = await asked(big, { cols: 44, rows: 12 });
  const size = async () => { const i = (await terms.list()).find((x) => x.id === a.t)!; return [i.cols, i.rows]; };
  const s = await a.choose([at(1, 3)]);
  assert.deepEqual([s.how, s.why, a.got()], ['sent', '', { '올리는 때를 언제로 할까요?': '내일 새벽에 올린다, 올리지 않는다' }]);
  assert.deepEqual(await size(), [44, 12]);
  // 선택지가 접히는 높이마다. 17줄이면 창의 줄 수로는 다 들어가는데도 접힌다
  for (const rows of [17, 14, 10]) {
    const x = await asked([Q('어디로 할까요?', '곳', ['가', '나', '다', '라'])].map((q) => ({ ...q, options: q.options.map((o) => ({ ...o, description: '' })) })), { cols: 64, rows });
    const s = await x.choose([at(3)]);
    assert.deepEqual([s.how, s.why, x.got()], ['sent', '', { '어디로 할까요?': '라' }], `${rows}줄`);
    await terms.drop(x.t);
  }
  // 고르는 사이에 칸의 크기를 바꾸셨으면 옛 크기로 되돌리지 않는다
  const w = await asked(big, { cols: 44, rows: 12 }), type = terms.type;
  let once = false;
  terms.type = async (term, d) => { const r = await type.call(terms, term, d); if (term === w.t && !once) { once = true; await terms.size(term, 150, 45); } return r; };
  try { assert.equal((await hub.choose({ term: w.t, sid: w.sid, ask: w.ask, picks: [at(1, 3)] })).how, 'sent'); } finally { terms.type = type; }
  a.t = w.t;
  assert.deepEqual(await size(), [150, 45]);
  // 멈추거나 거절해도 되돌린다
  const b = await asked([{ ...big[0], shown: '서버를 지울까요?' }], { cols: 44, rows: 12 });
  assert.equal((await b.choose([at(0)])).how, 'refused');
  a.t = b.t;
  assert.deepEqual(await size(), [44, 12]);
});

test('고르다 멈추면 치워 둔 글이 어디 있는지 말하고, 도중에 창을 닫으시면 그렇게 말한다', async () => {
  const a = await asked(ONE);
  await terms.type(a.t, '\x1b');
  await wait(() => row(a.t)?.state === 'idle', '창이 닫힘');
  await terms.type(a.t, `\x1b[200~골라 ${JSON.stringify([{ ...ONE[0], shown: '다른 물음' }])}\x1b[201~\r\x1b[200~쓰던 글\x1b[201~`);
  const c = await wait(() => { const c = card(a.t); return c?.items.length && c.key.startsWith('window:') && c.key !== `window:${a.ask}` ? c : null; }, '새 창');
  await wait(async () => sight(await a.screen())?.shut, '글이 남아 창이 멎음');
  const s = await hub.choose({ term: a.t, sid: a.sid, ask: c.key.slice(7), picks: [at(0)] });
  assert.equal(s.how, 'left');
  assert.match(s.why, /쓰시던 글은 치워 두었습니다.*⌃S/);
  const b = await asked(TWO), type = terms.type;
  terms.type = async (term, d) => type.call(terms, term, term === b.t && d === '2' ? '\x1b' : d);
  try { const r = await hub.choose({ term: b.t, sid: b.sid, ask: b.ask, picks: [at(1), at(0)] }); assert.deepEqual([r.how, /선택지 창이 떠 있지 않습니다/.test(r.why)], ['left', true], r.why); } finally { terms.type = type; }
});

test('선택지가 없는 물음은 터미널에 맡기고, 긴 한글도 그대로 들어간다', async () => {
  const t = await r.claude();
  await terms.type(t, `\x1b[200~골라 ${JSON.stringify([{ question: '몇 개로 할까요?', header: '수', kind: 'number', options: [] }])}\x1b[201~\r`);
  const c = await wait(() => { const c = card(t); return c?.key?.startsWith('window:') && c.items.length ? c : null; }, '카드에 물음이 뜸');
  assert.deepEqual([c.lane, c.items[0].options], ['손이 필요한 것', []]);
  const s = await hub.choose({ term: t, sid: row(t)!.sid!, ask: c.key.slice(7), picks: [free('셋')] });
  assert.deepEqual([s.how, /터미널에서 답해/.test(s.why)], ['refused', true]);
  const long = '긴 글을 그대로 넣습니다 '.repeat(250).trim(), a = await asked(ONE), l = await a.choose([free(long)]);
  assert.deepEqual([l.how, a.got()?.['어느 쪽으로 할까요?'] === long], ['sent', true], l.why);
});

test('같은 번호로 두 번 와도 한 번만 누른다', async () => {
  const a = await asked(ONE), n = 'pick-0123456789';
  const [x, y] = await Promise.all([a.choose([at(0)], n), a.choose([at(1)], n)]);
  assert.deepEqual([x.how, y.how, a.keys], ['sent', 'sent', ['1']]);
  assert.deepEqual(a.got(), { '어느 쪽으로 할까요?': '왼쪽' });
});

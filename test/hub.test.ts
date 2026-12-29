import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Push } from '../src/hub.ts';
import { rig } from './rig.ts';

const r = await rig(), { hub, terms, wait, row, card } = r;
const { put } = await import('../src/state.ts');
const heard: Push[] = [];
hub.on = (p) => { heard.push(p); };
hub.start();
after(() => r.close());
const say = (term: string, text: string, ids: string[] = []) => hub.answer({ term, sid: row(term)!.sid, ids, text });
const file = (sid: string) => readFileSync(join(r.home, '.claude/projects/x', `${sid}.jsonl`), 'utf8');

test('빈 셸을 열고, 그 안에서 뜬 Claude 를 알아보고, 물음을 카드로 올린다', async () => {
  const term = await hub.open({ folder: join(r.home, 'projects/가나'), claude: false });
  await wait(() => row(term)?.state === 'shell', '빈 셸');
  assert.equal(row(term)!.name, '셸');
  // 은석님이 손으로 치신 것과 같은 길
  await terms.type(term, `node ${import.meta.dirname}/fake-claude.mjs ${r.home}\r`);
  await wait(() => row(term)?.state === 'idle', 'Claude 를 알아봄');
  assert.deepEqual(await say(term, '크롤러를 점검하고 물어봐'), { how: 'sent', why: '' });
  await wait(() => card(term)?.lane === '답할 것', '답할 것');
  assert.deepEqual(card(term)!.items.map((i) => i.ask), ['크롤러를 운영에 배포할까요?', '알림을 켤까요?']);
  await wait(() => row(term)?.asks === 2, '줄에 물음 수');
  assert.equal(row(term)!.name, '크롤러 손보기');
  assert.equal(row(term)!.line, '크롤러를 운영에 배포할까요?');
});

test('답은 물음마다 한 번만 나가고, 답하지 않은 물음은 남는다', async () => {
  const term = hub.view.rows.find((x) => x.asks === 2)!.term, [a, b] = card(term)!.items, sid = row(term)!.sid;
  const text = `1. 「${a.said}」 → 진행\n\n아래는 아직 답하지 않았습니다. 진행하지 말고 기다려 주세요.\n2. 「${b.said}」`;
  const both = await Promise.all([say(term, text, [a.id]), say(term, text, [a.id])]);
  assert.deepEqual(both.map((x) => x.how).sort(), ['refused', 'sent'], '두 번 눌러도 한 번만 나간다');
  await wait(() => card(term)?.items.length === 1 && card(term)!.items[0].left, '남은 물음');
  assert.equal(card(term)!.items[0].said, b.said);
  assert.equal(file(sid).split('→ 진행').length - 1, 1);
  assert.equal((await say(term, text, [a.id])).how, 'refused', '그사이 사라진 물음에는 보내지 않는다');
  // 남은 물음을 치우면 새 보고가 와도 다시 올라오지 않고, 되돌리면 돌아온다
  await wait(() => card(term)?.key, '판정');
  await hub.clear(card(term)!.id, card(term)!.key, '이미 처리함');
  assert.deepEqual([card(term)!.lane, row(term)!.asks, put.get(`물음|${b.id}`)?.why], ['끝남', 0, '이미 처리함']);
  await hub.clear(card(term)!.id, card(term)!.key, null);
  assert.deepEqual([card(term)!.lane, row(term)!.asks, put.get(`물음|${b.id}`)], ['답할 것', 1, null]);
});

test('고르는 창이 떠 있으면 글을 넣지 않고, 무엇을 묻는지 보인다', async () => {
  const term = await r.claude();
  await say(term, '창 띄워');
  await wait(() => row(term)?.state === 'window', '창');
  assert.equal(row(term)!.line, '무엇으로 할까요?');
  const before = await terms.text(term);
  assert.deepEqual([(await say(term, '승인합니다')).how, await terms.text(term)], ['refused', before]);
  assert.equal(await hub.desk.hold(term), '은석님의 답을 기다리는 창이 떠 있습니다');
});

test('받았는지 모르면 모른다고 하고 같은 물음에 다시 보내지 않는다', async () => {
  const term = await r.claude();
  await say(term, '물어봐 주세요, 다른 일입니다');
  await wait(() => card(term)?.items.length === 2, '물음');
  const [a] = card(term)!.items;
  assert.equal((await say(term, '무시될 답', [a.id])).how, 'unknown');
  await wait(() => card(term)?.sent?.how === 'unknown', '모름 표시');
  assert.equal(card(term)!.lane, '손이 필요한 것');
  assert.equal((await say(term, '다시', [a.id])).how, 'refused');
});

test('/clear 로 대화가 바뀌면 이름을 새로 짓고, 직접 붙인 이름은 그대로 둔다', async () => {
  const term = await r.claude();
  await say(term, '첫 일을 하고 물어봐 주세요');
  await wait(() => row(term)?.name === '크롤러 손보기', '지은 이름');
  const sid = row(term)!.sid;
  await terms.type(term, '/clear');
  await new Promise((ok) => setTimeout(ok, 60));
  await terms.type(term, '\r');
  await wait(() => row(term)?.sid !== sid, '새 대화 번호');
  assert.equal(row(term)!.name, '새 세션');
  hub.name(term, '  코디네이터 ');
  await wait(() => row(term)?.named, '직접 붙인 이름');
  await say(term, '다른 일을 하고 물어봐 주세요');
  await wait(() => row(term)?.asks, '물음');
  assert.equal(row(term)!.name, '코디네이터');
});

test('도는 일이 있으면 닫기 전에 무엇이 남았는지 알리고, 닫은 것은 되살린다', async () => {
  const term = await r.claude();
  await say(term, '뒤에서 시험을 돌려 주세요');
  await wait(() => row(term)?.state === 'background', '뒤에서 도는 중');
  assert.equal(row(term)!.line, '긴 시험');
  hub.name(term, '닫을 것');
  const ask = await hub.close(term, false);
  assert.deepEqual([ask!.name, ask!.running], ['닫을 것', ['긴 시험']]);
  assert.ok(row(term), '확인하기 전에는 닫지 않는다');
  const sid = row(term)!.sid;
  assert.equal(await hub.close(term, true), null);
  await wait(() => !row(term) && hub.view.closed.some((c) => c.term === term), '닫힘');
  // 가짜 Claude 는 끊겨도 등록부를 치우지 않는다. 진짜도 강제로 끄면 그렇다
  await wait(async () => { await hub.latest(); return !hub.board.cards.some((c) => c.sid === sid); }, '세션이 사라짐');
  const back = (await hub.reopen())!.term;
  await wait(() => row(back)?.state === 'idle', '되살아남');
  assert.deepEqual([row(back)!.sid, row(back)!.name], [sid, '닫을 것']);
  assert.ok(!hub.view.closed.some((c) => c.term === term));
  await assert.rejects(hub.open({ folder: r.home, claude: true, sid }), /이미 다른 칸에 열려/);
});

test('칸을 나누면 같은 탭에 놓이고, 셸이 끝나면 그 칸만 닫힌다', async () => {
  const a = await hub.open({ folder: r.home, claude: false }), b = await hub.open({ folder: r.home, claude: false, near: a, dir: 'col' });
  await wait(() => row(b), '옆 칸');
  assert.equal(row(a)!.tab, row(b)!.tab);
  assert.deepEqual(hub.view.tabs.find((t) => t.id === row(a)!.tab)!.layout, { dir: 'col', at: 0.5, kids: [{ term: a }, { term: b }] });
  await terms.type(b, 'exit\r');
  await wait(() => !row(b), '끝난 칸');
  assert.deepEqual(hub.view.tabs.find((t) => t.id === row(a)!.tab)!.layout, { term: a });
});

test('배치 파일을 잃어도 도는 터미널은 목록에 돌아오고, 상주에 없는 것은 끊겼다고 보인다', async () => {
  const { Hub } = await import('../src/hub.ts'), { Terms } = await import('../src/terms.ts');
  const term = await r.claude(), saved = readFileSync(join(r.home, 'state/tabs.json'), 'utf8');
  hub.stop();
  rmSync(join(r.home, 'state/tabs.json'));
  const t2 = new Terms(), h2 = new Hub(t2);
  await h2.latest();
  assert.equal(h2.view.rows.find((x) => x.term === term)?.state, 'idle');
  const s = JSON.parse(saved);
  s.terms.term_gone = { folder: r.home, name: '끊긴 것', title: '', sid: '', born: 1, seen: 1 };
  s.tabs.push({ id: 'x', layout: { term: 'term_gone' } });
  r.write('state/tabs.json', s);
  const h3 = new Hub(t2);
  await h3.latest();
  assert.equal(h3.view.rows.find((x) => x.term === 'term_gone')?.state, 'lost');
  await h3.revive('term_gone');
  await wait(async () => { await h3.latest(); return h3.view.rows.find((x) => x.term === 'term_gone')?.state === 'shell'; }, '되살아난 셸');
  h3.stop(); h2.stop(); t2.close();
  hub.start();
});

test('새 물음만 한 번 알리고, 보고 계신 세션은 알리지 않는다', async () => {
  const told = () => heard.filter((p) => p.ev === 'notify');
  const term = await r.claude(), eye = {}, before = told().length;
  hub.looking.set(eye, { terms: [term], front: true });
  await say(term, '보고 있을 때 물어봐');
  await wait(() => row(term)?.asks === 2, '물음');
  assert.equal(told().length, before, '보고 계시면 조용하다');
  hub.looking.set(eye, { terms: [term], front: false });
  await say(term, '자리를 비운 사이 물어봐');
  const n = await wait(() => told()[before], '알림');
  assert.deepEqual([n.ev === 'notify' && n.path, n.ev === 'notify' && n.body], [`/s/${term}`, '크롤러를 운영에 배포할까요?']);
  await hub.latest(); await hub.latest();
  assert.equal(told().length, before + 1);
});

test('멈추기는 누르기 직전에 상태를 다시 보고, 확실히 일하는 중일 때만 한 번 누른다', async () => {
  const term = await r.claude(), sid = row(term)!.sid!, reg = join(r.home, '.claude/sessions', `${(await hub.desk.list()).find((x) => x.id === term)!.pid}.json`), keys: string[] = [], type = terms.type;
  const busy = async (n = 1) => { for (let i = 0; i < n; i++) await say(term, `오래 걸리는 일 ${i}`); await wait(() => row(term)?.state === 'working', '일하는 중'); }, no = (why: RegExp) => assert.rejects(hub.halt(term, sid), { message: why });
  terms.type = async (t, d) => { if (t === term) keys.push(d); return type.call(terms, t, d); };
  try {
    await no(/일하는 중이 아닙니다/);
    await busy();
    const was = JSON.parse(readFileSync(reg, 'utf8')), put = (o: object) => writeFileSync(reg, JSON.stringify({ ...was, ...o }));
    keys.length = 0;
    // 화면이 아는 목록에는 아직 일하는 중인데 그사이 쉬게 됐거나, 모르는 상태이거나, 목록을 못 읽는다
    for (const [o, why] of [[{ status: 'idle' }, /일하는 중이 아닙니다/], [{ status: 'compacting' }, /모르는 상태\(compacting\)/], [{ entrypoint: '' }, /목록을 읽지 못해/]] as const) { put(o); await no(why); }
    put({});
    // 기록 보기에서 누르면 멈추지 않고 그 화면만 닫힌다
    await type.call(terms, term, '\x0f');
    await wait(async () => !(await terms.text(term, 60)).includes('❯'), '기록 보기');
    await no(/입력 칸이 보이지 않아/);
    await type.call(terms, term, '\x0f');
    await wait(async () => (await terms.text(term, 60)).includes('❯'), '돌아옴');
    assert.deepEqual(keys, [], '하나도 누르지 않았다');
    // 줄 서 있던 일이 있으면 둘째 누르기가 그 일을 멈춘다
    await say(term, '오래 걸리는 일 뒤에 할 일');
    const [a, b] = await Promise.all([hub.halt(term, sid), hub.halt(term, sid)]);
    assert.deepEqual([keys.filter((k) => k === '\x1b').length, a.note === b.note, row(term)?.state], [1, true, 'working']);
  } finally { terms.type = type; }
});

test('줄 서 있던 말씀으로 넘어가느라 잠깐 쉬는 것은 멈췄다고 하지 않는다', async () => {
  const term = await r.claude(), sid = row(term)!.sid!, reg = join(r.home, '.claude/sessions', `${(await hub.desk.list()).find((x) => x.id === term)!.pid}.json`), type = terms.type;
  await say(term, '오래 걸리는 일');
  await wait(() => row(term)?.state === 'working', '일하는 중');
  const was = readFileSync(reg, 'utf8');
  terms.type = async (t, d) => {
    if (t !== term || d !== '\x1b') return type.call(terms, t, d);
    writeFileSync(reg, JSON.stringify({ ...JSON.parse(was), status: 'idle' }));
    setTimeout(() => writeFileSync(reg, was), 150);
  };
  try { assert.match((await hub.halt(term, sid)).note, /지금도 일하는 중/); } finally { terms.type = type; }
});

test('오르카에서 닫으신 세션은 「닫은 세션」에 올라와 여기서 이어진다', async () => {
  const { sys } = await import('../src/live.ts'), MOVED = randomUUID(); // 이어서 띄우는 번호라 진짜 꼴이어야 한다
  sys.leftFor = 200;
  const orca = (sid: string, first: string, folder = 'projects/다라') => {
    const p = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    after(() => p.kill());
    r.write(`.claude/projects/x/${sid}.jsonl`, first && `${JSON.stringify({ type: 'user', promptSource: 'typed', origin: { kind: 'human' }, timestamp: new Date().toISOString(), message: { content: first } })}\n`);
    r.write(`.claude/sessions/${p.pid}.json`, { pid: p.pid, sessionId: sid, cwd: join(r.home, folder), name: `오르카 ${sid} (Fork)`, status: 'idle', statusUpdatedAt: 1, entrypoint: 'cli', procStart: String(p.pid) });
    return p;
  };
  const gone = [orca(MOVED, '본인인증 화면을 새로 붙여줘'), orca('s-short', 'ㄱㄱ'), orca('s-old', '계정을 바꿔도 이어질 일을 해줘'), orca('s-none', ''), orca('s-temp', '시험 삼아 띄운 일', 'temp/gj-1')];
  await wait(() => [MOVED, 's-short', 's-old', 's-none', 's-temp'].every((s) => hub.board.cards.some((c) => c.sid === s)), '오르카 세션 다섯');
  // 계정을 바꾸면 같은 대화가 새 번호로 이어진다. 닫으신 것이 아니다
  orca('s-new', '계정을 바꿔도 이어질 일을 해줘');
  await wait(() => hub.board.cards.some((c) => c.sid === 's-new'), '바꾼 계정의 세션');
  for (const p of gone) p.kill();
  const c = await wait(() => hub.view.closed.find((x) => x.term === `other_${MOVED}`), '「닫은 세션」에 오름');
  assert.deepEqual([c.name, c.folder], ['본인인증 화면을 새로 붙여줘', '~/projects/다라']);
  await hub.latest();
  assert.deepEqual(hub.view.closed.filter((x) => x.term.startsWith('other_')).map((x) => [x.term, x.name]).sort(), [[`other_${MOVED}`, c.name], ['other_s-short', '오르카 s-short']]);
  assert.ok(hub.tabs.closed.some((x) => x.term === 'other_s-temp'), '임시 폴더에서 돈 것은 적어 두되 보이지 않는다');
  assert.equal(await hub.reopen(), null, '⌘⇧T 는 여기서 닫은 것만 되살린다');
  const t = (await hub.reopen(`other_${MOVED}`))!.term;
  await wait(() => row(t)?.state === 'idle', '이어 열림');
  assert.deepEqual([row(t)!.sid, row(t)!.name, hub.view.closed.map((x) => x.term)], [MOVED, c.name, ['other_s-short']]);
});

test('칸을 닫기 전에는 앱을 꺼 두셨어도 그 대화의 보고만 읽는다. 끝내 못 읽으면 모른다고 남긴다', async () => {
  const { sys } = await import('../src/live.ts'), { deps } = await import('../src/cards.ts'), { ask } = deps, usual = sys.judgeFor, [a, b] = await Promise.all([r.claude(), r.claude()]), asked: string[] = [];
  deps.seen = () => false;
  deps.ask = (text) => { asked.push(text); return ask(text); };
  try {
    await say(a, '이것을 하고 물어봐');
    await say(b, '저것을 하고 알려줘');
    await wait(() => [a, b].every((t) => row(t)?.unsure && row(t)?.state === 'idle'), '못 읽은 보고 둘');
    await hub.latest();
    assert.deepEqual(asked, []);
    assert.equal(await hub.read(a), true);
    assert.deepEqual([row(a)!.unsure, row(a)!.asks, row(b)!.unsure, asked.length], [false, 2, true, 1]);
    // 판정이 돌아오지 않으면 정해 둔 만큼만 기다린다
    let free = () => {};
    deps.ask = (text) => new Promise((ok) => { free = () => ok(ask(text)); });
    sys.judgeFor = 700;
    const from = Date.now();
    assert.equal(await hub.read(b), true);
    assert.ok(row(b)!.unsure && Date.now() - from < 5000, `${Date.now() - from}ms`);
    sys.judgeFor = usual;
    free();
    await hub.read(b);
    assert.deepEqual([row(b)!.unsure, row(b)!.asks], [false, 0]);
  } finally { Object.assign(deps, { ask, seen: () => true }); sys.judgeFor = usual; }
});

test('답을 넣는 동안에는 은석님이 쓰시는 칸이다', async () => {
  // 답하신 물음은 카드에서 먼저 내려가고 세션은 아직 쉬고 있다. 그 틈에 다른 세션이 닫으면 답이 사라진다
  const term = await r.claude(), used = async () => (await hub.desk.list()).find((x) => x.id === term)!.used, { type } = terms, seen: number[] = [];
  assert.equal(await used(), 0);
  terms.type = async (id, d) => { if (id === term) seen.push(await used()); return type(id, d); };
  try { assert.equal((await say(term, '일을 해 줘')).how, 'sent'); } finally { terms.type = type; }
  assert.ok(seen.length && seen.every(Boolean), String(seen));
  // 넣지 못했으면 쓰신 칸이 아니다
  const other = await r.claude();
  await say(other, '창 띄워');
  await wait(() => row(other)?.state === 'window', '창');
  const was = (await hub.desk.list()).find((x) => x.id === other)!.used;
  assert.equal((await say(other, '승인합니다')).how, 'refused');
  assert.equal((await hub.desk.list()).find((x) => x.id === other)!.used, was);
});

test('앱을 꺼 두신 사이의 물음은 다시 보실 때 몰아서 알리지 않는다. 잠깐 끊긴 것이면 알린다', async () => {
  const { sys } = await import('../src/live.ts'), { deps } = await import('../src/cards.ts'), usual = sys.darkFor, term = await r.claude(), told = () => heard.filter((p) => p.ev === 'notify' && p.path === `/s/${term}`).length;
  const away = async (text: string) => {
    deps.seen = () => false;
    await say(term, text);
    await wait(() => row(term)?.maybe === '알림을 켤까요?', '읽지 못한 물음');
    assert.deepEqual([row(term)!.asks, row(term)!.unsure, card(term)!.lane], [0, true, '읽는 중']);
    const { maybe, unsure } = (await hub.close(term, false))!;
    assert.deepEqual([maybe, unsure], ['알림을 켤까요?', true], '닫기 전에 보여 드린다');
    deps.seen = () => true;
    await wait(() => row(term)?.asks === 2 && !row(term)!.maybe, '물음');
    await hub.latest();
  };
  try {
    sys.darkFor = 0;
    await away('앱을 끈 사이 물어봐');
    assert.equal(told(), 0);
    await say(term, '다시 켠 뒤 물어봐');
    await wait(told, '새 물음');
    sys.darkFor = usual;
    await away('줄이 잠깐 끊긴 사이 물어봐');
    assert.equal(told(), 2);
    // 창은 읽지 않아도 안다. 받을 화면이 없을 때 알린 것으로 치면 다시 붙어도 모르신다
    deps.seen = () => false;
    await say(term, `골라 ${JSON.stringify([{ question: '어느 쪽으로 할까요?', header: '방향', options: [{ label: '왼쪽' }, { label: '오른쪽' }] }])}`);
    await wait(() => card(term)?.by === 'window', '창');
    await hub.latest();
    assert.equal(told(), 2);
    deps.seen = () => true;
    await wait(() => told() === 3, '다시 붙은 뒤의 알림');
  } finally { deps.seen = () => true; sys.darkFor = usual; }
});

test('켜기 전부터 있던 물음은 늦게 읽혀도 알리지 않고, 그 뒤의 새 물음만 알린다', async () => {
  const { sys } = await import('../src/live.ts'), { Hub } = await import('../src/hub.ts'), sid = randomUUID(), from = heard.length;
  const line = (o: object) => `${JSON.stringify({ timestamp: new Date(Date.now() - 3600_000).toISOString(), ...o })}\n`;
  r.write(`.claude/projects/x/${sid}.jsonl`, [
    line({ type: 'user', promptSource: 'typed', origin: { kind: 'human' }, message: { content: '크롤러를 점검해 줘' } }), line({ type: 'progress', x: 'ㅁ'.repeat(4000) }).repeat(2500),
    line({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: '묵은 일입니다. 크롤러를 운영에 배포할까요?' }] } }),
  ].join(''));
  const seen = (term: string) => heard.slice(from).flatMap((p) => (p.ev === 'board' ? p.board.cards.filter((c) => c.terminal === term) : [])), told = (term: string) => heard.slice(from).flatMap((p) => (p.ev === 'notify' && p.path === `/s/${term}` ? [p.body] : []));
  sys.readFor = 0;
  const term = await r.claude(undefined, { sid });
  assert.deepEqual([seen(term)[0].lane, seen(term)[0].by], ['읽는 중', 'pending'], '다 읽기를 기다리지 않고 먼저 보인다');
  sys.readFor = 700;
  await wait(() => card(term)?.items.length === 1, '묵은 물음');
  await hub.latest();
  assert.deepEqual(told(term), []);
  await say(term, '다시 보고 물어봐');
  await wait(() => told(term).length, '새 물음');
  assert.deepEqual(told(term), ['크롤러를 운영에 배포할까요?']);
  // 아직 읽지 못한 세션이 있으면 「기다리는 것 없음」이라고 하지 않는다
  const h = new Hub(terms), reading = seen(term)[0], count = (...cards: typeof reading[]) => { h.board = { cards, error: '' }; return h.count; };
  assert.deepEqual([count(), count(reading), count(reading, card(term)!), count({ ...reading, key: 'v4:판정 중' })], [0, -1, 1, 0]);
});

test('판정이 실패했던 보고도 쉬는 때가 지났으면 칸을 닫기 앞에서 다시 읽고, 부른 쪽이 끊기면 그만 기다린다', async () => {
  const { deps } = await import('../src/cards.ts'), { ask } = deps, real = Date.now, term = await r.claude(), face = () => [row(term)!.asks, row(term)!.unsure, row(term)!.maybe];
  let n = 0, free = () => {};
  deps.seen = () => false;
  deps.ask = async () => { n++; throw new Error('한도'); };
  try {
    r.write('reply.txt', '크롤러를 운영에 배포할까요?\n\n그동안 이것을 합니다.\n- 하나\n- 둘\n- 셋');
    await say(term, '점검해 줘');
    await wait(() => row(term)?.unsure && row(term)?.state === 'idle', '못 읽은 보고');
    for (let i = 0; i < 2; i++) assert.equal(await hub.read(term), true);
    assert.deepEqual([n, ...face()], [1, 0, false, '크롤러를 운영에 배포할까요?'], '쉬는 동안에는 다시 부르지 않는다');
    // 앞 보고를 읽지 못한 채 다음 일을 마쳐도, 한꺼번에 정리할 때 닫지 않는다
    rmSync(join(r.home, 'reply.txt'));
    deps.ask = (text) => (text.includes('다른 일') ? ask(text) : Promise.reject(new Error('한도')));
    await say(term, '다른 일은 어떻게 됐어?');
    await wait(() => row(term)?.state === 'idle' && card(term)?.report.includes('다른 일'), '다음 보고');
    await hub.read(term);
    assert.deepEqual([card(term)!.lane, ...face()], ['끝남', 0, false, '크롤러를 운영에 배포할까요?']);
    assert.equal((await hub.close(term, false, true))?.maybe, '크롤러를 운영에 배포할까요?');
    deps.ask = (text) => new Promise((ok) => { free = () => ok(ask(text)); });
    Date.now = () => real() + 120_000;
    const stop = new AbortController(), from = real(), reading = hub.read(term, stop.signal);
    setTimeout(() => stop.abort(), 700);
    assert.equal(await reading, false);
    assert.ok(real() - from < 10_000 && row(term)!.unsure, `${real() - from}ms`);
    deps.ask = ask;
    free();
    assert.equal(await hub.read(term), true);
    assert.deepEqual(face(), [1, false, '']);
  } finally { Date.now = real; Object.assign(deps, { ask, seen: () => true }); }
});

/** 시계를 ms 만큼 앞으로 돌려 놓고 본다 */
const later = async (ms: number, f: () => Promise<void>) => { const real = Date.now; Date.now = () => real() + ms; try { await hub.latest(); await f(); } finally { Date.now = real; } };
test('답하지 않으신 지 사흘이 넘은 칸도 다른 세션이 닫지 못한다. 줄에서 보채지는 않는다', async () => {
  const { stays } = await import('../src/desk.ts'), term = await r.claude();
  await say(term, '점검하고 물어봐');
  await wait(() => row(term)?.asks === 2, '물음');
  assert.match(stays(hub.desk.row(term)), /답을 기다리는 것이 있습니다/);
  await later(3 * 86400_000 + 60_000, async () => {
    assert.deepEqual([card(term)!.lane, card(term)!.items.length, row(term)!.asks], ['묵은 물음', 2, 0]);
    assert.match(stays(hub.desk.row(term)), /사흘이 넘은 물음/);
  });
});

test('한도로 멈춘 칸은 다른 세션이 닫지 못하고, 거기서 Claude 가 꺼지면 되살리실 칸으로 남는다', async () => {
  const { stays } = await import('../src/desk.ts'), term = await r.claude();
  await say(term, '로그를 정리해');
  await wait(() => row(term)?.state === 'idle' && card(term)?.by === 'model', '보고');
  assert.equal(stays(hub.desk.row(term)), '');
  const line = (o: object) => appendFileSync(join(r.home, '.claude/projects/x', `${row(term)!.sid}.jsonl`), `${JSON.stringify({ timestamp: new Date().toISOString(), ...o })}\n`);
  line({ type: 'user', promptSource: 'typed', origin: { kind: 'human' }, message: { content: '이어서 해줘' } });
  line({ type: 'assistant', isApiErrorMessage: true, message: { stop_reason: 'stop_sequence', content: [{ type: 'text', text: "You've hit your limit" }] } });
  await later(60_000, async () => {
    assert.deepEqual([card(term)!.lane, !!card(term)!.stuck, row(term)!.asks], ['손이 필요한 것', true, 0]);
    assert.match(stays(hub.desk.row(term)), /멈춰 있습니다/);
    process.kill(card(term)!.pid, 'SIGKILL');
    await wait(async () => { await hub.latest(); return !card(term); }, '꺼짐');
  });
  await later(120_000, async () => { await wait(() => row(term)!.state === 'cut', '되살릴 칸'); });
});

test('요약하지 못한 카드를 치우신 뒤에 읽혔어도, 되돌리시면 물음이 돌아온다', async () => {
  const { deps } = await import('../src/cards.ts'), { ask } = deps, real = Date.now, term = await r.claude(), clear = (why: '이미 처리함' | null) => hub.clear(card(term)!.id, card(term)!.key, why), face = () => [card(term)!.by, card(term)!.lane, card(term)!.put, row(term)!.asks];
  deps.ask = async () => { throw new Error('한도'); };
  try {
    await say(term, '치울 것을 물어봐');
    await wait(() => card(term)?.by === 'failed' && row(term)?.state === 'idle', '요약 실패');
    await hub.clear(card(term)!.id, card(term)!.key, '이미 처리함', { ids: [], seen: [] });
    assert.deepEqual(face(), ['failed', '답할 것', null, 0], '그 원문이 없던 화면에서 누르셨다');
    await clear('이미 처리함');
    assert.deepEqual(face(), ['failed', '끝남', '이미 처리함', 0]);
    deps.ask = ask;
    Date.now = () => real() + 120_000;
    await wait(async () => { await hub.latest(); return card(term)!.by === 'model'; }, '다시 읽힘');
    assert.deepEqual(face(), ['model', '끝남', '이미 처리함', 0]);
    await clear(null);
    assert.deepEqual(face(), ['model', '답할 것', null, 2]);
    // 쓰시는 동안에는 카드를 새로 그리지 않는다. 그 화면에 없던 물음까지 함께 치우지 않는다
    const [one, two] = card(term)!.items.map((i) => i.id), only = (ids: string[]) => hub.clear(card(term)!.id, card(term)!.key, '이미 처리함', { ids, seen: [], stuck: false });
    await only([one]);
    assert.deepEqual([card(term)!.put, card(term)!.items.map((i) => i.id)], [null, [two]]);
    await only([two]);
    assert.deepEqual(face(), ['model', '끝남', '이미 처리함', 0]);
  } finally { Date.now = real; deps.ask = ask; }
});

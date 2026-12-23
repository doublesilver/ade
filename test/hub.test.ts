import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Push } from '../src/hub.ts';
import { rig } from './rig.ts';

const r = await rig(), { hub, terms, wait, row, card } = r;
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
  assert.equal(card(term)!.items.filter((i) => i.left).length, 0);
  await hub.clear(card(term)!.id, card(term)!.key, null);
  assert.equal(card(term)!.items.filter((i) => i.left).length, 1);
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
  const back = await hub.reopen();
  await wait(() => row(back!)?.state === 'idle', '되살아남');
  assert.deepEqual([row(back!)!.sid, row(back!)!.name], [sid, '닫을 것']);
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

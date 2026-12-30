import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { halfway, prompt } from '../src/prompt.ts';
import { clean, send, type Door } from '../src/send.ts';
import { LEAD, lead } from '../src/words.ts';
import { rig } from './rig.ts';

const r = await rig(), { hub, terms, wait, row } = r;
hub.start();
after(() => r.close());
/** 그 세션이 받은 말들 */
const said = (term: string) => { const p = join(r.home, '.claude/projects/x', `${row(term)!.sid}.jsonl`); return existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter((l) => l.includes('"type":"user"')).map((l) => JSON.parse(l).message.content as string) : []; };
const answer = (term: string, text: string) => hub.answer({ term, sid: row(term)!.sid, ids: [], text });
const draft = async (term: string) => prompt(await terms.text(term, 60, true));
const typed = async (term: string, d: string, want: string) => { await terms.type(term, d); await wait(async () => (await draft(term)).draft === want, `입력 칸이 「${want}」`); };

test('입력 칸을 화면에서 알아본다: 세션 이름이 적힌 줄금, 여러 줄, 아래 붙는 상태줄', () => {
  const rule = '─'.repeat(40), named = `${'─'.repeat(28)} 크롤러 손보기 ─`;
  const box = (s: string) => { const { draft, stashed, shell } = prompt(s); return [draft, stashed, shell]; };
  assert.deepEqual(box(`답\n\n${rule}\n❯\n${rule}\n  ⏵⏵ auto mode on`), ['', false, false]);
  assert.deepEqual(box(`본문 ${rule}\n   ◐ medium · /effort · draft stashed\n${named}\n❯ 첫 줄\n  둘째 줄\n${rule}\n  [Opus] 12%\n  ◯ ade-build  ▰▰▱▱  1/2`), ['첫 줄\n  둘째 줄', true, false]);
  assert.deepEqual(box(`${rule}\n! ls\n${rule}`), ['! ls', false, true], '셸 명령 칸');
  for (const s of [`${rule}\n  Showing detailed transcript · ctrl+o to toggle`, 'sh-3.2$ ', '']) assert.equal(prompt(s).draft, null, s);
  // 글이 길어 첫 줄이 말려 올라간 칸(진짜 2.1.357 화면)
  assert.match(prompt(`⏺ ok done\n─── ↑ 2 more ${rule}\n  건드리지 마세요. 이번 배포는\n  알려 주세\n${rule}\n  ⏵⏵ auto mode on`).draft ?? '', /^건드리지[\s\S]*알려 주세$/);
  assert.match(prompt(`${rule}\n❯ 위\n  ${'─'.repeat(20)}\n  아래\n${rule}\n  ⏵⏵ auto mode on`).draft ?? '', /^위[\s\S]*아래$/, '쓴 글 속의 줄금은 테두리가 아니다');
  assert.equal(prompt(`${'─'.repeat(30)} sub work ─\n❯\n${rule}\n  ⏸ manual mode on · esc to stop\n  ◯ main\n  ⏺ general-purpose  sub work    6s`).draft, null, '하위 일꾼 화면의 칸은 본 세션의 칸이 아니다');
  // 칸이 좁고 이름이 길면 이름이 위 줄금을 다 채운다. 앞의 ─ 가 하나만 남거나 아예 없다(진짜 2.1.358 을 폭 48·30 으로 띄워 잰 모양)
  for (const top of ['─ 픽코앱 결제 화면 전면 검수와 고침 마무리… ─', ' [코디네이터] 픽코앱 결제 화면… ─']) assert.deepEqual([box(`답\n${top}\n❯ 쓰던 글\n${rule}\n  ⏵⏵ auto`), box(`답\n${top}\n❯\n${rule}`)], [['쓰던 글', false, false], ['', false, false]], top);
  assert.match(prompt(`답\n─── ↑ 12 more ─ 픽코앱 결제 화면… ─\n  둘째 줄\n  셋째 줄\n${rule}`).draft ?? '', /^둘째 줄[\s\S]*셋째 줄$/);
  assert.equal(prompt(` 표의 끝 ─\n다음 줄\n${rule}`).draft, null, '아래가 입력 칸이 아니면 위 줄금이 아니다');
  // 창이 뜬 채 글이 남은 화면. 선택지의 ❯ 는 입력 칸이 아니다
  const ask = ` Do you want to proceed?\n ❯ 1. Yes\n   2. No\n`;
  assert.deepEqual([prompt(`${rule}\n${ask}\n tab to amend`).draft, prompt(`${ask}\n  Send or clear your message to answer · ctrl+s to stash\n     ctrl+g to edit in Vim\n${rule}\n❯ 남은 글\n${rule}\n  ⏸ manual`).blocked], [null, true]);
});

test('쓰다 만 글은 치워 두었다가 되돌려 놓고, 보낸 말에 섞이지 않는다', async () => {
  const t = await r.claude();
  await typed(t, '쓰던 글', '쓰던 글');
  assert.equal((await answer(t, '첫 답')).how, 'sent');
  assert.deepEqual(said(t), ['첫 답']);
  await wait(async () => (await draft(t)).draft === '쓰던 글', '쓰던 글이 돌아옴');
});

test('은석님이 이미 치워 두신 글이 있어도 섞이거나 사라지지 않는다', async () => {
  const t = await r.claude();
  await typed(t, '아끼는 초안', '아끼는 초안');
  await typed(t, '\x13', '');
  assert.equal((await answer(t, '답만 나간다')).how, 'sent');
  assert.deepEqual(said(t), ['답만 나간다'], '치워 둔 글이 답 앞에 붙지 않는다');
  await wait(async () => (await draft(t)).draft === '아끼는 초안', '초안이 돌아옴');
  // 치우는 자리가 찼는데 새 글까지 쓰시는 중이면 건드리지 않는다
  await typed(t, '\x13', '');
  await typed(t, '새 글', '새 글');
  const no = await answer(t, '이건 못 나간다');
  assert.equal(no.how, 'refused');
  assert.match(no.why, /둘 중 하나를/);
  assert.deepEqual([said(t).length, (await draft(t)).draft, (await draft(t)).stashed], [1, '새 글', true]);
});

test('입력 칸이 안 보이는 화면에는 아무것도 치지 않는다', async () => {
  const t = await r.claude();
  await terms.type(t, '\x0f');
  await wait(async () => (await terms.text(t)).includes('detailed transcript'), '기록 보기');
  const no = await answer(t, 'v 로 시작하는 답');
  assert.deepEqual([no.how, said(t)], ['refused', []]);
  assert.match(no.why, /입력 칸이 보이지 않아/);
});

test('글머리와 글꼬리가 특별해도 글자 그대로 간다', async () => {
  const t = await r.claude();
  // 메신저에서 옮긴 글에는 글 방향을 바꾸는 안 보이는 글자가 섞인다. 남겨 두면 Claude 가 빼고 적어, 받은 것을 못 알아본다
  for (const s of ['!2158 병합은 끝났습니다', '경로는 C:\\temp\\', '\u202a한 줄\u202c\u200e\u00ad만']) { assert.equal((await answer(t, s)).how, 'sent', s); await wait(() => row(t)?.state === 'idle', '답함'); }
  assert.deepEqual(said(t).map((s) => s.trim()), ['!2158 병합은 끝났습니다', '경로는 C:\\temp\\', '한 줄만']);
  const old = row(t)!.sid;
  assert.equal((await answer(t, '/clear')).how, 'sent', '기록에 안 남아도 대화가 바뀐 것으로 안다');
  await wait(() => row(t)?.sid !== old, '새 대화');
  // 맥의 파일 이름은 한글이 풀려 있고, 옮겨 온 글에는 안 보이는 글자가 섞인다. 받은 것을 못 알아보면 「모름」이 된다
  for (const s of ['보고서.pdf 를 봐 주세요'.normalize('NFD'), '앞\u200b뒤를 이어 주세요']) { await wait(() => row(t)?.state === 'idle', '쉼'); assert.equal((await answer(t, s)).how, 'sent'); }
  assert.equal(clean('가\u0007나\x1b[201~\r\n다\t라 '), '가나[201~\n다\t라', '붙여넣기를 끊는 글자는 버린다');
});

test('그림을 붙인 답은 그림이 다 들어간 뒤에 보내고, 받은 것도 알아본다', async () => {
  const t = await r.claude(), pic = join(r.home, 'shot.png'), hold = '아래는 아직 답하지 않았습니다. 진행하지 말고 기다려 주세요.\n2. 「켤까요?」';
  writeFileSync(pic, 'x');
  for (const [text, got] of [
    [`1. 「배포할까요?」 → 진행\n${pic}\n\n${hold}`, `${LEAD}[Image #1] 1. 「배포할까요?」 → 진행\n\n${hold}`], [`이 화면처럼 해 주세요\n${pic}`, `${LEAD}[Image #2] 이 화면처럼 해 주세요`], [pic, '[Image #3]'],
    [`이 파일은 없습니다\n${pic}.png`, `${LEAD}이 파일은 없습니다\n${pic}.png`], [`같은 줄이면 글로 간다 ${pic}`, `같은 줄이면 글로 간다 ${pic}`],
  ]) {
    await wait(() => row(t)?.state === 'idle', '쉼');
    const t0 = Date.now(), { how } = await answer(t, text);
    assert.deepEqual([how, said(t).at(-1)!.replace(/\n*<\/?pasted_content[^>]*>\n*/g, '')], ['sent', got]);
    assert.ok(Date.now() - t0 < 5000, '글이 다 들어간 것을 보면 바로 보낸다');
  }
});

/** 입력 칸 하나만 있는 가짜 문. 뜻밖의 순간을 만들 때 쓴다 */
function door(o: { typed?: (d: string) => void; status?: () => string; show?: () => string; sid?: () => string; keyed?: () => number; odd?: string } = {}) {
  let text = '';
  const log: string[] = [], rule = '─'.repeat(20);
  const d: Door = {
    live: async () => ({ pid: 1, sid: o.sid?.() ?? 's', cwd: '/', name: '', status: (o.status?.() ?? 'idle') as 'idle', waitingFor: '', odd: o.odd ?? '', since: 0, born: 0, term: 't' }),
    type: async (x) => { log.push(x); if (x !== '\r') text += x.replace(/\x1b\[20[01]~/g, ''); o.typed?.(x); },
    screen: async () => `${rule}\n❯ ${o.show ? o.show() : text}\n${rule}`,
    path: async () => null,
    keyed: () => o.keyed?.() ?? 0,
  };
  return { d, log };
}

test('글을 넣는 사이 창이 뜨면 Enter 를 치지 않는다', async () => {
  let up = false;
  const { d, log } = door({ typed: () => { up = true; }, status: () => (up ? 'waiting' : 'idle') });
  assert.equal((await send('t1', 's', '진행', d)).how, 'left');
  assert.ok(!log.includes('\r'));
});

test('쓰실 때 보시던 대화가 아니면 넣지 않고, 넣는 사이에 바뀌면 Enter 를 치지 않는다', async () => {
  const other = door({ sid: () => '새 대화' });
  assert.deepEqual([(await send('u1', 's', '네, 배포하세요', other.d)).how, other.log], ['refused', []]);
  let sid = 's';
  const mid = door({ sid: () => sid, typed: () => { sid = '새 대화'; } }), r = await send('u2', 's', '네, 배포하세요', mid.d);
  assert.deepEqual([r.how, mid.log.includes('\r')], ['left', false]);
  assert.match(r.why, /대화가 바뀌어/);
});

test('글을 넣는 사이 은석님이 자판을 치시면 Enter 를 치지 않는다', async () => {
  let at = 0;
  const { d, log } = door({ typed: () => { at = Date.now() + 1; }, keyed: () => at });
  assert.equal((await send('u3', 's', '진행', d)).how, 'left');
  assert.ok(!log.includes('\r'));
});

test('모르는 상태의 Claude 에는 넣지 않고, 친 뒤에 끊기면 갔는지 모른다고 한다', async () => {
  const odd = door({ odd: 'compacting' });
  assert.deepEqual([(await send('u4', 's', '진행', odd.d)).how, odd.log], ['refused', []]);
  const cut = door({ typed: (x) => { if (x === '\r') throw new Error('끊김'); } }), first = door({ typed: () => { throw new Error('끊김'); } });
  assert.equal((await send('u5', 's', '진행', cut.d)).how, 'unknown');
  assert.equal((await send('u6', 's', '진행', { ...first.d, screen: async () => { throw new Error('못 읽음'); } })).how, 'refused');
});

test('넣은 글이 보이지 않거나 Enter 가 먹지 않으면 남았다고 말한다', async () => {
  const lost = door({ show: () => '' });
  assert.deepEqual([(await send('t2', 's', '진행', lost.d)).how, lost.log.includes('\r')], ['left', false]);
  const stuck = await send('t3', 's', '그대로 진행해 주세요', door().d);
  assert.equal(stuck.how, 'left');
  assert.match(stuck.why, /Enter/);
  // 그림이 붙은 채 남아 있어도 안다
  for (const [text, show] of [['이 화면처럼 해 주세요\n/a/b.png', `${LEAD}[Image #1] 이 화면처럼 해 주세요`], ['/a/b.png', '[Image #1]']]) {
    let box = '';
    assert.equal((await send(`t4${show.length}`, 's', text, door({ show: () => box, typed: () => { box = show; } }).d)).how, 'left', show);
  }
});

test('긴 /goal 은 명령 낱말을 쳐서 넣고, 여느 긴 글에는 앞말을 붙인다', () => {
  const long = '가'.repeat(800);
  assert.deepEqual([lead('짧은 말'), lead('두 줄도\n칸이 낮으면 꼬리표가 붙는다'), lead(long), lead(`/goal ${long}`), lead('/goal 짧은 일'), lead(`/Users/me/파일 ${long}`)], ['', LEAD, LEAD, '/goal ', '', LEAD]);
});

test('한 터미널에 둘을 함께 보내도 글이 섞이지 않는다', async () => {
  const t = await r.claude(), all = ['첫째 답', '둘째 답', '셋째 답'];
  assert.deepEqual((await Promise.all(all.map((s) => answer(t, s)))).map((x) => x.how), ['sent', 'sent', 'sent']);
  assert.deepEqual(said(t), all);
});

test('치신 글을 보내셨는지: Enter·⌃C·⌃U 뒤에는 남은 글이 없고, 화살표나 붙여 넣은 글 속의 줄바꿈은 세지 않는다', () => {
  const after = (...keys: string[]) => keys.reduce((was, d) => halfway(d, was), false);
  for (const keys of [['ls'], ['ls', '\x1b[D'], ['ls\r', 'c'], ['\x1b[200~한 줄\r두 줄\x1b[201~'], ['가', '\x1b\r'], ['ls\r', '\x1bb', 'x', '\x1b[97;1:3u']]) assert.equal(after(...keys), true, JSON.stringify(keys));
  for (const keys of [['ls\r'], ['ls', '\r'], ['ls', '\x03'], ['ls', '\x15'], ['\x1b[A'], ['\x1b'], ['\x1b[200~가\r나\x1b[201~', '\r']]) assert.equal(after(...keys), false, JSON.stringify(keys));
});

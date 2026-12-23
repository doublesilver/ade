import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { prompt } from '../src/prompt.ts';
import { clean, send, type Door } from '../src/send.ts';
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
  for (const s of ['!2158 병합은 끝났습니다', '경로는 C:\\temp\\', '한 줄\n두 줄']) { assert.equal((await answer(t, s)).how, 'sent', s); await wait(() => row(t)?.state === 'idle', '답함'); }
  assert.deepEqual(said(t).map((s) => s.trim()), ['!2158 병합은 끝났습니다', '경로는 C:\\temp\\', '한 줄\n두 줄']);
  const old = row(t)!.sid;
  assert.equal((await answer(t, '/clear')).how, 'sent', '기록에 안 남아도 대화가 바뀐 것으로 안다');
  await wait(() => row(t)?.sid !== old, '새 대화');
  assert.equal(clean('가\u0007나\x1b[201~\r\n다\t라 '), '가나[201~\n다\t라', '붙여넣기를 끊는 글자는 버린다');
});

/** 입력 칸 하나만 있는 가짜 문. 뜻밖의 순간을 만들 때 쓴다 */
function door(o: { typed?: (d: string) => void; status?: () => string; show?: () => string } = {}) {
  let text = '';
  const log: string[] = [], rule = '─'.repeat(20);
  const d: Door = {
    live: async () => ({ pid: 1, sid: 's', cwd: '/', name: '', status: (o.status?.() ?? 'idle') as 'idle', waitingFor: '', since: 0, term: 't' }),
    type: async (x) => { log.push(x); if (x !== '\r') text += x.replace(/\x1b\[20[01]~/g, ''); o.typed?.(x); },
    screen: async () => `${rule}\n❯ ${o.show ? o.show() : text}\n${rule}`,
    path: async () => null,
  };
  return { d, log };
}

test('글을 넣는 사이 창이 뜨면 Enter 를 치지 않는다', async () => {
  let up = false;
  const { d, log } = door({ typed: () => { up = true; }, status: () => (up ? 'waiting' : 'idle') });
  assert.equal((await send('t1', '진행', d)).how, 'left');
  assert.ok(!log.includes('\r'));
});

test('넣은 글이 보이지 않거나 Enter 가 먹지 않으면 남았다고 말한다', async () => {
  const lost = door({ show: () => '' });
  assert.deepEqual([(await send('t2', '진행', lost.d)).how, lost.log.includes('\r')], ['left', false]);
  const stuck = await send('t3', '그대로 진행해 주세요', door().d);
  assert.equal(stuck.how, 'left');
  assert.match(stuck.why, /Enter/);
});

test('한 터미널에 둘을 함께 보내도 글이 섞이지 않는다', async () => {
  const t = await r.claude(), all = ['첫째 답', '둘째 답', '셋째 답'];
  assert.deepEqual((await Promise.all(all.map((s) => answer(t, s)))).map((x) => x.how), ['sent', 'sent', 'sent']);
  assert.deepEqual(said(t), all);
});

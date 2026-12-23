// 도착 알림: 무엇을 언제 터미널에 넣는지를 가짜 터미널로 본다.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Desk, DeskTerm } from '../src/desk.ts';
import { Mail } from '../src/mail.ts';

const A = 'term_aaaaaaaa-0000-0000-0000-000000000001';
const line = (n: number) => `\nYou have ${n} orchestration message${n === 1 ? '' : 's'}. Run \`orca orchestration check --terminal ${A}\`.\n`;

function fake() {
  const t: DeskTerm = { id: A, title: 'a', folder: '/tmp', branch: 'main', tab: 'tab', sid: 's', pid: 1, busy: false, out: 0, keyed: 0 };
  const typed: { d: string; at: number }[] = [];
  const state = { why: '', screen: '', box: '', stash: '', ghost: '', hint: '', onType: (_d: string) => {} }, rule = '─'.repeat(20);
  const desk: Desk = {
    list: async () => [t],
    hold: async () => state.why,
    // Claude 화면처럼: 입력칸 아래에 줄과 꼬리말이 있고, 좁아서 알림 글이 접힌다
    text: async (_id, _n, solid) => state.screen || `⏺ 앞 답\n${state.hint || (state.stash && 'draft stashed')}\n${rule}\n❯ ${(state.box || (solid ? '' : state.ghost)).split('\n').flatMap((l) => l.match(/.{1,50}/g) ?? ['']).join('\n  ')}\n${rule}\n  ? for shortcuts`,
    // Ctrl+U 는 마지막 줄을 지우고, 빈 줄이면 줄바꿈을 지운다
    type: async (_id, d) => {
      typed.push({ d, at: Date.now() });
      if (d === '\r') [state.box, state.stash] = [state.stash, ''];
      else if (d === '\x13') [state.box, state.stash] = state.box ? ['', state.box] : [state.stash, ''];
      else state.box = d === '\x15' ? state.box.replace(/([^\n]+|\n)$/, '') : state.box + d;
      state.onType(d);
    },
  };
  return { t, typed, state, desk, sent: () => typed.map((x) => x.d) };
}
function open(t: TestContext, born = Date.now()) {
  const dir = mkdtempSync(join(tmpdir(), 'gj-mail-'));
  process.env.GYEOLJAE_STATE = dir;
  const f = fake();
  const mails: Mail[] = [];
  const start = () => { const m = new Mail(f.desk, born); mails.push(m); return m; };
  t.after(() => { for (const m of mails) m.close(); rmSync(dir, { recursive: true, force: true }); });
  return { ...f, dir, start, mail: start() };
}
const draft = { from: 'term_b', to: A, subject: '제목', body: '본문', type: 'status', priority: 'normal' };
async function until(ok: () => boolean, ms = 9000) {
  const end = Date.now() + ms;
  while (!ok()) { assert.ok(Date.now() < end, '기다리던 일이 일어나지 않았습니다'); await sleep(20); }
}

test('쉬든 일하든 알림 글을 넣고, 500ms 뒤에 Enter 를 따로 친다', async (t) => {
  for (const busy of [false, true]) {
    await t.test(busy ? '일하는 중' : '쉬는 중', async (t) => {
      const f = open(t);
      f.t.busy = busy;
      f.mail.add(draft);
      await until(() => f.typed.length === 2);
      assert.deepEqual(f.sent(), [line(1), '\r']);
      assert.ok(f.typed[1].at - f.typed[0].at >= 490);
      await sleep(2300);
      assert.equal(f.typed.length, 2, '같은 편지는 다시 알리지 않는다');
    });
  }
});

test('붙들 까닭이 있으면 아무것도 넣지 않고, 풀리면 쌓인 편지를 한 번에 알린다', async (t) => {
  const f = open(t);
  f.state.why = '확인창이 떠 있음';
  for (let i = 0; i < 3; i++) f.mail.add(draft);
  await sleep(2500);
  assert.equal(f.typed.length, 0);
  f.state.why = '';
  await until(() => f.typed.length === 2);
  assert.deepEqual(f.sent(), [line(3), '\r']);
});

test('글을 넣은 뒤 확인창이 뜨면 Enter 를 미루고, 사라지면 글은 다시 넣지 않고 Enter 만 친다', async (t) => {
  const f = open(t);
  f.state.onType = (d) => { if (d !== '\r') f.state.why = '확인창이 떠 있음'; };
  f.mail.add(draft);
  await until(() => f.typed.length === 1);
  await sleep(2800);
  assert.deepEqual(f.sent(), [line(1)]);
  f.state.why = '';
  await until(() => f.typed.length === 2);
  assert.deepEqual(f.sent(), [line(1), '\r']);
});

test('글을 넣은 사이 자판을 치셨으면 바로 Enter 를 치지 않고, 손을 멈추신 뒤 글이 그대로일 때만 친다', async (t) => {
  const f = open(t);
  f.state.onType = (d) => { if (d !== '\r') f.t.keyed = Date.now() + 1; };
  f.mail.add(draft);
  await until(() => f.typed.length === 1);
  await sleep(3000);
  assert.equal(f.typed.length, 1);
  await until(() => f.typed.length === 2);
  assert.ok(f.typed[1].at - f.t.keyed >= 5000);
});

for (const [name, screen] of [
  ['직접 보내셨으면', `> You have 1 orchestration message. Run \`orca orchestration check --terminal ${A}\`.\n✳ 생각 중\n────\n❯ \n────`],
  ['뒤에 쓰다 만 글이 붙었으면', `────\n❯ \n  You have 1 orchestration message. Run \`orca orchestration check --terminal ${A}\`. 잠깐 이건\n────`],
]) {
  test(`미룬 사이에 ${name} Enter 를 치지 않고 다시 알리지도 않는다`, async (t) => {
    const f = open(t);
    f.state.onType = (d) => { if (d !== '\r') f.state.why = '확인창이 떠 있음'; };
    f.mail.add(draft);
    await until(() => f.typed.length === 1);
    await sleep(700);
    f.state.screen = screen;
    f.state.why = '';
    await sleep(4500);
    assert.deepEqual(f.sent(), [line(1)]);
  });
}

test('미룬 사이에 우리 글을 지우셨고 편지가 아직 안 읽혔으면 다시 알린다', async (t) => {
  const f = open(t);
  f.state.onType = (d) => { if (d !== '\r') f.state.why = '확인창이 떠 있음'; };
  f.mail.add(draft);
  await until(() => f.typed.length === 1);
  await sleep(700);
  f.state.box = '';
  f.state.onType = () => {};
  f.state.why = '';
  await until(() => f.typed.length === 3);
  assert.deepEqual(f.sent(), [line(1), line(1), '\r']);
});

test('입력칸에 쓰다 만 글이 있으면 자판을 멈추신 지 오래여도 넣지 않고, 비워지면 알린다', async (t) => {
  const f = open(t);
  f.state.box = '응 그건 진행하지 말고';
  f.mail.add(draft);
  await sleep(2600);
  assert.deepEqual(f.sent(), []);
  f.state.box = '';
  await until(() => f.typed.length === 2);
  assert.deepEqual(f.sent(), [line(1), '\r']);
});

test('알림이 다른 글과 섞였으면 첫 Enter 도 치지 않는다', async (t) => {
  const f = open(t);
  f.state.onType = (d) => { if (d !== '\r') f.state.box = `배포해도 될까${d}`; };
  f.mail.add(draft);
  await until(() => f.typed.length === 1);
  await sleep(2800);
  assert.deepEqual(f.sent(), [line(1)]);
});

test('흐린 안내 글과 추천 글은 쓰다 만 글로 세지 않는다', async (t) => {
  const f = open(t);
  f.state.ghost = '이어서 시험도 돌려 주세요';
  f.mail.add(draft);
  await until(() => f.typed.length === 2);
  assert.deepEqual(f.sent(), [line(1), '\r']);
});

test('쓰다 만 글을 3분 넘게 두셨으면 비켜 두고 알린 뒤 되돌린다. 이미 치워 두신 것이 있으면 기다린다', async (t) => {
  const f = open(t, Date.now() - 4 * 60_000);
  f.state.box = '배포해도 될까';
  f.t.keyed = Date.now() - 2 * 60_000;
  f.mail.add(draft);
  await sleep(2500);
  assert.deepEqual(f.sent(), [], '아직 쓰고 계실 수 있다');
  f.t.keyed = Date.now() - 4 * 60_000;
  await until(() => f.typed.length === 3);
  assert.deepEqual([f.sent(), f.state.box, f.state.stash], [['\x13', line(1), '\r'], '배포해도 될까', '']);

  f.state.stash = '먼저 치워 둔 글';
  f.mail.add(draft);
  await sleep(2500);
  assert.deepEqual([f.typed.length, f.state.box, f.state.stash], [3, '배포해도 될까', '먼저 치워 둔 글']);
});

test('입력칸이 보이지 않으면(고르는 창 등) 넣지 않는다', async (t) => {
  const f = open(t);
  f.state.screen = ' Do you want to proceed?\n ❯ 1. Yes\n   2. No';
  f.mail.add(draft);
  await sleep(2600);
  assert.deepEqual(f.sent(), []);
});

test('알림이 남은 채 창이 떠 답을 못 하시면 우리 글을 지우고, 창이 닫힌 뒤 다시 알린다', async (t) => {
  const f = open(t);
  // 실측(2.1.357): 입력칸이 비면 입력칸은 사라지고 창만 남는다
  const gone = ' Do you want to proceed?\n ❯ 1. Yes\n   2. No';
  f.state.onType = (d) => {
    if (d === '\x15') { if (!f.state.box) f.state.screen = gone; }
    else if (d !== '\r') { f.state.why = '확인창이 떠 있음'; f.state.hint = '  Send or clear your message to answer · ctrl+s to stash'; }
  };
  f.mail.add(draft);
  await until(() => f.state.screen === gone);
  assert.deepEqual([...new Set(f.sent().slice(1))], ['\x15']);
  const n = f.typed.length;
  await sleep(2500);
  assert.equal(f.typed.length, n, '창이 떠 있는 동안은 다시 넣지 않는다');
  f.state.onType = () => {};
  f.state.screen = f.state.hint = f.state.why = '';
  await until(() => f.typed.length === n + 2);
  assert.deepEqual(f.sent().slice(n), [line(1), '\r']);
});

test('서버가 다시 켜져도 미뤄 둔 Enter 를 이어서 친다', async (t) => {
  const f = open(t);
  f.state.onType = (d) => { if (d !== '\r') f.state.why = '확인창이 떠 있음'; };
  f.mail.add(draft);
  await until(() => f.typed.length === 1);
  await sleep(700);
  f.mail.close();
  f.state.why = '';
  f.start();
  await until(() => f.typed.length === 2);
  assert.deepEqual(f.sent(), [line(1), '\r']);
});

test('알림을 받은 Claude 가 꺼지거나 대화를 비우면 새로 앉은 Claude 에게 다시 알린다. 읽은 편지는 알리지 않는다', async (t) => {
  const f = open(t);
  f.mail.add(draft);
  await until(() => f.typed.length === 2 && !f.mail.unsent(A));
  // 계정이 바뀌어 이어 뜨는 동안에는 잠깐 아무도 없다
  Object.assign(f.t, { sid: null, pid: null });
  await f.mail.live();
  Object.assign(f.t, { sid: 's', pid: 2 });
  await f.mail.live();
  await until(() => f.typed.length === 4 && !f.mail.unsent(A));
  assert.deepEqual(f.sent().slice(2), [line(1), '\r']);
  // /clear 는 번호만 바뀐다. 서버를 다시 켠 사이에 바뀌어도 알아본다
  f.mail.close();
  f.t.sid = 's2';
  const again = f.start();
  await until(() => f.typed.length === 6 && !again.unsent(A));
  again.take(A);
  f.t.sid = 's3';
  await again.live();
  await sleep(2300);
  assert.equal(f.typed.length, 6);
});

test('친 Enter 가 먹지 않으면 글을 다시 넣지 않고 Enter 만 다시 친다', async (t) => {
  const f = open(t);
  let swallow = 1;
  f.state.onType = (d) => { if (d === '\r' && swallow-- > 0) f.state.box = line(1); };
  f.mail.add(draft);
  await until(() => f.typed.length === 3 && !f.mail.unsent(A));
  assert.deepEqual(f.sent(), [line(1), '\r', '\r']);
});

test('고른 종류만 기다리면 그 종류가 올 때 끝나고, 나머지는 여느 때처럼 알린다', async (t) => {
  const f = open(t), gone = new AbortController();
  t.after(() => gone.abort());
  const got = f.mail.wait(A, true, ['worker_done'], 60_000, gone.signal);
  f.mail.add({ ...draft, subject: '소식' });
  await until(() => f.typed.length === 2);
  f.mail.add({ ...draft, subject: '끝남', type: 'worker_done' });
  assert.deepEqual((await got).map((r) => r.subject), ['끝남']);
  assert.deepEqual(f.mail.unread(A).map((r) => r.subject), ['소식']);
  await sleep(2300);
  assert.equal(f.typed.length, 2, '거두어 간 편지는 알리지 않는다');
});

test('거두어 가는 기다림이 있으면 알림 대신 그쪽에 주고, 지켜보기만 하는 기다림은 알림을 막지 않는다', async (t) => {
  const f = open(t);
  const stop = new AbortController().signal;
  const got = f.mail.wait(A, true, [], 5000, stop);
  f.mail.add(draft);
  assert.equal((await got).length, 1);
  await sleep(2500);
  assert.equal(f.typed.length, 0);
  assert.equal(f.mail.unread(A).length, 0);

  const seen = f.mail.wait(A, false, [], 5000, stop);
  f.mail.add(draft);
  assert.equal((await seen).length, 1);
  assert.equal(f.mail.unread(A).length, 1);
  await until(() => f.typed.length === 2);
});

test('읽은 지 30일 지난 편지만 지우고, 편지함은 본인만 읽는다', (t) => {
  const f = open(t);
  f.state.why = '붙듦';
  const old = f.mail.add(draft).id, recent = f.mail.add(draft).id, unread = f.mail.add(draft).id;
  const db = new DatabaseSync(join(f.dir, 'mail.db'));
  const set = db.prepare('update mail set read_at=?, created_at=0 where id=?');
  set.run(Date.now() - 31 * 86400_000, old);
  set.run(Date.now() - 29 * 86400_000, recent);
  db.close();
  for (const name of ['mail.db', 'mail.db-wal']) assert.equal(statSync(join(f.dir, name)).mode & 0o777, 0o600, name);
  f.mail.close();
  const again = f.start();
  assert.equal(again.find(old), undefined);
  assert.ok(again.find(recent));
  assert.ok(again.find(unread));
});

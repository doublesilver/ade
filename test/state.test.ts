// 디스크에 남기는 기록이 깨지거나 적히지 않을 때. 답이 두 번 나가거나, 도는 세션이 모두 안 보이게 되면 안 된다.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { rig } from './rig.ts';

const r = await rig(), { hub, wait, row, card } = r, dir = join(r.home, 'state');
const { answered, keep, readState, sealOf, secret, trouble, writeState } = await import('../src/state.ts');
hub.start();
after(async () => { chmodSync(dir, 0o700); await r.close(); });
const said = (sid: string) => readFileSync(join(r.home, '.claude/projects/x', `${sid}.jsonl`), 'utf8').split('\n').filter((l) => l.includes('"type":"user"')).map((l) => JSON.parse(l).message.content as string);

test('빈 열쇠 파일은 쓰지 않고 새로 만든다', () => {
  writeFileSync(join(dir, 'token'), '');
  const k = secret();
  assert.match(k, /^[0-9a-f]{48}$/);
  assert.equal(secret(), k, '한 번 만든 것은 그대로 쓴다');
});

test('표의 열쇠는 화면 열쇠와 따로라, token 을 새로 내도 돌던 세션의 표가 맞는다', () => {
  const was = sealOf('term_x'), token = secret();
  rmSync(join(dir, 'token'));
  assert.notEqual(secret(), token);
  assert.equal(sealOf('term_x'), was);
  assert.equal(statSync(join(dir, 'seal')).mode & 0o777, 0o600);
  writeFileSync(join(dir, 'seal'), '');
  assert.notEqual(sealOf('term_x'), was, '빈 파일은 열쇠로 쓰지 않는다');
  assert.match(readFileSync(join(dir, 'seal'), 'utf8'), /^[0-9a-f]{48}$/);
});

test('여럿이 한꺼번에 처음 만들어도 모두 같은 열쇠를 쥔다', async () => {
  const src = new URL('../src/state.ts', import.meta.url).href;
  for (let i = 0; i < 5; i++) {
    const state = join(r.home, `seal-${i}`), go = Date.now() + 1500;
    const one = () => new Promise<string>((ok, no) => { execFile(process.execPath, ['--input-type=module', '-e', `const { sealOf } = await import(${JSON.stringify(src)}); while (Date.now() < ${go}); process.stdout.write(sealOf('term_x'));`], { env: { ...process.env, GYEOLJAE_STATE: state } }, (e, out) => (e ? no(e) : ok(out))); });
    const all = await Promise.all(Array.from({ length: 6 }, one));
    assert.equal(new Set(all).size, 1, all.join(' '));
    assert.deepEqual(readdirSync(state), ['seal']);
  }
});

test('깨진 기록은 옆에 남겨 두고 빈 것으로 시작하며, 그렇다고 알린다', () => {
  rmSync(join(dir, 'tabs.json.spare'), { force: true });
  writeFileSync(join(dir, 'tabs.json'), '{"tabs": [');
  assert.deepEqual(readState('tabs.json', { tabs: [] }), { tabs: [] });
  const aside = readdirSync(dir).find((f) => f.startsWith('tabs.json.broken-'))!;
  assert.equal(readFileSync(join(dir, aside), 'utf8'), '{"tabs": [');
  assert.match(trouble.get('읽기 tabs.json')!, new RegExp(aside));
  // 꼴이 다른 것도 읽지 못한 것이다
  writeFileSync(join(dir, 'autos.json'), '{}');
  assert.deepEqual(readState('autos.json', []), []);
});

test('맥이 갑자기 꺼져 배치가 빈 파일로 남아도, 앞서 적어 둔 사본으로 되돌리고 그렇다고 알린다', () => {
  const saved = { tabs: [{ id: 'a' }], terms: {}, closed: [] };
  writeState('tabs.json', saved);
  // 5분 안에 다시 적은 것은 사본에 없다
  writeState('tabs.json', { ...saved, closed: [1] });
  writeFileSync(join(dir, 'tabs.json'), Buffer.alloc(64));
  assert.deepEqual(readState('tabs.json', { tabs: [] }), saved);
  assert.match(trouble.get('읽기 tabs.json')!, /\d+\. \d+\. \d\d:\d\d에 적어 둔 사본으로 되돌렸습니다/);
  assert.equal(statSync(join(dir, 'tabs.json.spare')).mode & 0o777, 0o600);
  // 사본도 못 쓰게 됐으면 빈 것으로 시작한다
  writeFileSync(join(dir, 'tabs.json'), '');
  writeFileSync(join(dir, 'tabs.json.spare'), '');
  assert.deepEqual(readState('tabs.json', { tabs: [] }), { tabs: [] });
});

test('디스크에 적지 못하면 답을 보내지 않는다. 보낸 뒤에 적지 못하면 보내지 않은 것으로 보이지 않는다', async () => {
  const t = await r.claude(), sid = row(t)!.sid;
  await hub.answer({ term: t, sid, ids: [], text: '물어봐' });
  const c = await wait(() => (card(t)?.items.length === 2 && row(t)?.state === 'idle' ? card(t) : null), '물음'), ids = c.items.map((i) => i.id);
  chmodSync(dir, 0o500);
  const a = await hub.answer({ n: 'n1', term: t, sid, ids: [ids[0]], text: '배포하세요' });
  assert.equal(a.how, 'refused');
  assert.match(a.why, /디스크에 적지 못해/);
  assert.equal(said(sid).length, 1);
  keep('tabs.json', {});
  assert.match([...trouble.values()].join(), /적지 못했습니다/);
  chmodSync(dir, 0o700);
  keep('tabs.json', { tabs: [], terms: {}, closed: [] });
  assert.ok(![...trouble.keys()].some((k) => k.startsWith('적기')), '다시 적히면 알림이 사라진다');
  // 보내기 바로 앞까지는 적히고, 접수된 뒤에는 적히지 않는다
  const set = answered.set.bind(answered);
  let n = 0;
  answered.set = (k, v) => { if (n++) throw new Error('자리 없음'); set(k, v); };
  assert.equal((await hub.answer({ n: 'n2', term: t, sid, ids: [ids[0]], text: '배포하세요' })).how, 'sent');
  answered.set = set;
  assert.equal(answered.get(`${sid}|${ids[0]}`)!.how, 'unknown');
  assert.equal((await hub.answer({ n: 'n2b', term: t, sid, ids: [ids[0]], text: '배포하세요' })).how, 'refused');
  assert.equal(said(sid).filter((x) => x === '배포하세요').length, 1);
});

test('화면이 같은 번호로 다시 물으면, 서버를 다시 켠 뒤에도 두 번 보내지 않고 처음 결과를 준다', async () => {
  const t = await r.claude(), o = { n: 'n3', term: t, sid: row(t)!.sid, ids: [], text: '한 번만' };
  const [a, b] = await Promise.all([hub.answer(o), hub.answer(o)]);
  assert.deepEqual([a.how, b.how], ['sent', 'sent']);
  const { Hub } = await import('../src/hub.ts'), { Terms } = await import('../src/terms.ts'), h = new Hub(new Terms());
  await h.first();
  assert.equal((await h.answer(o)).how, 'sent');
  h.stop();
  assert.equal(said(o.sid).filter((x) => x === '한 번만').length, 1);
});

test('같은 물음에 두 화면에서 거의 동시에 다른 답을 하셔도 한 번만 나간다', async () => {
  await Promise.all([0, 1, 2].map(async (k) => {
    const t = await r.claude(), sid = row(t)!.sid;
    await hub.answer({ term: t, sid, ids: [], text: '물어봐' });
    const ids = (await wait(() => (card(t)?.items.length === 2 ? card(t) : null), '물음')).items.map((i) => i.id);
    if (k) void hub.refresh();
    const how = (await Promise.all(['배포하세요', '배포하지 마세요'].map((text) => hub.answer({ term: t, sid, ids, text })))).map((x) => x.how);
    assert.deepEqual([how.toSorted(), said(sid).length], [['refused', 'sent'], 2]);
  }));
});

test('줄 서 있는 사이에 대화가 바뀌면 새 대화에 넣지 않는다', async () => {
  const t = await r.claude(), sid = row(t)!.sid;
  const [, b] = await Promise.all([hub.answer({ term: t, sid, ids: [], text: '/clear' }), hub.answer({ term: t, sid, ids: [], text: '네, 그대로 배포하세요' })]);
  await wait(() => row(t)?.sid !== sid, '새 대화');
  assert.equal(b.how, 'refused');
  assert.ok(!(await r.terms.text(t)).includes('그대로 배포하세요'));
});

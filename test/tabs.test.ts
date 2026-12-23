import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { Tabs, termsIn, type Layout } from '../src/tabs.ts';

beforeEach(() => { process.env.GYEOLJAE_STATE = mkdtempSync(join(tmpdir(), 'gj-')); });
const shape = (l: Layout): unknown => ('term' in l ? l.term : [l.dir, ...l.kids.map(shape)]);
const shapes = (t: Tabs) => t.tabs.map((x) => shape(x.layout));

test('나눈 칸은 옆이나 아래에 놓이고, 닫으면 남은 칸이 자리를 채운다', () => {
  const t = new Tabs();
  t.add('가', { folder: '/a' });
  t.add('나', { folder: '/a' }, '가');
  t.add('다', { folder: '/a' }, '나', 'col');
  t.add('라', { folder: '/b' });
  assert.deepEqual(shapes(t), [['row', '가', ['col', '나', '다']], '라']);
  assert.deepEqual(termsIn(t.tabs[0].layout), ['가', '나', '다']);
  assert.equal(t.tabOf('다')?.id, t.tabs[0].id);
  t.close('나');
  assert.deepEqual(shapes(t), [['row', '가', '다'], '라']);
  t.close('가'); t.close('다');
  assert.deepEqual(shapes(t), ['라'], '마지막 칸을 닫으면 탭도 없어진다');
  assert.deepEqual(Object.keys(t.terms), ['라']);
});

test('경계는 나눈 자리에서만, 칸이 사라지지 않을 만큼만 옮긴다', () => {
  const t = new Tabs();
  t.add('가', { folder: '/' }); t.add('나', { folder: '/' }, '가'); t.add('다', { folder: '/' }, '나', 'col');
  const id = t.tabs[0].id, at = () => { const l = t.tabs[0].layout; return 'kids' in l && 'kids' in l.kids[1] ? [l.at, l.kids[1].at] : []; };
  t.resize(id, [], 0.3); t.resize(id, [1], 0.7);
  assert.deepEqual(at(), [0.3, 0.7]);
  for (const [path, v] of [[[], 0.01], [[], 0.99], [[], NaN], [[0], 0.5], [[1, 1, 1], 0.5]] as [number[], number][]) t.resize(id, path, v);
  t.resize('없는 탭', [], 0.5);
  assert.deepEqual(at(), [0.3, 0.7]);
});

test('순서를 바꿔도 빠진 탭은 잃지 않는다', () => {
  const t = new Tabs();
  for (const x of ['가', '나', '다', '라']) t.add(x, { folder: '/' });
  const id = (term: string) => t.tabOf(term)!.id;
  t.order([id('다'), id('가'), '없는 탭']);
  assert.deepEqual(shapes(t), ['다', '가', '나', '라']);
});

test('대화가 있던 칸만 되살릴 수 있고, 30일이 지나면 잊는다', () => {
  const t = new Tabs();
  t.add('셸', { folder: '/' }); t.add('가', { folder: '/a' }); t.add('나', { folder: '/b' });
  t.set('가', { sid: 's1', name: '정한 이름' }); t.set('나', { sid: 's2', title: '지은 이름' });
  for (const x of ['셸', '가', '나']) t.close(x);
  assert.deepEqual(t.closed.map((c) => [c.term, c.sid, c.name || c.title]), [['나', 's2', '지은 이름'], ['가', 's1', '정한 이름']]);
  assert.equal(t.take('가')?.folder, '/a');
  assert.equal(t.take()?.term, '나', '고르지 않으면 가장 나중에 닫은 것');
  assert.equal(t.take(), undefined);

  const path = join(process.env.GYEOLJAE_STATE!, 'tabs.json'), old = { folder: '/', name: '', title: '', sid: 'x', born: 0, seen: 0, term: '옛것', at: Date.now() - 31 * 86400_000 };
  writeFileSync(path, JSON.stringify({ tabs: [], terms: {}, closed: [old, { ...old, term: '새것', at: Date.now() - 29 * 86400_000 }] }));
  const u = new Tabs();
  u.add('다', { folder: '/' }); u.close('다');
  assert.deepEqual(u.closed.map((c) => c.term), ['새것']);
});

test('서버를 다시 켜도 배치가 그대로이고, 파일은 본인만 읽는다', () => {
  const t = new Tabs();
  t.add('가', { folder: '/a' }); t.add('나', { folder: '/a' }, '가', 'col'); t.set('가', { name: '이름', sid: 's' });
  const again = new Tabs();
  assert.deepEqual([again.tabs, again.terms], [t.tabs, t.terms]);
  const path = join(process.env.GYEOLJAE_STATE!, 'tabs.json');
  assert.equal(statSync(path).mode & 0o777, 0o600);
  // 바뀐 것이 없으면 디스크에 쓰지 않는다. 2초마다 도는 자리에서 부른다
  const was = statSync(path).mtimeMs, text = readFileSync(path, 'utf8');
  t.set('가', { name: '이름' }); t.set('없는 칸', { name: 'x' });
  assert.deepEqual([statSync(path).mtimeMs, readFileSync(path, 'utf8')], [was, text]);
});

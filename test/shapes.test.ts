// 지난 30일(2026-11-28~12-28) 동안 세션들이 실제로 쓴 명령의 모양(이름과 인자 이름, 횟수)을 모두 읽어 본다. 값은 지어낸 것이다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from '../src/cli/args.ts';
import { commands } from '../src/cli.ts';

const all = commands({ room: { autos: {} } } as never), shapes = JSON.parse(readFileSync(new URL('./data/orca-shapes.json', import.meta.url), 'utf8')) as [number, string][];
/** 정품에도 없는 인자(세션이 잘못 부른 것)와, 만들지 않기로 한 것 */
const NOT: Record<string, string> = {
  'terminal read --lines --terminal': '정품에도 --lines 는 없다',
  'terminal send --file --terminal': '정품에도 --file 은 없다',
  'terminal send --enter --handle --text': '정품에도 --handle 은 없다',
  'orchestration reply --id --text': '정품에도 --text 는 없다',
  'orchestration reply --body --id --terminal': '정품에도 --terminal 은 없다',
  'skills get --path': '정품에도 --path 는 없다',
  'worktree create --day --disabled --trigger': '정품에도 이런 인자는 없다',
  'skills path': '스킬을 까는 일은 하지 않는다',
};
const BARE = new Set(['json', 'help', 'wait', 'peek', 'all', 'full', 'enter', 'screen', 'disabled', 'enabled', 'tab', 'ready', 'references', 'include-visual-layouts', 'agent-wait']);

test('세션들이 쓰던 인자를 모두 받는다. 안 받는 것은 까닭이 적힌 것뿐이고, 다섯 번 넘게 쓰인 것에는 없다', () => {
  const odd: string[] = [];
  for (const [n, shape] of shapes) {
    const words = shape.split(' '), at = words.findIndex((w) => w.startsWith('--')), name = words.slice(0, at < 0 ? undefined : at).join(' ').trim(), flags = at < 0 ? [] : words.slice(at);
    if (NOT[shape]) { assert.ok(n < 5, `${n}번 쓰인 것을 안 받는다: ${shape}`); continue; }
    // 묶음만 부르거나 도움말을 부르면 목록이 나온다
    if (flags.includes('--help') || !name.includes(' ') && name !== 'status') continue;
    const argv = flags.flatMap((f) => (BARE.has(f.slice(2)) ? [f] : [f, f === '--environment' ? 'local' : '3']));
    try { if (!all[name]) throw new Error('없는 명령'); parse(all[name], argv); } catch (e) { odd.push(`${n}회 ${shape}: ${(e as Error).message}`); }
  }
  assert.deepEqual(odd, []);
  assert.ok(shapes.length > 100);
});
test('모르는 인자는 그냥 넘기지 않는다', () => {
  assert.throws(() => parse(all['terminal show'], ['--nope']), /모르는 인자/);
  assert.throws(() => parse(all['terminal show'], ['--environment', 'server']), /local 만/);
  assert.throws(() => parse(all['terminal list'], ['--retry-request', 'x']), /모르는 인자/);
});

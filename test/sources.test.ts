import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { live, sys } from '../src/live.ts';
import { folders, plainName, sessions, transcriptOf } from '../src/sources.ts';

type Proc = { pid: number; sid: string; up?: number; status?: string; entrypoint?: string; dead?: boolean; /** ps 가 말하는 태어난 때(UTC) */ born?: string };
let home = '', asked: string[] = [];
/** 지어낸 등록부와 프로세스 나무로 갈아 끼운다 */
function setup(procs: Proc[], tree: [number, number][] = []) {
  home = mkdtempSync(join(tmpdir(), 'gj-home-'));
  for (const d of ['.claude/sessions', '.claude/projects/a', '.claude/projects/b', 'projects/zeta', 'projects/alpha', 'projects/.숨김']) mkdirSync(join(home, d), { recursive: true });
  for (const p of procs) {
    writeFileSync(join(home, '.claude/sessions', `${p.pid}.json`), JSON.stringify({ pid: p.pid, sessionId: p.sid, cwd: `${home}/work`, name: `이름 ${p.sid} (Branch 2)`, status: p.status ?? 'idle', entrypoint: p.entrypoint ?? 'cli', procStart: `${home}${p.pid}` }));
    writeFileSync(join(home, '.claude/projects/a', `${p.sid}.jsonl`), '');
  }
  const dead = new Set(procs.filter((p) => p.dead).map((p) => p.pid));
  sys.home = home;
  sys.alive = (pid) => !dead.has(pid);
  asked = [];
  sys.run = async (cmd) => { asked.push(cmd); return [...procs.map((p) => [p.pid, p.up ?? 1, p.born ?? 'Tue Dec 22 06:19:23 2020']), ...tree].map((x) => x.join(' ')).join('\n'); };
}
beforeEach(() => setup([]));

test('등록부의 상태를 그대로 쓰고, 우리 터미널에서 연 것은 그 칸과 잇는다', async () => {
  setup([{ pid: 101, sid: 's1', up: 90 }, { pid: 102, sid: 's2', status: 'busy' }, { pid: 103, sid: 's3', status: 'shell' }, { pid: 104, sid: 's4', status: 'waiting' }, { pid: 105, sid: 'gone', dead: true }], [[90, 80], [80, 1]]);
  const list = await sessions(new Map([[80, 'term_1']]));
  assert.deepEqual(list.map((s) => [s.sid, s.state, s.terminal]), [['s1', 'idle', 'term_1'], ['s2', 'working', ''], ['s3', 'background', ''], ['s4', 'window', '']]);
  assert.deepEqual([list[0].name, list[0].folder, list[0].path], ['이름 s1', '~/work', join(home, '.claude/projects/a/s1.jsonl')]);
  await sessions();
  assert.equal(asked.length, 1, '한 번 이은 프로세스는 다시 묻지 않는다');
});

test('세션이 안에서 띄운 Claude 와 하위 실행은 세지 않는다', async () => {
  setup([{ pid: 201, sid: 'main', up: 50 }, { pid: 202, sid: 'inner', up: 60 }, { pid: 203, sid: 'sdk', entrypoint: 'sdk-cli' }], [[60, 201], [50, 1]]);
  assert.deepEqual((await sessions()).map((s) => s.sid), ['main']);
});

test('등록부의 모양이 바뀌면 조용히 적게 보이지 않고 오류로 멈춘다', async () => {
  setup([{ pid: 301, sid: '' }]);
  await assert.rejects(sessions(), /모양이 바뀌었습니다/);
  setup([{ pid: 303, sid: 'a' }]);
  writeFileSync(join(home, '.claude/sessions/304.json'), '{"pid": 30'); // 쓰는 중에 읽힌 파일
  assert.equal((await sessions()).length, 1);
  const file = join(home, '.claude/sessions/303.json');
  writeFileSync(file, '');
  assert.deepEqual((await sessions()).map((s) => s.sid), ['a'], '이미 보던 세션은 그 한순간에도 사라지지 않는다');
});

test('모르는 상태 하나 때문에 다른 세션까지 못 보게 되지 않는다', async () => {
  setup([{ pid: 311, sid: 'a', status: 'compacting' }, { pid: 312, sid: 'b' }]);
  assert.deepEqual((await live(new Map())).map((l) => [l.sid, l.status, l.odd]), [['a', 'busy', 'compacting'], ['b', 'idle', '']]);
});

test('옛 등록 파일의 번호를 다른 프로그램이 받았으면 세션으로 치지 않는다', async () => {
  const at = (pid: number, s: string) => utimesSync(join(home, `.claude/sessions/${pid}.json`), new Date(s), new Date(s));
  setup([{ pid: 321, sid: '재부팅 전', born: 'Tue Dec 22 06:19:23 2026' }, { pid: 322, sid: '도는 것', born: 'Tue Dec 22 06:19:23 2026' }]);
  at(321, '2026-12-22T06:00:00Z'); at(322, '2026-12-22T06:19:24Z');
  assert.deepEqual((await sessions()).map((s) => s.sid), ['도는 것']);
  // 보던 세션이 죽고 그 번호를 딴 프로그램이 받은 때
  sys.alive = (pid) => pid !== 322;
  assert.deepEqual(await sessions(), []);
  sys.alive = () => true;
  at(322, '2026-12-22T06:00:00Z');
  assert.deepEqual(await sessions(), []);
});

test('새 세션을 열 폴더는 최근에 쓰신 것부터이고, 친 글은 새지 않는다', async () => {
  const line = (project: string, timestamp: number) => appendFileSync(join(home, '.claude/history.jsonl'), `${JSON.stringify({ display: '비밀 이야기 "project":"/etc"', pastedContents: {}, timestamp, project })}\n`);
  line(join(home, 'projects/zeta'), 1);
  line(join(home, 'work 한글'), 3);
  mkdirSync(join(home, 'work 한글'));
  line('/private/tmp/scratch', 4);
  line(join(home, '없어진 폴더'), 5);
  assert.deepEqual(await folders(), ['~/work 한글', '~/projects/zeta', '~/projects/alpha']);
});

test('대화를 나눠 붙은 꼬리만 이름에서 뗀다', () => {
  assert.deepEqual(['크롤러 (Branch) (Fork 3)', '배포(2차)', '(Branch 2)'].map(plainName), ['크롤러', '배포(2차)', '']);
});

test('기록은 세션의 폴더에서 바로 찾고, 거기 없을 때만 다 뒤진다', async () => {
  const root = join(home, '.claude/projects'), put = (d: string, sid: string) => { mkdirSync(join(root, d), { recursive: true }); writeFileSync(join(root, d, `${sid}.jsonl`), ''); return join(root, d, `${sid}.jsonl`); };
  const near = put('-w-my-app--claude-worktrees-a', 'n1');
  put('b', 'n1');
  assert.equal(await transcriptOf('n1', '/w/my_app/.claude/worktrees/a'), near);
  const far = put('b', 'n2');
  assert.equal(await transcriptOf('n2', '/w/my_app'), far);
  assert.equal(await transcriptOf('n3', '/w/my_app'), null);
});

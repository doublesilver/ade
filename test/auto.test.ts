// 자동 처리: 살피는 명령은 가짜, 오르카의 대답도 가짜다. 세션은 가짜 Claude 로 진짜 띄운다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Push } from '../src/hub.ts';
import { humanText } from '../src/transcript.ts';
import { rig } from './rig.ts';

const r = await rig(), { hub, wait, row } = r, { autos } = hub;
const { sys } = await import('../src/live.ts');
after(() => r.close());
const told: Push[] = [];
hub.on = (p) => { if (p.ev === 'notify') told.push(p); };

/** 오르카가 가진 자동화. stuck 이면 끄라고 해도 안 꺼진다 */
const theirs = { enabled: true, stuck: false, down: false }, asked: string[] = [], run = sys.run;
const ID = 'b2710099-458e';
sys.run = async (cmd, args) => {
  if (!cmd.endsWith('/orca')) return run(cmd, args);
  asked.push(args[1]);
  if (theirs.down) return JSON.stringify({ ok: false });
  if (args[1] === 'edit') { if (!theirs.stuck) theirs.enabled = false; return '{"ok":true}'; }
  return JSON.stringify({ ok: true, result: { automations: [
    { id: ID, name: 'Buzz 티켓 처리 (5분)', enabled: theirs.enabled, prompt: '[티켓 처리 — Orca 자동화]\n1) "따옴표"와 $HOME 이 든 지침을 아주 천천히 하고 물어봐', rrule: '*/5 * * * *', extraAgentArgs: '--model opus --effort high', workspaceId: `x::${join(r.home, 'projects/가나')}`, agentId: 'claude', precheck: { command: `cat ${r.home}/why >&2; exit $(cat ${r.home}/code)`, timeoutSeconds: 45 } },
    { id: 'odd', name: '모르는 에이전트', enabled: true, prompt: '봐 주세요', rrule: '*/5 * * * *', agentId: 'grok', workspaceId: 'x::/tmp', precheck: { command: 'exit 0' } },
    { id: 'daily', name: '매일 하는 것', enabled: true, prompt: '아침 보고', rrule: '0 9 * * *', workspaceId: 'x::/tmp', precheck: null },
  ] } });
};
autos.orca = () => true;
const says = (code: number, why = '') => { r.write('code', String(code)); r.write('why', why); };
const it = () => autos.all[0], saved = () => JSON.parse(readFileSync(join(r.home, 'state/autos.json'), 'utf8'))[0], MIN = 60_000;

test('오르카 것은 꺼진 채로 옮겨 오고, 오르카 쪽이 꺼진 것을 봐야만 켜진다', async () => {
  says(1);
  await autos.bring();
  await autos.bring();
  assert.deepEqual(autos.all.map((a) => [a.id, a.name, a.on, a.every, a.args, a.wait, a.agent]), [[ID, 'Buzz 티켓 처리', false, 5, '--model opus --effort high', 45, 'claude']], '두 번 불러도 하나이고, 살피는 명령이 없거나 띄울 줄 모르는 것은 옮기지 않는다');
  await autos.tick();
  assert.equal(it().at, 0, '꺼져 있으면 살피지 않는다');
  theirs.down = true;
  await assert.rejects(autos.turn(ID, true), /물어보지 못했습니다/);
  theirs.down = false; theirs.stuck = true;
  await assert.rejects(autos.turn(ID, true), /꺼지지 않아/);
  assert.equal(it().on, false);
  theirs.stuck = false;
  await autos.turn(ID, true);
  assert.deepEqual([it().on, theirs.enabled], [true, false]);
  await wait(() => saved().at, '켜자마자 한 번 살핌');
});

test('할 일이 있으면 보이는 세션 하나를 띄워 지침을 건네고, 끝날 때까지 또 띄우지 않는다', async () => {
  hub.start();
  const t0 = it().at;
  says(0);
  await autos.tick(t0 + 4 * MIN);
  assert.equal(it().ran.length, 0, '아직 5분이 안 됐다');
  await autos.tick(t0 + 5 * MIN);
  const term = it().ran[0].term;
  await wait(() => row(term)?.state === 'working', '일하는 중');
  assert.deepEqual([row(term)!.name, row(term)!.folder, hub.view.autos[0].term], ['Buzz 티켓 처리', '~/projects/가나', term]);
  assert.match(hub.view.autos[0].prompt, /^\[티켓 처리/, '무엇을 켜는지 앱에서 보실 수 있다');
  const got = JSON.parse(readFileSync(join(r.home, '.claude/projects/x', `${row(term)!.sid}.jsonl`), 'utf8').split('\n')[0]).message.content;
  assert.equal(got, '[자동 처리 「Buzz 티켓 처리」 이 띄움. 은석님이 방금 하신 말씀이나 승인이 아님] 아래 지침대로 하십시오.\n[티켓 처리 — ADE 자동 처리]\n1) "따옴표"와 $HOME 이 든 지침을 아주 천천히 하고 물어봐', '셸이 지침을 건드리지 않는다');
  assert.equal(humanText(JSON.parse(readFileSync(join(r.home, '.claude/projects/x', `${row(term)!.sid}.jsonl`), 'utf8').split('\n')[0])), null, '은석님 말씀으로 읽지 않는다');
  await autos.tick(t0 + 10 * MIN);
  assert.equal(it().ran.length, 1, '앞 세션이 도는 동안은 기다린다');
  await wait(() => row(term)?.asks === 2, '물음이 결재함에 오름', 20_000);
  assert.equal(row(term)!.name, '크롤러 손보기', '보고가 오면 무엇을 하는지로 이름이 바뀐다');
});

test('잇달아 못 살피면 한 번만 알리고, 할 일이 끝없이 남으면 스스로 멈춘다', async () => {
  let t = it().at;
  says(2, '첫 줄\nbuzz: 릴레이 연결 실패\n');
  for (let i = 0; i < 4; i++) await autos.tick(t += 5 * MIN);
  assert.deepEqual([it().bad, it().why, told.filter((p) => p.ev === 'notify' && p.title.includes('살피지 못하고')).length], [4, 'buzz: 릴레이 연결 실패', 1]);
  says(1);
  await autos.tick(t += 5 * MIN);
  assert.deepEqual([it().bad, it().why], [0, '']);
  // 띄워도 띄워도 할 일이 줄지 않는다. 앞의 「없음」 뒤에 띄운 것만 센다
  says(0);
  (autos as unknown as { all: { ran: object[] }[] }).all[0].ran = Array.from({ length: 6 }, (_, i) => ({ term: `term_${i}`, at: t + MIN - i * 1000 }));
  await autos.tick(t += 5 * MIN);
  assert.equal(it().on, false);
  assert.match(it().why, /두 시간에 6번/);
  assert.ok(told.some((p) => p.ev === 'notify' && p.title.includes('멈췄습니다')));
  assert.equal(saved().on, false, '다시 켜도 멈춘 채다');
});

test('폴더가 없어 띄우지 못하면 알리고, 오르카 쪽이 다시 켜져 있으면 띄우지 않고 멈춘다', async () => {
  const f = join(r.home, 'projects/가나'), n = it().ran.length, count = () => told.filter((p) => p.ev === 'notify' && p.title.includes('띄우지 못하고')).length;
  renameSync(f, `${f}-옮김`);
  await autos.turn(ID, true);
  await wait(() => it().bad === 1, '켜자마자 살핌');
  let t = it().at;
  for (let i = 0; i < 4; i++) await autos.tick(t += 5 * MIN);
  renameSync(`${f}-옮김`, f);
  assert.deepEqual([it().ran.length - n, count(), it().on], [0, 1, true]);
  assert.match(it().why, /없는 폴더/);
  theirs.enabled = true;
  await autos.tick(t += 5 * MIN);
  assert.deepEqual([it().ran.length - n, it().on], [0, false]);
  assert.match(it().why, /오르카에서도/);
  theirs.enabled = false;
});

test('이 앱이 모르는 상태의 Claude 가 있어도 목록은 살아 있고, 앞 세션이 도는 동안 또 띄우지 않는다', async () => {
  const p = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }), reg = `.claude/sessions/${p.pid}.json`;
  await autos.turn(ID, true);
  await wait(() => it().ran[0]?.term && row(it().ran[0].term)?.state === 'working', '일하는 중', 15_000);
  r.write(reg, { pid: p.pid, sessionId: 's-new', cwd: r.home, status: 'compacting', entrypoint: 'cli', procStart: 'x' });
  await hub.latest();
  assert.match(hub.view.error, /모르는 상태.*compacting/);
  const n = it().ran.length;
  await autos.tick(it().at + 5 * MIN);
  await autos.tick(it().at + 5 * MIN);
  p.kill();
  rmSync(join(r.home, reg));
  assert.equal(it().ran.length, n);
  assert.ok(readdirSync(join(r.home, '.claude/sessions')).length);
});

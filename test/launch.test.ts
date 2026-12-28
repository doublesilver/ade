import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { scratch } from './scratch.ts';

process.env.GYEOLJAE_STATE = scratch();
// 부모 세션에서 물려받으면 안 되는 것들. 이름만 진짜이고 값은 지어낸 것이다
for (const k of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_SESSION_ID', 'CLAUDECODE', 'ORCA_WORKTREE_ID', 'MY_TOKEN']) process.env[k] = '새면-안-됨';
const { command, spec, typeWhenReady } = await import('../src/launch.ts'), { Terms } = await import('../src/terms.ts');
const terms = new Terms();
after(async () => { for (const i of await terms.list()) await terms.drop(i.id); terms.close(true); });

test('새 터미널은 부모의 환경을 하나도 물려받지 않는다', () => {
  const s = spec('term_1234', 'tab-1', '/tmp', { cols: 100, rows: 30 });
  assert.ok(!Object.values(s.env).some((v) => v.includes('새면-안-됨')));
  const want = ['ADE_SEAL', 'ADE_SOCK', 'COLORTERM', 'FORCE_HYPERLINK', 'HOME', 'LANG', 'LOGNAME', 'ORCA_CLI_COMMAND', 'ORCA_PANE_KEY', 'ORCA_TERMINAL_HANDLE', 'PATH', 'SHELL', 'TERM', 'TERM_PROGRAM', 'TMPDIR', 'USER'];
  assert.deepEqual(Object.keys(s.env).filter((k) => k !== 'SSH_AUTH_SOCK').sort(), want);
  assert.equal(s.env.ORCA_PANE_KEY, 'tab-1:1234', 'danger-guard 는 <탭>:<터미널> 꼴만 알아본다');
  assert.equal(s.env.PATH.split(':')[0], join(import.meta.dirname, '..', 'bin'), '우리 orca 가 정품보다 먼저 잡힌다');
  assert.equal(s.env.ADE_SOCK, join(process.env.GYEOLJAE_STATE!, 'cli.sock'));
});

test('되살릴 때는 그 대화를 잇고 크롬 창을 열지 않는다', () => {
  assert.equal(command(), 'ccr --dangerously-skip-permissions');
  const id = '1b4e28ba-2fa1-4d5e-8b3c-0123456789ab';
  assert.equal(command(id), `CCR_CHROME=0 ccr --dangerously-skip-permissions --resume ${id}`);
  assert.equal(command(id, 'max'), `CCR_CHROME=0 ccr --dangerously-skip-permissions --effort max --resume ${id}`);
  // 기록에서 읽은 글이 셸에 그대로 쳐진다. 아는 낱말만 넣는다
  assert.equal(command(id, 'max; rm x'), command(id));
  // 대화 번호는 bot.json 처럼 세션이 고칠 수 있는 파일에서도 온다
  for (const bad of ['x; touch y', `${id};id`, `${id}\nid`, '$(id)', '../x', '-p', 'abc']) assert.throws(() => command(bad), /대화 번호/, bad);
});

test('셸이 첫 줄을 그린 뒤에 친다. 늦게 떠도 글자를 잃지 않는다', async () => {
  const open = (script: string, id: string) => terms.open({ ...spec(id, 't', '/', { cols: 80, rows: 24 }), file: '/bin/sh', args: ['-c', script] });
  const text = async (id: string, re: RegExp) => { for (let i = 0; i < 300; i++) { const s = await terms.text(id); if (re.test(s)) return s; await new Promise((r) => setTimeout(r, 20)); } throw new Error(await terms.text(id)); };
  await open('sleep 0.6; printf "준비$ "; read a; echo "[$a]"', 'term_a');
  await typeWhenReady(terms, 'term_a', 'echo 한 줄');
  const s = await text('term_a', /\[echo 한 줄\]/);
  assert.equal(s.match(/echo 한 줄/g)!.length, 2, '친 글이 한 번, 받은 글이 한 번만 보인다');
});

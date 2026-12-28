import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { rig } from './rig.ts';

const r = await rig(), { hub, terms, wait, row } = r;
const bots = await import('../src/bots.ts');
const { command } = await import('../src/launch.ts');
hub.start();
const web = await r.serve();
after(async () => { web.close(); await r.close(); });

/** 셸에 친 글. 가짜 Claude 가 화면을 지워 화면에서는 못 읽는다 */
const typed = new Map<string, string>(), type = terms.type;
terms.type = (id, d) => { typed.set(id, (typed.get(id) ?? '') + d); return type(id, d); };
/** 이름으로 그 봇의 폴더를 */
const at = (name: string, ...p: string[]) => join(bots.readBot(name).dir, ...p);
const saved = (name: string) => JSON.parse(readFileSync(at(name, 'bot.json'), 'utf8'));
const put = (name: string, v: object) => writeFileSync(at(name, 'bot.json'), JSON.stringify(v));
const mode = (p: string) => statSync(p).mode & 0o777;
const live = () => Object.keys(hub.tabs.terms).length;
const say = (term: string, text: string) => hub.answer({ term, sid: row(term)!.sid, ids: [], text });
const slug = (p: string) => join(r.home, '.claude/projects', p.replace(/[^a-zA-Z0-9]/g, '-'));
/** 다른 앱이 돌리는 Claude 의 등록 파일. 살아 있는 번호로는 이 시험 자신을 쓴다 */
const running = (sid: string, cwd: string) => { const p = join(r.home, '.claude/sessions/1.json'); writeFileSync(p, JSON.stringify({ pid: process.pid, sessionId: sid, cwd, entrypoint: 'orca', status: 'idle' })); return () => rmSync(p); };

test('모델과 추론 강도는 아는 꼴만 셸에 친다', () => {
  assert.match(command('', 'high', 'claude-opus-5-6[1m]'), / --model 'claude-opus-5-6\[1m\]' --effort high$/);
  assert.match(command('00000000-0000-4000-8000-000000000000', 'xhigh', 'opus'), /^CCR_CHROME=0 .* --model 'opus' --effort xhigh --resume 00000000-0000-4000-8000-000000000000$/);
  for (const bad of ["x'; rm -rf /", '-p', 'a b', '$(id)']) assert.doesNotMatch(command('', 'huge', bad), /--model|--effort/);
});

test('이름은 폴더를 벗어나거나 주소를 헷갈리게 할 수 없다', () => {
  for (const bad of ['', '  ', '.', '..', '../밖', '가/나', '.숨김', 'a:b', 'a\\b', '두\n줄', 'x\0', '가'.repeat(41), '👨‍👩‍👧‍👦'.repeat(20)]) assert.throws(() => bots.botName(bad), JSON.stringify(bad));
  for (const bad of ['../밖', '..', '가/나']) assert.throws(() => bots.createBot(bad, '소개'));
  assert.throws(() => bots.readBot('../../..'));
  assert.equal(existsSync(join(bots.botsDir(), '..', '밖')), false);
  assert.deepEqual(['응석', ' ㅇㅅㅇ ', '🤖 로봇', 'a..b', '한글'.normalize('NFD')].map(bots.botName), ['응석', 'ㅇㅅㅇ', '🤖 로봇', 'a..b', '한글']);
});

test('만든 봇은 본인만 읽는 폴더이고, SOUL·MEMORY 를 CLAUDE.md 가 부른다', () => {
  bots.createBot('🤖 로봇', '링크를 읽고 사실인지 확인하는 봇입니다.');
  const dir = at('🤖 로봇');
  assert.match(dir, /\/\.local\/share\/ade\/bots\/bot-[0-9a-f]{8}$/);
  assert.deepEqual([mode(bots.botsDir()), mode(dir), mode(join(dir, 'memory')), mode(join(dir, '.claude'))], [0o700, 0o700, 0o700, 0o700]);
  for (const f of ['bot.json', 'SOUL.md', 'MEMORY.md', 'AGENTS.md', 'CLAUDE.md', '.claude/settings.json', 'changed.sh']) assert.equal(mode(join(dir, f)), 0o600, f);
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n@SOUL.md\n@MEMORY.md\n');
  assert.doesNotMatch(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), /orca/i);
  assert.equal(bots.readBot('🤖 로봇').about, '링크를 읽고 사실인지 확인하는 봇입니다.');
  assert.throws(() => bots.createBot('🤖 로봇', '또'), /같은 이름/);
  const n = readdirSync(bots.botsDir()).length;
  assert.throws(() => bots.createBot('빈것', '  '), /한 문단/);
  assert.equal(readdirSync(bots.botsDir()).length, n);
});

test('바뀐 기억은 다음 말씀 때 훅이 한 번만 알린다. 이름에 공백·그림글자·따옴표가 있어도 돈다', () => {
  for (const name of ['🤖 로봇', "철수's 봇"]) {
    if (!bots.listBots().some((b) => b.name === name)) bots.createBot(name, '시험');
    const dir = at(name), hooks = JSON.parse(readFileSync(join(dir, '.claude/settings.json'), 'utf8')).hooks;
    const hook = (event: string, sid: string) => execFileSync('/bin/sh', ['-c', hooks[event][0].hooks[0].command], { cwd: r.home, env: { PATH: process.env.PATH!, CLAUDE_PROJECT_DIR: dir }, input: JSON.stringify({ session_id: sid, prompt: '"session_id":"가짜"' }) }).toString();
    assert.equal(hook('SessionStart', 'aaa'), '', '시작할 때는 CLAUDE.md 가 읽어 준다');
    assert.equal(hook('UserPromptSubmit', 'aaa'), '', '그대로면 조용하다');
    writeFileSync(join(dir, 'MEMORY.md'), '# Memory\n\n- 2026-12-28 새로 안 것\n');
    assert.match(hook('UserPromptSubmit', 'aaa'), /바뀌었습니다[\s\S]*새로 안 것/);
    assert.equal(hook('UserPromptSubmit', 'aaa'), '');
    assert.equal(hook('UserPromptSubmit', 'bbb'), '', '처음 보는 대화는 적어만 둔다');
  }
});

test('봇은 부를 때 뜨고, 한 봇에 터미널은 하나다. 닫아도 하던 대화를 잇는다', async () => {
  bots.createBot('응석', '링크를 확인하는 봇');
  put('응석', { name: '응석', model: 'claude-opus-5-6', effort: 'high' });
  await hub.latest();
  assert.deepEqual([live(), hub.view.bots.map((b) => b.name).includes('응석')], [0, true], '저절로 뜨지 않는다');
  const [a, b] = await Promise.all([bots.botTerm('응석'), bots.botTerm('응석')]);
  assert.equal(a, b);
  assert.equal(live(), 1);
  await wait(() => row(a)?.state === 'idle', '봇이 뜸');
  assert.deepEqual([row(a)!.name, row(a)!.bot, row(a)!.folder], ['응석', '응석', at('응석').replace(r.home, '~')]);
  assert.match(typed.get(a)!, /--model 'claude-opus-5-6' --effort high/);
  assert.equal(await bots.botTerm('응석'), a, '떠 있으면 그 터미널');
  // 말을 나누기 전의 번호는 적지 않는다
  assert.equal(saved('응석').sid, undefined);
  await say(a, '안녕');
  await wait(() => saved('응석').sid === row(a)!.sid, '대화 번호를 적음');
  const sid = saved('응석').sid;

  // Claude 만 꺼지면 같은 칸에서 잇는다
  await say(a, '/quit');
  await wait(() => ['shell', 'cut'].includes(row(a)!.state), '꺼짐');
  assert.equal(await bots.botTerm('응석'), a);
  // 맥이 바쁠 때 한 번 떨어진 적이 있다(2026-12-28, 60번에 1번쯤). 다시 떨어지면 까닭을 볼 수 있게 화면을 남긴다
  await wait(() => row(a)?.state === 'idle' && row(a)!.sid === sid, '같은 칸에서 이어짐').catch(async (e) => { throw new Error(`${e.message}\n${JSON.stringify(row(a))}\n${await terms.text(a, 30)}`); });
  // 꺼지는 중에 부르면 다 꺼지기를 기다렸다가 잇는다. 그냥 돌려주면 빈 셸이 봇인 줄 안다
  await say(a, '/quit 천천히');
  await wait(() => ['shell', 'cut', 'program'].includes(row(a)!.state), '꺼지는 중');
  assert.equal(await bots.botTerm('응석'), a);
  await wait(() => row(a)?.state === 'idle' && row(a)!.sid === sid, '꺼지는 중에 불러도 이어짐');

  // 칸을 닫아도 「닫은 세션」이 아니라 봇이 기억한다
  await hub.close(a, true);
  await hub.latest();
  assert.equal(hub.view.closed.length, 0);
  const c = await bots.botTerm('응석');
  assert.notEqual(c, a);
  await wait(() => row(c)?.state === 'idle' && row(c)!.sid === sid, '새 칸에서 이어짐');
  assert.match(typed.get(c)!, new RegExp(`--effort high --resume ${sid}`));
  await hub.close(c, true);
});

/** 진짜 오르카 봇의 기록 꼴: 말씀이 promptSource sdk 로 적힌다 */
const chat = (home: string, sid: string) => {
  mkdirSync(slug(home), { recursive: true });
  const line = (o: object) => JSON.stringify({ sessionId: sid, cwd: home, entrypoint: 'orca', timestamp: new Date().toISOString(), ...o });
  writeFileSync(join(slug(home), `${sid}.jsonl`), [line({ type: 'user', promptSource: 'sdk', message: { content: [{ type: 'text', text: '이 링크가 사실인지 확인해 주세요' }] } }), line({ type: 'assistant', effort: 'xhigh', message: { model: 'claude-opus-5-6', stop_reason: 'end_turn', content: [{ type: 'text', text: '확인했습니다' }] } })].join('\n') + '\n');
  // 가짜 Claude 가 --resume 때 찾는 자리에도
  writeFileSync(join(r.home, '.claude/projects/x', `${sid}.jsonl`), readFileSync(join(slug(home), `${sid}.jsonl`)));
};

test('한글 이름이 같은 길이여도 봇마다 기록 자리가 따로다', async () => {
  bots.createBot('철수', '시험');
  bots.createBot('영희', '시험');
  assert.notEqual(slug(at('철수')), slug(at('영희')));
  for (const [name, sid] of [['철수', '11111111-0000-4000-8000-000000000001'], ['영희', '22222222-0000-4000-8000-000000000002']]) chat(at(name), sid);
  assert.deepEqual((await bots.botChats('철수')).map((c) => [c.bot, c.id]), [['철수', '11111111-0000-4000-8000-000000000001']]);
  assert.deepEqual((await bots.botChats('영희')).map((c) => [c.bot, c.id]), [['영희', '22222222-0000-4000-8000-000000000002']]);
});

test('지난 대화 기록이 지워졌으면 새로 띄우고 그렇다고 알린다', async () => {
  bots.createBot('잊은봇', '시험');
  put('잊은봇', { name: '잊은봇', sid: '00000000-0000-4000-8000-000000000000' });
  const { term, note } = await hub.openBot('잊은봇');
  assert.match(note, /새 대화/);
  await wait(() => row(term)?.state === 'idle', '뜸');
  await hub.close(term, true);
});

test('봇의 대화 번호가 셸 명령처럼 생겼으면 치지 않고, 띄우지 못했다고 알린다', async () => {
  bots.createBot('고친봇', '시험');
  const sid = 'x;touch pwned', told: string[] = [], on = hub.on;
  chat(at('고친봇'), sid);
  put('고친봇', { name: '고친봇', sid });
  hub.on = (e) => { if (e.ev === 'notify') told.push(`${e.title}: ${e.body}`); on(e); };
  try {
    const { term } = await hub.openBot('고친봇');
    await wait(() => told.length, '알림');
    assert.match(told[0], /^세션을 띄우지 못했습니다: 대화 번호/);
    await wait(() => row(term)?.state !== 'starting', '띄우는 중으로 남지 않는다');
    assert.doesNotMatch(typed.get(term) ?? '', /pwned/);
    await hub.close(term, true);
  } finally { hub.on = on; }
});

const orca = (id: string, name: string, extra: Record<string, string> = {}) => {
  const home = join(r.home, '.orca/bots', id);
  mkdirSync(join(home, 'memory'), { recursive: true });
  const files = { 'bot.json': JSON.stringify({ id, name, agent: 'claude' }), 'SOUL.md': `# ${name}\n\n${name} 의 소개\n`, 'MEMORY.md': '# Memory\n\n- 기억\n', 'memory/주제.md': '긴 기억\n', 'AGENTS.md': 'Remove a line with `orca bot memory forget`\n', 'CLAUDE.md': '@AGENTS.md\n', ...extra };
  for (const [f, s] of Object.entries(files)) writeFileSync(join(home, f), s);
  return home;
};
/** 폴더 아래 모든 파일의 이름과 내용. 원본이 한 글자도 안 바뀌었는지 견준다 */
const all = (dir: string): string => createHash('sha256').update((readdirSync(dir, { recursive: true }) as string[]).sort().map((f) => `${f}\0${statSync(join(dir, f)).isFile() ? readFileSync(join(dir, f), 'utf8') : ''}`).join('\0')).digest('hex');
const OLD = '36484156-0000-4000-8000-000000000001';

test('오르카에서 돌고 있는 봇은 옮기지 않고 알린다', async () => {
  const src = orca('bot-3', '원석');
  chat(src, OLD);
  mkdirSync(join(slug(src), OLD, 'tool-results'), { recursive: true });
  writeFileSync(join(slug(src), OLD, 'tool-results', 'a.txt'), '도구 결과');
  const stop = running(OLD, src), n = readdirSync(bots.botsDir()).length;
  assert.match(bots.orcaBots().find((x) => x.id === 'bot-3')!.why, /돌고 있습니다/);
  await assert.rejects(bots.bringBot('bot-3'), /돌고 있습니다/);
  assert.equal(readdirSync(bots.botsDir()).length, n);
  stop();
});

test('지난 대화가 있는 봇은 폴더와 기록을 복사해 오고, 원본은 그대로다', async () => {
  const src = join(r.home, '.orca/bots/bot-3'), before = [all(src), all(slug(src))];
  // 다른 곳에서 먼저 읽어 원본의 자리를 외워 둔 뒤에도
  const { transcriptOf } = await import('../src/sources.ts');
  assert.equal(await transcriptOf(OLD, src), join(slug(src), `${OLD}.jsonl`));
  const x = await r.post('botBring', { id: 'bot-3' });
  assert.equal(x.status, 200, JSON.stringify(x.body));
  assert.match(x.body.note, /옛것/);
  const dir = at('원석');
  assert.ok(!dir.includes('.orca'));
  assert.deepEqual(saved('원석'), { name: '원석', sid: OLD, model: 'claude-opus-5-6', effort: 'xhigh' });
  assert.deepEqual(['SOUL.md', 'MEMORY.md', 'memory/주제.md'].map((f) => readFileSync(join(dir, f), 'utf8')), ['# 원석\n\n원석 의 소개\n', '# Memory\n\n- 기억\n', '긴 기억\n']);
  assert.match(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), /옛것이니[\s\S]*여기에 없습니다/);
  assert.equal(readFileSync(join(slug(dir), `${OLD}.jsonl`), 'utf8'), readFileSync(join(slug(src), `${OLD}.jsonl`), 'utf8'));
  assert.equal(readFileSync(join(slug(dir), OLD, 'tool-results', 'a.txt'), 'utf8'), '도구 결과');
  assert.equal(await transcriptOf(OLD, dir), join(slug(dir), `${OLD}.jsonl`), '같은 번호라도 그 폴더의 것을 읽는다');
  assert.deepEqual([all(src), all(slug(src))], before);
  await assert.rejects(bots.bringBot('bot-3'), /이미 옮겼/);
  assert.deepEqual((await bots.botChats('원석')).map((c) => [c.id, c.home]), [[OLD, true]]);
  // 오르카가 옛 봇을 다시 깨워도 기록이 갈라져 있어 여기서는 뜬다
  const stop = running(OLD, src);
  const term = await bots.botTerm('원석');
  await wait(() => row(term)?.state === 'idle', '이어짐');
  assert.equal(row(term)!.sid, OLD);
  assert.match(typed.get(term)!, new RegExp(`--model 'claude-opus-5-6' --effort xhigh --resume ${OLD}`));
  await hub.close(term, true);
  stop();
});

test('대화가 없는 봇도 복사해 오고, 오르카에만 있는 명령은 옮기지 않는다', async () => {
  const src = orca('bot-2', 'ㅇㅅㅇ', { '메모.txt': '봇이 만든 것' }), before = all(src);
  const { note } = await bots.bringBot('bot-2');
  assert.match(note, /대화는 없었습니다/);
  assert.equal(all(src), before);
  const dir = at('ㅇㅅㅇ');
  assert.equal(saved('ㅇㅅㅇ').sid, undefined);
  assert.equal(readFileSync(join(dir, '메모.txt'), 'utf8'), '봇이 만든 것');
  assert.doesNotMatch(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), /memory forget/);
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n@SOUL.md\n@MEMORY.md\n');
  assert.equal(mode(dir), 0o700);
});

test('이름이 폴더가 될 수 없는 오르카 봇은 까닭을 보이고 옮기지 않는다', async () => {
  orca('bot-4', '../탈출');
  assert.ok(bots.orcaBots().find((x) => x.id === 'bot-4')!.why);
  await assert.rejects(bots.bringBot('bot-4'));
  await assert.rejects(bots.bringBot('../bot-3'), /없는 봇/);
  assert.equal(existsSync(join(bots.botsDir(), '..', '탈출')), false);
});

test('깨진 bot.json 은 목록에서 사라지지 않고 띄우지 않는다', async () => {
  bots.createBot('깨짐', '시험');
  const dir = at('깨짐');
  writeFileSync(join(dir, 'bot.json'), '{');
  assert.match(bots.listBots().find((b) => b.name === '깨짐')!.broken, /bot\.json/);
  await assert.rejects(bots.botTerm('깨짐'), /bot\.json/);
  assert.ok(readdirSync(dir).includes('bot.json'));
});

test('화면의 「만들기」는 만들기만 하고, 실패는 까닭을 돌려준다', async () => {
  const n = live();
  assert.deepEqual((await r.post('botNew', { name: '새봇', about: '소개' })).body, { name: '새봇' });
  assert.equal(live(), n);
  assert.match((await r.post('botNew', { name: '../x', about: '소개' })).body.error, /쓸 수 없고|점으로/);
  assert.match((await r.post('bot', { name: '없는봇' })).body.error, /없는 봇/);
});

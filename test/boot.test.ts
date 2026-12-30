import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import { createConnection, createServer as createNetServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { promisify } from 'node:util';
import { scratch } from './scratch.ts';

const state = scratch();
process.env.GYEOLJAE_STATE = state;
// 이 맥에서 켜져 있을 수 있는 진짜 서버(4417)를 건드리지 않게 빈 번호를 쓴다
const freePort = () => new Promise<number>((ok) => { const s = createNetServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => ok(port)); }); });
process.env.PORT = String(await freePort());
const { hostApp, hostJob, launchd, plist, serverJob, startHost, startServer } = await import('../src/boot.ts');
const { secret } = await import('../src/state.ts');

const tmp = scratch('boot-');
const script = (name: string, body: string) => { const p = join(tmp, name); writeFileSync(p, body); return p; };
/** contract 1 만 흉내 내는 서버. 뜰 때마다 pid 를 남긴다 */
const server = script('server.mjs', `
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { appendFileSync, writeFileSync } from 'node:fs';
const state = process.env.GYEOLJAE_STATE, token = 'tok-' + process.pid;
const s = createServer((q, r) => {
  const n = new URL(q.url, 'http://x').searchParams.get('n');
  r.end(createHmac('sha256', token).update('ade:' + s.address().port + ':' + n).digest('hex'));
});
s.listen(0, '127.0.0.1', () => {
  writeFileSync(state + '/conn.json', JSON.stringify({ url: 'http://127.0.0.1:' + s.address().port, token }), { mode: 0o600 });
  appendFileSync(state + '/pids', process.pid + '\\n');
});
`);
const pids = () => readFileSync(join(state, 'pids'), 'utf8').trim().split('\n').map(Number);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const stop = async (pid: number) => { process.kill(pid); while (alive(pid)) await new Promise((r) => setTimeout(r, 20)); };
after(() => { try { for (const p of pids()) if (alive(p)) process.kill(p); } catch { /* 뜬 적 없음 */ } });

test('서버가 없으면 띄우고, 떠 있으면 그대로 두고, 남은 접속 파일에 속지 않는다', async () => {
  await startServer(server);
  assert.equal(pids().length, 1);
  await startServer(server);
  assert.equal(pids().length, 1, '떠 있으면 또 띄우지 않는다');
  await stop(pids()[0]);
  await startServer(server);
  assert.equal(pids().length, 2, 'conn.json 만 남은 것은 떠 있는 것이 아니다');
  // 열쇠가 어긋난 접속 파일도 마찬가지다
  const conn = JSON.parse(readFileSync(join(state, 'conn.json'), 'utf8'));
  writeFileSync(join(state, 'conn.json'), JSON.stringify({ ...conn, token: '틀림' }));
  await startServer(server);
  assert.equal(pids().length, 3);
  for (const p of pids()) if (alive(p)) await stop(p);
});

test('서버가 뜨지 못하면 까닭과 기록 자리를 한국어로 알린다', async () => {
  const said = script('said.mjs', `console.error('설정 파일을 읽지 못했습니다'); process.exit(1);`);
  await assert.rejects(startServer(said), (e: Error) => e.message.includes('설정 파일을 읽지 못했습니다') && e.message.includes(join(state, 'server.log')));
  const crash = script('crash.mjs', `throw new TypeError('boom in english');`);
  await assert.rejects(startServer(crash), (e: Error) => /종료 코드 1/.test(e.message) && !e.message.includes('boom') && !e.message.includes('설정 파일'), '영어 오류와 지난 번 까닭은 옮기지 않는다');
});

test('상주 프로세스를 띄우면 곧바로 붙을 수 있고, 두 번 불러도 하나다', async () => {
  const sock = join(state, 'host-test.sock');
  await Promise.all([startHost(sock), startHost(sock)]);
  await startHost(sock);
  const s = createConnection(sock);
  let got = '';
  s.setEncoding('utf8').on('data', (d) => { got += d; });
  const ask = async (m: object) => { got = ''; s.write(`${JSON.stringify(m)}\n`); while (!got.includes('\n')) await new Promise((r) => setTimeout(r, 10)); return JSON.parse(got.split('\n')[0]); };
  assert.deepEqual((await ask({ n: 1, do: 'list' })).list, []);
  assert.equal((await ask({ n: 2, do: 'bye' })).live, 0);
  s.end();
  await assert.rejects(startHost(join(state, '없는-폴더', 'host-x.sock')), /터미널을 붙들 프로세스가 뜨지 않았습니다.*host\.log/s);
});

test('launchd 는 켜 두었고 ADE Host 가 있을 때만 쓴다', () => {
  const home = process.env.HOME!;
  process.env.HOME = join(tmp, 'home');
  try {
    const bin = join(tmp, 'home/Applications/ADE Host.app/Contents/MacOS/ADE Host');
    writeFileSync(join(state, 'launchd'), '');
    assert.equal(hostApp(), null, '앱이 없으면 쓰지 않는다');
    mkdirSync(join(bin, '..'), { recursive: true });
    writeFileSync(bin, '');
    chmodSync(bin, 0o755);
    assert.equal(hostApp(), bin);
    rmSync(join(state, 'launchd'));
    assert.equal(hostApp(), null, '켜 두지 않으면 쓰지 않는다');
  } finally { process.env.HOME = home; }
});

test('이미 등록된 이름표라도 도는 것이 없으면 새 작업 파일로 바로 뜨고, 도는 것이 있으면 건드리지 않는다', async () => {
  const label = `kr.ingstory.ade.test-${process.pid}`, said = join(tmp, 'said'), sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const job = (word: string, then: string) => ({ label, args: ['/bin/sh', '-c', `echo ${word} $$ >> '${said}'; ${then}`], env: {}, keep: 'on-crash' as const, log: join(tmp, 'job.log') });
  const words = () => (existsSync(said) ? readFileSync(said, 'utf8').trim().split('\n').map((l) => l.split(' ')) : []);
  const until = async (f: () => boolean, what: string) => { for (const end = Date.now() + 8000; !f(); await sleep(20)) if (Date.now() > end) throw new Error(`기다리다 그만둠: ${what} ${JSON.stringify(words())}`); };
  try {
    // 죽으면 맥이 10초를 채운 뒤에야, 그것도 옛 작업 파일로 다시 띄운다
    await launchd(job('옛것', 'exit 1'));
    await until(() => words().length === 1 && !alive(Number(words()[0][1])), '죽음');
    await launchd(job('새것', 'exec sleep 60'));
    await until(() => words().length === 2, '10초를 기다리지 않고 뜸');
    const [word, pid] = words()[1];
    assert.equal(word, '새것');
    await launchd(job('더 새것', 'exec sleep 60'));
    await sleep(500);
    assert.deepEqual([words().length, alive(Number(pid))], [2, true], '산 상주를 내리면 세션이 모두 끊긴다');
  } finally { await promisify(execFile)('/bin/launchctl', ['bootout', `gui/${process.getuid!()}/${label}`]).catch(() => {}); }
});

test('맥이 작업을 받아 주지 않으면 launchctl 이 말한 까닭을 함께 알린다', async () => {
  const label = `kr.ingstory.ade.test-bad-${process.pid}`;
  await assert.rejects(launchd({ label, args: [], env: {}, keep: false, log: join(tmp, 'job.log') }), new RegExp(`^Error: launchd 에 ${label.replaceAll('.', '\\.')} 을\\(를\\) 올리지 못했습니다 \\(Bootstrap failed: .+\\)$`));
  await promisify(execFile)('/bin/launchctl', ['bootout', `gui/${process.getuid!()}/${label}`]).catch(() => {});
});

test('launchd 작업 파일은 plutil 을 통과하고, 상주는 코드마다 이름표가 다르다', () => {
  const jobs = [hostJob('/Apps/A & <B>/ADE Host', join(state, 'host-1a2b3c4d.sock')), hostJob('/x', join(state, 'host-99999999.sock')), serverJob('/x/ADE Host')];
  assert.deepEqual(jobs.map((j) => j.label), ['kr.ingstory.ade.host-1a2b3c4d', 'kr.ingstory.ade.host-99999999', 'kr.ingstory.ade.server']);
  const read = jobs.map((j, i) => {
    const f = join(tmp, `${i}.plist`);
    writeFileSync(f, plist(j));
    execFileSync('/usr/bin/plutil', ['-lint', '-s', f]);
    return JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', f], { encoding: 'utf8' }));
  });
  assert.deepEqual(read[0].ProgramArguments, ['/Apps/A & <B>/ADE Host', new URL('../src/host.ts', import.meta.url).pathname, join(state, 'host-1a2b3c4d.sock')]);
  assert.deepEqual(read[0].KeepAlive, { SuccessfulExit: false }, '할 일이 없어 내려간 상주는 다시 켜지 않는다');
  assert.equal(read[2].KeepAlive, true);
  assert.equal(read[2].EnvironmentVariables.LANG, 'ko_KR.UTF-8');
  assert.equal(read[2].EnvironmentVariables.GYEOLJAE_STATE, state);
});

test('파일을 직접 실행하면 쓰는 법을 알리고, server 는 떠 있는 서버를 그대로 둔다', async () => {
  const boot = new URL('../src/boot.ts', import.meta.url).pathname, run = promisify(execFile);
  await assert.rejects(run(process.execPath, [boot]), /쓰는 법/);
  await startServer(server);
  const n = pids().length;
  await run(process.execPath, [boot, 'server'], { env: process.env });
  assert.equal(pids().length, n);
});

const listen = (s: Server) => new Promise<void>((r) => s.listen(Number(process.env.PORT), '127.0.0.1', () => r()));
const close = (s: Server) => new Promise((r) => s.close(r));
/** 열쇠를 아는 서버. 자기 포트의 답만 낸다 */
const genuine = (token: string) => {
  const s: HttpServer = createServer((q, r) => { r.end(createHmac('sha256', token).update(`ade:${(s.address() as AddressInfo).port}:${new URL(q.url!, 'http://x').searchParams.get('n')}`).digest('hex')); });
  return s;
};
const connFile = join(state, 'conn.json');
const readConn = () => JSON.parse(readFileSync(connFile, 'utf8')) as { url: string; token: string };
/** 뜨면 안 되는 자리에 쓴다 */
const never = script('never.mjs', `console.error('새로 띄우면 안 됩니다'); process.exit(1);`);

test('앱이 띄우는 서버에도 USER 와 LOGNAME 이 있다. 없으면 판정용 claude 가 로그인되지 않는다', () => {
  const { env } = serverJob('/x/node');
  assert.deepEqual([env.USER, env.LOGNAME], [userInfo().username, userInfo().username]);
  assert.deepEqual([env.TMPDIR, env.SSH_AUTH_SOCK], [process.env.TMPDIR, process.env.SSH_AUTH_SOCK], '세션이 ssh 열쇠와 임시 폴더를 그대로 쓴다');
});

test('살아 있는 서버를 접속 파일이 가리키지 않으면 접속 파일을 다시 쓴다', async () => {
  const token = secret(), url = `http://127.0.0.1:${process.env.PORT}`;
  const real = genuine(token);
  await listen(real);
  try {
    rmSync(connFile, { force: true });
    await startServer(never);
    assert.deepEqual(readConn(), { url, token }, '접속 파일이 없을 때');
    writeFileSync(connFile, JSON.stringify({ url: `http://127.0.0.1:${await freePort()}`, token }));
    await startServer(never);
    assert.deepEqual(readConn(), { url, token }, '꺼진 다른 서버를 가리킬 때');
  } finally { real.closeAllConnections(); await close(real); }
});

test('포트를 다른 프로그램이 쓰고 있으면, 우리 서버인 척해도 열쇠를 보내지 않고 까닭을 말한다', async () => {
  const token = secret(), twin = genuine(token);
  await new Promise<void>((r) => twin.listen(0, '127.0.0.1', () => r()));
  const twinAt = `http://127.0.0.1:${(twin.address() as AddressInfo).port}`;
  let seen: unknown[] = [], hello: (path: string) => Promise<string> | string;
  // 열쇠가 없으면 401 로 거절하고, 있으면 받아 주는 척한다
  const other = createServer(async (q, r) => {
    seen.push(q.headers.authorization ?? q.headers.cookie);
    if (q.url!.startsWith('/hello')) return r.end(await hello(q.url!));
    if (!q.headers.authorization) { r.statusCode = 401; return r.end(); }
    r.writeHead(200, { 'content-type': 'text/event-stream' });
    r.write('\n\n');
  });
  await listen(other);
  try {
    for (const [what, f] of Object.entries<typeof hello>({
      '보통 개발 서버': () => '<!doctype html>남의 화면',
      '물은 값을 되돌려 줌': (p) => p.split('n=')[1] ?? '',
      '다른 포트의 우리 서버에 되물어 옴': async (p) => (await fetch(twinAt + p)).text(),
    })) {
      [seen, hello] = [[], f];
      const conn = JSON.stringify({ url: `http://127.0.0.1:${process.env.PORT}`, token });
      writeFileSync(connFile, conn);
      await assert.rejects(startServer(never), /번을 다른 프로그램이 쓰고 있습니다/, what);
      rmSync(connFile);
      await assert.rejects(startServer(never), /번을 다른 프로그램이 쓰고 있습니다/, what);
      assert.ok(!existsSync(connFile), `${what}: 접속 파일이 그쪽을 가리키지 않는다`);
      assert.ok(seen.length > 0);
      assert.deepEqual(seen.filter(Boolean), [], what);
    }
  } finally { for (const s of [other, twin]) { s.closeAllConnections(); await close(s); } }
});

test('빈 열쇠로는 아무나 답을 지어낼 수 있으므로 우리 서버로 치지 않는다', async () => {
  const other = genuine('');
  await listen(other);
  try {
    writeFileSync(connFile, JSON.stringify({ url: `http://127.0.0.1:${process.env.PORT}`, token: '' }));
    await assert.rejects(startServer(never), /번을 다른 프로그램이 쓰고 있습니다/);
  } finally { other.closeAllConnections(); await close(other); }
});

test('포트를 쥐고 대답하지 않는 서버는 pid 를 알려 준다', async () => {
  const held: Socket[] = [];
  const dumb = createNetServer((s) => held.push(s));
  await listen(dumb);
  try {
    rmSync(connFile, { force: true });
    await assert.rejects(startServer(never), new RegExp(`응답 없는 서버\\(pid ${process.pid}\\)`));
  } finally { for (const s of held) s.destroy(); await close(dumb); }
});

test('답을 끝맺지 않는 다른 프로그램은 멈춘 서버로 보지 않는다', async () => {
  const other = createServer((_q, r) => { r.write('남의 화면'); });
  await listen(other);
  try {
    rmSync(connFile, { force: true });
    await assert.rejects(startServer(never), /번을 다른 프로그램이 쓰고 있습니다/);
  } finally { other.closeAllConnections(); await close(other); }
});

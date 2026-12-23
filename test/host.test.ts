import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes';
import headless from '@xterm/headless';
import type { Event, Spec } from '../src/host.ts';

process.env.GYEOLJAE_STATE = mkdtempSync(join(tmpdir(), 'gj-'));
const { Terms } = await import('../src/terms.ts');
const terms = new Terms();
let n = 0;
const sh = (script: string, o: Partial<Spec> = {}) => terms.open({ id: `t${++n}`, file: '/bin/sh', args: ['-c', script], cwd: '/', env: { PATH: '/usr/bin:/bin', LANG: 'ko_KR.UTF-8', TERM: 'xterm-256color' }, cols: 80, rows: 24, tag: {}, ...o });
const wait = async (f: () => unknown, what: string, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 15))) if (await f()) return; throw new Error(`기다리다 그만둠: ${what}`); };
/** 화면 하나를 흉내 낸다: 받은 것을 그대로 그린다 */
async function screen(id: string, ack = true) {
  const l = await terms.wire(id), vt = new headless.Terminal({ cols: 80, rows: 24, scrollback: 5000, allowProposedApi: true, vtExtensions: { kittyKeyboard: true } }), seen = { snaps: 0, chars: 0, exit: null as number | null };
  vt.loadAddon(new UnicodeGraphemesAddon() as never);
  l.on = (e: Event) => {
    if (e.ev === 'exit') seen.exit = e.code;
    if (e.ev === 'size') vt.resize(e.cols, e.rows);
    if (e.ev !== 'snap' && e.ev !== 'out') return;
    if (e.ev === 'snap') { seen.snaps++; vt.reset(); vt.resize(e.cols, e.rows); }
    seen.chars += e.d.length;
    vt.write(e.d, () => { if (ack) l.tell({ do: 'ack', id, size: e.d.length }); });
  };
  l.tell({ do: 'watch', id });
  const text = () => { const b = vt.buffer.active; return Array.from({ length: b.length }, (_, i) => b.getLine(i)?.translateToString(true) ?? '').join('\n').trimEnd(); };
  return { l, vt, seen, text };
}
after(async () => { for (const i of await terms.list()) await terms.drop(i.id); terms.close(true); });

test('화면을 떼었다 붙여도, 서버를 새로 켜도 그대로 이어진다', async () => {
  const t = await sh('echo 첫 줄; read a; echo "받음:$a"; read b; echo "끝:$b"');
  const one = await screen(t.id);
  await wait(() => one.text().includes('첫 줄'), '첫 줄');
  await terms.type(t.id, '한글\r');
  await wait(() => one.text().includes('받음:한글'), '받음');
  one.l.close();
  const again = new Terms();
  assert.ok((await again.list()).some((i) => i.id === t.id && i.exit === null), '새 서버가 돌던 터미널을 찾는다');
  again.close();
  const two = await screen(t.id);
  await wait(() => two.text().includes('받음:한글'), '다시 붙인 화면');
  assert.match(two.text(), /^첫 줄\n한글\n받음:한글$/);
  await terms.type(t.id, '둘\r');
  await wait(() => two.seen.exit === 0, '끝남');
  assert.match(two.text(), /끝:둘$/);
  assert.equal((await terms.list()).find((i) => i.id === t.id)?.exit, 0);
  two.l.close();
});

test('글이 쏟아지는 중에 붙어도 빠지거나 겹치는 줄이 없다', async () => {
  const t = await sh('i=1; while [ $i -le 3000 ]; do echo "줄$i"; i=$((i+1)); done; echo 다함; sleep 5');
  const ss = [];
  for (let i = 0; i < 6; i++) { ss.push(await screen(t.id)); await new Promise((r) => setTimeout(r, 4)); }
  const want = [...Array.from({ length: 3000 }, (_, i) => `줄${i + 1}`), '다함'].join('\n');
  for (const s of ss) { await wait(() => s.text().endsWith('다함'), '끝줄'); assert.equal(s.text(), want); s.l.close(); }
});

test('화면이 못 따라오면 그만 보내고, 따라잡으면 지금 화면을 통째로 보낸다', async () => {
  const t = await sh('head -c 9000000 /dev/zero | tr "\\0" "x" | fold -w 79; echo 다함; sleep 5');
  const slow = await screen(t.id, false);
  await wait(async () => (await terms.text(t.id, 3)).includes('다함'), '프로그램은 끝까지 돈다', 15000);
  assert.ok(slow.seen.chars < 4_000_000, `보낸 글자 ${slow.seen.chars}`);
  slow.l.tell({ do: 'ack', id: t.id, size: slow.seen.chars });
  await wait(() => slow.seen.snaps === 2 && slow.text().endsWith('다함'), '다시 받은 화면');
  slow.l.close();
});

test('터미널에 묻는 말에는 화면이 없어도 한 번만 답한다', async () => {
  const t = await sh(`stty raw -echo; printf '\\033[6n\\033]11;?\\033\\\\'; head -c 31 | xxd -p | tr -d '\\n'; sleep 5`, { bg: '#1a2b3c' });
  const a = await screen(t.id), b = await screen(t.id);
  const want = Buffer.from('\x1b[1;1R\x1b]11;rgb:1a1a/2b2b/3c3c\x1b\\').toString('hex');
  await wait(async () => (await terms.text(t.id)).replaceAll('\n', '') === want, '한 번씩만 온 답');
  a.l.close(); b.l.close();
});

test('감춘 커서와 붙여넣기 방식까지 되살린다', async () => {
  const t = await sh(`printf '\\033[?25l\\033[?2004h안녕'; sleep 5`);
  await wait(async () => (await terms.text(t.id)).includes('안녕'), '안녕');
  const s = await screen(t.id);
  let hidden = false;
  s.vt.parser.registerCsiHandler({ prefix: '?', final: 'l' }, (p) => { if (p.includes(25)) hidden = true; return false; });
  await wait(() => hidden && s.vt.modes.bracketedPasteMode, '커서와 붙여넣기');
  s.l.close();
});

test('맨 아랫줄이 폭 끝까지 차 있어도 커서가 제자리로 돌아온다', async () => {
  const t = await sh(`printf '\\033[?1049h\\033[24;1H%s\\033[2;9H' "$(head -c 80 /dev/zero | tr '\\0' '=')"; sleep 5`);
  await wait(async () => (await terms.text(t.id)).includes('====='), '찬 줄');
  const s = await screen(t.id);
  await wait(() => s.text().includes('====='), '붙은 화면');
  assert.deepEqual([s.vt.buffer.active.cursorX, s.vt.buffer.active.cursorY], [8, 1]);
  s.l.close();
});

test('신호로 죽은 것은 멀쩡히 끝난 것과 다르게 적힌다', async () => {
  const t = await sh('kill -9 $$');
  await wait(async () => (await terms.list()).find((i) => i.id === t.id)?.exit === -9, '음수로 적힘');
});

test('다시 붙어도 Shift+Enter 와 휠이 먹도록 확장 키와 마우스 방식을 되살린다', async () => {
  const t = await sh(`printf '\\033[?1049h\\033[>5u\\033[?1003h\\033[?1006h\\033[?1004h안녕'; sleep 5`);
  await wait(async () => (await terms.text(t.id)).includes('안녕'), '안녕');
  const s = await screen(t.id);
  await wait(() => s.text().includes('안녕'), '붙은 화면');
  const core = (s.vt as unknown as { _core: { coreService: { kittyKeyboard: { flags: number } }; mouseStateService: { activeEncoding: string } } })._core;
  assert.equal(s.vt.buffer.active.type, 'alternate');
  assert.equal(core.coreService.kittyKeyboard.flags, 5);
  assert.equal(core.mouseStateService.activeEncoding, 'SGR');
  assert.equal(s.vt.modes.mouseTrackingMode, 'any');
  assert.equal(s.vt.modes.sendFocusMode, true);
  s.l.close();
});

test('프로그램이 스스로 알리는 상태를 묻는 말에 답하고, 받은 글을 그대로 들고 있는다', async () => {
  const t = await sh(`stty raw -echo; printf '\\033]7501;?\\033\\\\'; head -c 40 | xxd -p | tr -d '\\n'; printf '\\033]7501;state=blocked:kind=question:msg=7KeE7ZaJ\\033\\\\\\033]7501;id=bg/1:state=working:title=7Iuc7ZeY\\033\\\\'; sleep 0.3; printf '\\033]7501;id=bg:state=clear\\033\\\\'; sleep 5`);
  await wait(async () => (await terms.text(t.id)).includes(Buffer.from('\x1b]7501;?:states=').toString('hex')), '물음에 한 답');
  const said = async () => (await terms.list()).find((i) => i.id === t.id)!.said;
  await wait(async () => 'bg/1' in await said(), '뒤에서 도는 일');
  assert.equal((await said())[''], 'state=blocked:kind=question:msg=7KeE7ZaJ');
  await wait(async () => !('bg/1' in await said()), '치운 일');
  assert.ok('' in await said());
});

test('쏟아지는 글은 묶어 보내고, 크기 바꿈·끝남은 앞선 글 뒤에 온다', async () => {
  const t = await sh('read a; i=1; while [ $i -le 800 ]; do echo "줄$i"; i=$((i+1)); done; exit 3');
  const s = await screen(t.id), order: string[] = [], on = s.l.on;
  s.l.on = (e) => { order.push(e.ev); on(e); };
  await wait(() => s.seen.snaps === 1, '첫 화면');
  await terms.type(t.id, '\r');
  await wait(() => s.seen.exit === 3, '끝남');
  assert.ok(order.filter((x) => x === 'out').length < 120, `보낸 횟수 ${order.length}`);
  assert.ok(order.lastIndexOf('out') < order.indexOf('exit'));
  await wait(() => s.text().includes('줄800'), '마지막 줄');
  s.l.close();
});

test('창 크기는 프로그램과 모든 화면에 함께 닿는다', async () => {
  const t = await sh('trap "stty size" WINCH; echo 준비; while :; do sleep 0.05; done');
  const a = await screen(t.id), b = await screen(t.id);
  await wait(() => a.text().includes('준비'), '준비');
  a.l.tell({ do: 'size', id: t.id, cols: 100, rows: 30 });
  await wait(() => b.text().includes('30 100') && b.vt.cols === 100, '다른 화면');
  a.l.close(); b.l.close();
});

test('창을 끌어 크기가 몰아쳐도 마지막 크기로 끝난다', async () => {
  const t = await sh('trap "stty size" WINCH; while :; do echo .; sleep 0.02; done'), s = await screen(t.id), sizes: string[] = [];
  await wait(() => s.seen.snaps, '붙음');
  const draw = s.l.on;
  s.l.on = (e) => { if (e.ev === 'size') sizes.push(`${e.cols}x${e.rows}`); draw(e); };
  const all = [[100, 30], [90, 25], [70, 20], [132, 43]];
  for (const [cols, rows] of all) s.l.tell({ do: 'size', id: t.id, cols, rows });
  await wait(() => sizes.length === all.length, '크기 소식');
  assert.deepEqual(sizes, all.map((x) => x.join('x')), '차례가 뒤집히지 않는다');
  await wait(() => s.text().includes('43 132'), '프로그램이 아는 크기');
  assert.deepEqual([(await terms.list()).find((i) => i.id === t.id)!.cols, s.vt.cols, s.vt.rows], [132, 132, 43]);
  s.l.close();
});

test('화면 아래가 비어 있어도 글이 있는 마지막 줄부터 읽는다', async () => {
  const t = await sh('echo 하나; echo 둘; echo 셋; sleep 5');
  await wait(async () => (await terms.text(t.id)).includes('셋'), '셋');
  assert.equal(await terms.text(t.id, 2), '둘\n셋');
});

test('긴 한글 붙여넣기가 한 글자도 빠지지 않는다', async () => {
  const t = await sh('stty raw -echo; echo 준비; head -c 60000 | cksum; sleep 5');
  await wait(async () => (await terms.text(t.id)).includes('준비'), '준비');
  await terms.type(t.id, '가나다라마'.repeat(4000));
  await wait(async () => /\d+ 60000/.test(await terms.text(t.id)), '받은 양');
  const want = (await import('node:child_process')).execFileSync('cksum', { input: '가나다라마'.repeat(4000) }).toString().trim();
  assert.ok((await terms.text(t.id)).includes(want), want);
});

test('끄면 그 아래 프로그램까지 끝난다', async () => {
  const t = await sh('sleep 400 & echo "아이:$!"; wait');
  await wait(async () => /아이:\d+/.test(await terms.text(t.id)), '아이');
  const kid = Number(/아이:(\d+)/.exec(await terms.text(t.id))![1]);
  await terms.kill(t.id);
  await wait(() => { try { process.kill(kid, 0); return false; } catch { return true; } }, '아이 프로세스 끝');
  await wait(async () => (await terms.list()).find((i) => i.id === t.id)?.exit !== null, '터미널 끝');
});

test('없는 터미널이나 못 여는 폴더는 까닭을 돌려준다', async () => {
  await assert.rejects(terms.type('없음', 'x'), /없는 터미널/);
  const bad = await sh('true', { cwd: '/없는/폴더' }).then((i) => i, (e: Error) => e);
  if (!(bad instanceof Error)) await wait(async () => (await terms.list()).find((i) => i.id === bad.id)?.exit !== null, '바로 끝남');
});

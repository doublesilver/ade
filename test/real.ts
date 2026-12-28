// 진짜 Claude 로 한 번 돌려 보는 확인. 가짜로는 Claude 판이 바뀐 것을 모른다. Claude Code 가 오르면 `node test/real.ts` 로 손수 돌린다(4~7분, 토큰을 조금 쓴다).
// 상태 폴더는 따로 쓰므로 켜져 있는 앱의 배치는 그대로다. 세션 등록부는 하나뿐이라, 도는 동안 켜져 있는 앱의 목록에도 이 세션이 보인다.
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { scratch } from './scratch.ts';

// Claude 세션 안에서 돌리면 앱은 여기서 띄운 Claude 를 「세션이 시험 삼아 띄운 것」으로 보고 목록에서 뺀다. 부모를 끊고 다시 띄운다
if (process.env.CLAUDECODE && !process.env.ADE_REAL) {
  const out = join(scratch('out-'), 'out'), text = () => { try { return readFileSync(out, 'utf8'); } catch { return ''; } };
  execFileSync('/bin/sh', ['-c', '"$0" "$1" > "$2" 2>&1 &', process.execPath, import.meta.filename, out], { stdio: 'ignore', env: { ...process.env, ADE_REAL: '1' } });
  let seen = 0;
  for (const end = Date.now() + 12 * 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) {
    const t = text();
    process.stdout.write(t.slice(seen));
    seen = t.length;
    if (/^(모두 됩니다|\d+가지가 안 됩니다)\.$/m.test(t)) process.exit(t.includes('모두 됩니다.') ? 0 : 1);
  }
  console.log('12분 안에 끝나지 않았습니다.');
  process.exit(1);
}

const home = realpathSync(scratch('real-')), folder = join(home, 'ade-확인');
mkdirSync(folder);
process.env.GYEOLJAE_STATE = join(home, 'state');
const { shell } = await import('../src/launch.ts'), { Hub } = await import('../src/hub.ts'), { Terms } = await import('../src/terms.ts');
const { prompt } = await import('../src/prompt.ts'), { transcriptOf } = await import('../src/sources.ts'), { digest, effortOf } = await import('../src/transcript.ts'), { talk } = await import('../src/talk.ts'), { deps } = await import('../src/cards.ts');
// 상태 폴더가 비어 있어, 그대로 두면 켜 두신 세션 수십 개를 모두 새로 판정하느라 이 세션의 차례가 밀린다
const judge = deps.ask;
deps.ask = async (text, ...rest) => (text.includes('시험 서버를 오늘') ? judge(text, ...rest) : { title: '', items: [], plans: [], done: '', running: '' });
shell.claude = 'ccr --dangerously-skip-permissions --model sonnet --effort high';

const terms = new Terms(), hub = new Hub(terms);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wait = async <T>(f: () => T | Promise<T>, ms: number): Promise<T | null> => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await f(); if (v) return v; } return null; };
const row = (t: string) => hub.view.rows.find((r) => r.term === t), card = (t: string) => hub.board.cards.find((c) => c.terminal === t);
const screen = (t: string) => terms.text(t, 40, true), look = async (t: string) => prompt(await screen(t), await terms.text(t, 40));
let bad = 0;
const say = (ok: unknown, what: string, more = '') => { if (!ok) bad++; console.log(`${ok ? '됨  ' : '안 됨'} ${what}${more ? ` — ${more}` : ''}`); return !!ok; };

let term = '', cli: { close(): void } | null = null;
try {
  hub.start();
  await hub.first();
  term = await hub.open({ folder, claude: true });
  // 처음 여는 폴더라 믿을지 묻는 창이 먼저 뜬다. 앱이 그것을 알아보는지가 첫 확인이다
  const gate = await wait(() => row(term)?.state === 'window' || row(term)?.state === 'idle', 40_000);
  say(gate, 'Claude 가 뜸', `상태 ${row(term)?.state}, ${row(term)?.line}`);
  if (row(term)?.state === 'window') { say(/믿을지/.test(row(term)!.line), '폴더를 믿을지 묻는 창을 알아봄'); console.log((await terms.text(term, 14)).replace(/^/gm, '      ')); /* 기본 선택은 「나가기」다 */ await terms.type(term, '\x1b[B'); await sleep(400); await terms.type(term, '\r'); }
  if (!say(await wait(() => row(term)?.state === 'idle', 60_000), '쉬는 상태가 됨')) throw new Error(`상태 ${row(term)?.state}(${row(term)?.line}) 목록 오류 「${hub.view.error}」 화면:\n${await terms.text(term, 30)}`);
  const sid = () => row(term)!.sid;
  const asked = async (text: string) => hub.answer({ term, sid: sid(), ids: [], text });
  const rested = async (ms = 90_000) => { await sleep(1500); return wait(() => row(term)?.state === 'idle', ms); };

  say(await wait(async () => (await look(term)).draft === '', 10_000), '빈 입력 칸을 읽음', JSON.stringify((await look(term)).draft));
  await terms.type(term, '쓰다 만 글');
  say(await wait(async () => (await look(term)).draft === '쓰다 만 글', 4000), '쓰다 만 글을 읽음', JSON.stringify((await look(term)).draft));

  const r1 = await asked('도구를 쓰지 말고 「네」 한 글자로만 답해 주세요.');
  say(r1.how === 'sent', '한 줄 답이 들어감', `${r1.how} ${r1.why}`);
  say(await rested(), '답을 마치고 쉼');
  say(await wait(async () => (await look(term)).draft === '쓰다 만 글', 5000), '치워 둔 글이 돌아옴', JSON.stringify((await look(term)).draft));
  await terms.type(term, '\x15');

  const r2 = await asked('도구를 쓰지 말고 아래 세 줄을 그대로 답해 주세요. 앞뒤에 아무 말도 붙이지 마세요.\n점검을 마쳤습니다.\n1. 시험 서버를 오늘 다시 켤까요?\n2. 기록을 지울까요?');
  say(r2.how === 'sent', '여러 줄 답이 들어감', `${r2.how} ${r2.why}`);
  await rested();
  const c = await wait(() => (card(term)?.items.length ?? 0) >= 2 ? card(term) : null, 60_000);
  say(c, '물음 둘이 결재함에 올라옴', c?.items.map((i) => i.ask).join(' / ') ?? `${card(term)?.by} ${card(term)?.items.length}`);

  const r3 = await asked('Bash 로 `sleep 12` 를 한 번 실행한 뒤 「끝」이라고만 답해 주세요.');
  say(r3.how === 'sent', '도구를 쓰는 일을 시킴', r3.how);
  say(await wait(() => row(term)?.state === 'working', 15_000), '일하는 중으로 보임');
  const r4 = await asked('방금 것이 끝나면 「둘」이라고만 답해 주세요.');
  say(r4.how === 'sent', '일하는 동안 보낸 답이 줄을 섬', `${r4.how}${r4.queued ? ' (줄 섬)' : ''}`);
  await rested(120_000);

  const r5 = await asked('AskUserQuestion 도구를 한 번만 불러 두 가지를 함께 물어봐 주세요. 「어느 쪽인가요?」 는 가/나 가운데 하나를, 「무엇을 넣을까요?」 는 소금/설탕/후추에서 여러 개를 고르게 하세요. 답을 받으면 「넷」이라고만 하세요.');
  say(r5.how === 'sent', '고르는 창을 띄우게 함', r5.how);
  if (say(await wait(() => row(term)?.state === 'window', 60_000), '고르는 창을 알아봄', row(term)?.line)) {
    const r6 = await asked('이 글은 들어가면 안 됩니다');
    say(r6.how === 'refused', '창이 떠 있으면 글을 넣지 않음', r6.why);
    // 카드에서 고른 것이 진짜 창에 들어가는지. Claude 가 창의 모양을 바꾸면 여기서 드러난다
    const c = await wait(() => { const c = card(term); return c?.key.startsWith('window:') && c.items.length === 2 ? c : null; }, 20_000), nth = (i: number, ...ls: string[]) => ls.map((l) => c!.items[i].options.findIndex((o) => o.includes(l)));
    const r9 = c && await hub.choose({ term, sid: sid(), ask: c.key.slice('window:'.length), picks: [{ at: nth(0, '나'), text: '' }, { at: nth(1, '소금', '후추'), text: '식초도 조금' }] });
    if (!say(r9?.how === 'sent', '카드에서 고른 것이 창에 들어감', r9 ? `${r9.how} ${r9.why}` : '카드에 두 물음이 뜨지 않음')) { console.log((await terms.text(term, 40)).replace(/^/gm, '      ')); await terms.type(term, '\x1b'); }
  }
  await wait(() => row(term)?.state === 'idle', 60_000);

  // 창이 다 안 들어가는 칸에서, 앞 물음을 터미널에서 고르다 마신 것을 카드에서 이어 고르신다
  await terms.size(term, 64, 14);
  await asked('AskUserQuestion 도구를 한 번만 불러 두 가지를 함께 물어봐 주세요. 「어디에 둘까요?」 는 창가/문가 가운데 하나를, 「언제 할까요?」 는 오늘/내일/모레 가운데 하나를 고르게 하고, 선택지마다 설명을 한 줄씩 붙이세요. 답을 받으면 「여덟」이라고만 하세요.');
  const small = await wait(() => { const c = card(term); return row(term)?.state === 'window' && c?.key.startsWith('window:') && c.items.length === 2 ? c : null; }, 60_000);
  if (say(small, '작은 칸에서도 고르는 창을 알아봄', `${row(term)?.state} ${row(term)?.line}`)) {
    const nth = (i: number, l: string) => [small!.items[i].options.findIndex((o) => o.includes(l))];
    await terms.type(term, String(nth(0, '문가')[0] + 1));
    await sleep(1000);
    const r = await hub.choose({ term, sid: sid(), ask: small!.key.slice('window:'.length), picks: [{ at: nth(0, '창가'), text: '' }, { at: nth(1, '모레'), text: '' }] }), i = (await terms.list()).find((x) => x.id === term);
    if (!say(r.how === 'sent', '터미널에서 고르다 만 것을 카드에서 고쳐 끝냄', `${r.how} ${r.why}`)) { console.log((await terms.text(term, 60)).replace(/^/gm, '      ')); await terms.type(term, '\x1b'); }
    say(i?.cols === 64 && i.rows === 14, '고르는 동안 키운 칸을 되돌림', `${i?.cols}x${i?.rows}`);
  }
  await terms.size(term, 120, 40);
  await rested();

  // 쉬는 Claude 에서 Esc 는 쓰다 만 글을 지우거나 되돌리기 창을 띄운다. 일하는 중에만 누르는지 함께 본다
  await asked('Bash 로 `sleep 60` 을 한 번 실행한 뒤 「끝」이라고만 답해 주세요.');
  await wait(() => row(term)?.state === 'working', 15_000);
  await sleep(4000);
  await terms.type(term, '쓰다 만 글');
  await sleep(500);
  const h1 = await hub.halt(term, sid()).then((r) => r.note, (e: Error) => e.message);
  say(!h1 && row(term)?.state === 'idle', '하던 일을 멈춤', h1);
  say(await wait(() => card(term)?.halted, 8000) && (await look(term)).draft === '쓰다 만 글', '직접 멈추신 것으로 알고, 쓰다 만 글은 그대로임', JSON.stringify((await look(term)).draft));
  const h2 = await hub.halt(term, sid()).then((r) => r.note, (e: Error) => e.message);
  say(h2 === '지금은 일하는 중이 아닙니다', '쉬는 중에는 누르지 않음', h2);
  await terms.type(term, '\x15');

  const was = sid(), path = await transcriptOf(was);
  say(path && await effortOf(path) === 'high', '대화 기록에서 추론 강도를 읽음', path ? await effortOf(path) : '기록 없음');
  // 되살릴 때 강도를 앱이 스스로 넘기는지 보려고, 띄우는 줄에서는 뺀다
  shell.claude = shell.claude.replace(' --effort high', '');
  await hub.close(term, true);
  const back = await hub.reopen(term);
  term = back?.term ?? '';
  say(term && await wait(() => row(term)?.state === 'idle', 60_000), '닫은 세션을 되살림', `${row(term)?.state} ${row(term)?.line}`);
  say(row(term)?.sid === was, '같은 대화로 이어짐');
  const r7 = await asked('도구를 쓰지 말고 「셋」이라고만 답해 주세요.');
  await rested();
  say(r7.how === 'sent', '되살린 세션에 답이 들어감', r7.how);
  say(path && await effortOf(path) === 'high', '되살린 뒤에도 추론 강도가 그대로임', path ? await effortOf(path) : '');

  const old = sid(), r8 = await asked('/clear');
  say(r8.how === 'sent' && await wait(() => sid() !== old && sid(), 15_000), '/clear 뒤 새 대화 번호를 따라감', r8.how);

  // 다른 세션이 셸에 친 명령에 실린 말은 은석님 말씀이 아니다. 등록부에 적힌 「뜬 때」가 첫 말의 시각보다 앞서야 가려진다
  const lent = await hub.desk.open({ folder, title: '남이 연 칸', line: `C='${shell.claude}'; eval "$C '도구를 쓰지 말고 「다섯」이라고만 답해 주세요.'"` });
  // 뜨는 동안 은석님이 Enter 를 누르셔도 그 말이 은석님 말씀이 되지는 않는다. 화면에서 치실 때와 같은 길로 누른다
  await wait(async () => (await terms.text(lent, 20)).includes('다섯'), 15_000);
  await sleep(600);
  hub.touch(lent, '\r');
  if (!hub.hold(lent, '\r')) await terms.type(lent, '\r');
  const heard = async () => { const p = row(lent)?.sid && await transcriptOf(row(lent)!.sid); return p ? { d: await digest(p), items: (await talk(p)).items } : null; };
  const h = await wait(async () => { const h = await heard(); return row(lent)?.state === 'idle' && h?.items.some((i) => i.who === 'claude') ? h : null; }, 90_000);
  say(h && !h.d.humans.length && h.items[0].who === 'note', '다른 세션이 명령에 실어 보낸 말을 가려냄', h ? `${h.items[0].who}: ${h.items[0].text.slice(0, 60)}` : `${row(lent)?.state} ${row(lent)?.line}`);
  const r10 = await hub.answer({ term: lent, sid: row(lent)!.sid, ids: [], text: '도구를 쓰지 말고 「여섯」이라고만 답해 주세요.' });
  say(r10.how === 'sent' && await wait(async () => { const hs = (await heard())?.d.humans ?? []; return hs.length === 1 && hs[0].text.endsWith('「여섯」이라고만 답해 주세요.'); }, 20_000), '그 뒤에 은석님이 하신 말씀은 은석님 것으로 앎', r10.how);

  // 워커 지휘. 지시서를 읽은 진짜 Claude 가 스스로 orca 를 불러 보고하는지 본다. 정품은 없는 셈 친다
  const { serveCli } = await import('../src/cli.ts'), { sealOf } = await import('../src/state.ts'), sock = join(home, 'state', 'cli.sock'), server = cli = await serveCli(sock, hub.desk, { watchMs: 500 });
  const orca = (...args: string[]) => new Promise<any>((ok) => { execFile(new URL('../bin/orca', import.meta.url).pathname, ['orchestration', ...args, '--json'], { cwd: folder, env: { ...process.env, ADE_SOCK: sock, ADE_REAL_ORCA: '/nonexistent', ORCA_TERMINAL_HANDLE: term, ADE_SEAL: sealOf(term) } }, (_e, out) => ok(JSON.parse(out))); });
  await wait(() => row(term)?.state === 'idle', 60_000);
  const w = await orca('worker-start', '--worktree', 'current', '--agent', 'claude', '--model', 'sonnet', '--effort', 'low', '--task-title', '확인', '--spec', '이 폴더에 hello.txt 를 만들고 그 안에 「안녕」 한 줄만 적으십시오. 다른 일은 하지 마십시오.');
  if (say(w.ok, '워커를 띄움', w.ok ? w.result.state : w.error.message)) {
    const letter = await wait(() => server.mail.history(term, 9).find((m) => m.type === 'worker_done'), 180_000);
    if (!say(letter, '워커가 일을 마치고 스스로 보고함', letter?.body.slice(0, 80))) console.log((await terms.text(w.result.terminal, 40)).replace(/^/gm, '      '));
    say((() => { try { return readFileSync(join(folder, 'hello.txt'), 'utf8').includes('안녕'); } catch { return false; } })(), '시킨 파일이 생김');
    say(await wait(() => !server.mail.unread(term).length, 120_000), '지휘한 세션이 알림을 받고 스스로 편지를 읽음');
    await wait(() => row(w.result.terminal)?.state === 'idle', 60_000);
    const freed = await orca('worker-release', '--dispatch', w.result.dispatchId);
    say(freed.ok && !row(w.result.terminal), '끝난 워커를 닫음', freed.error?.message ?? freed.result.state);
  }
} catch (e) { bad++; console.log(`멈춤: ${(e as Error).stack}`); } finally {
  cli?.close();
  hub.stop();
  for (const i of await terms.list().catch(() => [])) await terms.drop(i.id).catch(() => {});
  terms.close(true);
  await sleep(500);
  rmSync(home, { recursive: true, force: true });
  // Claude 는 대화 기록을 진짜 집에 남긴다. 하루치 대화를 세는 도구가 시험을 일로 알지 않게, 이 시험의 폴더(이름 끝이 매번 다르다)에서 나눈 것만 거둔다
  const past = join(homedir(), '.claude/projects'), ours = `${home.replace(/[^a-zA-Z0-9]/g, '-')}-`;
  for (const d of readdirSync(past)) if (d.startsWith(ours)) rmSync(join(past, d), { recursive: true, force: true });
}
console.log(bad ? `\n${bad}가지가 안 됩니다.` : '\n모두 됩니다.');
process.exit(bad ? 1 : 0);

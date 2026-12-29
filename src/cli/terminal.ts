// terminal: 목록·읽기·글 넣기·기다리기와, 열기·나누기·닫기·이름·비우기·보여 드리기
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { launching, speaks } from '../agents.ts';
import { stays, type DeskTerm } from '../desk.ts';
import { clean } from '../mail.ts';
import { inTurn, squeeze } from '../prompt.ts';
import { pick, treeAt, type Tree } from '../trees.ts';
import { relay } from '../words.ts';
import { bad, count, Fail, folders, found, need, notOurs, one, str, wrap, type Call, type Commands, type Done, type Kit } from './args.ts';
import { sender, waiting } from './mail.ts';

/** 작업 폴더 고르개를 폴더로. path: 는 git 이 아닌 폴더도 받는다 */
export async function folderOf(k: Kit, sel: string | undefined, cwd: string): Promise<string> {
  const path = /^path:(.+)$/s.exec(sel ?? '')?.[1];
  if (path) {
    const p = resolve(cwd, path);
    if (!existsSync(p) || !statSync(p).isDirectory()) throw new Fail('selector_not_found', `없는 폴더입니다: ${path}`);
    return p;
  }
  if (!sel || sel === 'active' || sel === 'current') return (await treeAt(cwd))?.path ?? cwd;
  return (await pick(sel, cwd, await folders(k))).path;
}

export function terminalCommands(k: Kit): Commands {
  const { room, mail, crew } = k;
  const target = async (c: Call): Promise<DeskTerm> => {
    const id = str(c.flags, 'terminal') || c.from;
    if (!id) throw bad('--terminal 이 필요합니다.');
    return found(k, id, () => (mail.knows(id) || crew.openedBy(id) !== undefined ? new Fail('terminal_not_found', `${id}: 이미 끝난 터미널입니다.`) : notOurs(id)));
  };
  /** 남의 터미널은 은석님 것이거나 다른 세션의 것이다. 여닫거나 이름을 바꾸는 것은 자기 자신과 자기가 연 것만 한다 */
  const own = (c: Call, id: string, what: string) => {
    if (id !== c.from && crew.openedBy(id) !== c.from) throw new Fail('not_your_terminal', `${id} 은 이 세션이 연 터미널이 아니라 ${what} 수 없습니다. 은석님이 앱에서 하시도록 말씀드리십시오.`);
  };
  /** 닫아도 되는가. 여럿이면 모두 되어야 한다 */
  const closable = async (c: Call, ts: DeskTerm[]) => {
    for (const t of ts) own(c, t.id, '닫을');
    const blind = () => new Fail('terminal_busy', '닫지 않았습니다: 세션 목록을 읽지 못해 일하는 중인지 모릅니다.'), held = (why: string) => new Fail('terminal_busy', `닫지 않았습니다: ${why}. 앱은 도는 세션을 스스로 닫지 않습니다. 은석님께 여쭈십시오.`);
    const look = () => {
      for (const { id } of ts) {
        const d = crew.workerAt(id), r = room.row(id);
        if (d && id !== c.from) throw new Fail('terminal_busy', `${d.id} 를 맡아 일하는 워커입니다. orca orchestration worker-stop 이나 worker-release 를 쓰십시오.`);
        if (room.used(id)) throw held('은석님이 직접 글을 치신 칸입니다');
        if (id !== c.from && (!r || ['working', 'background', 'starting'].includes(r.state))) throw held('아직 일하고 있습니다');
      }
    };
    if (!await room.sure()) throw blind();
    look();
    // 보고를 읽느라 기다린 사이에 은석님이 손대셨거나 다시 일할 수 있다
    if ((await Promise.all(ts.map((t) => room.read(t.id, c.signal)))).includes(false)) throw blind();
    look();
    const why = ts.map((t) => stays(room.row(t.id))).find(Boolean);
    if (why) throw held(why);
  };
  /** 셸에 쳐서 세션을 띄운 터미널. 아직 앞에 나서지 않았어도 그 뒤에 친 글은 그 세션이 읽는다 */
  const summoned = new Set<string>();
  const line = (cmd: string): string => {
    if (launching(cmd)?.said) throw new Fail('use_agent_launch', '치지 않았습니다: 세션을 띄우면서 할 말까지 적으면 그 세션이 은석님 말씀으로 읽습니다. orca agent launch --prompt-file <파일> 이나 orca orchestration worker-start 를 쓰십시오.');
    return cmd;
  };
  const face = async (t: DeskTerm, tree: Tree | null) => ({
    handle: t.id, ptyId: t.id, incarnationId: t.id, orphaned: false, worktreeId: tree?.id ?? null, worktreePath: tree?.path ?? t.folder, branch: tree ? tree.branch : t.branch, tabId: t.tab, leafId: t.id.replace(/^term_/, ''), title: t.title,
    connected: true, writable: true, lastOutputAt: t.out, preview: await room.text(t.id, 6), executionHostId: 'local', agentIdentity: t.sid ? 'claude' : crew.lastAt(t.id)?.agent ?? null,
  });
  /** 자기가 연 셸이나 프로그램에 친다. 입력 칸의 모양을 모르므로, 화면이 가라앉기를 기다렸다가 붙여 넣는다 */
  const raw = async (t: DeskTerm, text: string, enter: boolean, mark: string): Promise<number> => {
    for (let i = 0, was = ''; i < 40; i++) { await sleep(100); const now = await room.text(t.id, 5); if (now.trim() && now === was) break; was = now; }
    if (Date.now() - t.keyed < 3000) throw new Fail('terminal_held', '넣지 않았습니다: 은석님이 글을 쓰고 계십니다');
    if (!mark) room.lend(t.id);
    // 한 줄이면 그대로 친다. 붙여넣기 표시를 모르는 셸에서는 그 표시가 글자로 찍힌다
    const paste = !text ? '' : text.includes('\n') ? `${mark}\x1b[200~${text}\x1b[201~` : mark + text;
    if (paste) await room.type(t.id, paste);
    if (!enter) return Buffer.byteLength(paste);
    if (paste) await sleep(300);
    if (!mark) room.lend(t.id);
    await room.type(t.id, '\r');
    return Buffer.byteLength(paste) + 1;
  };
  const start = async (c: Call, o: { folder: string; title?: string; near?: string; dir?: 'row' | 'col' }): Promise<DeskTerm> => {
    const cmd = line(str(c.flags, 'command') ?? ''), id = await room.open({ ...o, line: cmd });
    if (launching(cmd)) summoned.add(id);
    crew.opened(id, c.from);
    const t = await found(k, id, () => new Fail('terminal_not_found', '열었지만 바로 닫혔습니다.'));
    if (c.flags.focus) room.tell(`터미널을 열었습니다: ${t.title}`, t.folder, `/s/${id}`);
    return t;
  };

  return {
    'terminal list': {
      use: `[--worktree <고르개>] [--limit <n>] [--json]`,
      flags: ['limit', 'worktree', 'include-visual-layouts'],
      run: async (c) => {
        const only = str(c.flags, 'worktree'), at = only && await folderOf(k, only, c.cwd), limit = count(c.flags, 'limit', 200);
        const tree = new Map<string, Promise<Tree | null>>(), of = (f: string) => tree.get(f) ?? tree.set(f, treeAt(f)).get(f)!;
        const all = [];
        for (const t of (await mail.live()).values()) if (!at || t.folder === at || (await of(t.folder))?.path === at) all.push(t);
        const terminals = await Promise.all(all.slice(0, limit).map(async (t) => ({ ...await face(t, await of(t.folder)), worktreePath: t.folder, verdict: 'live' })));
        return wrap(c.flags, { terminals, hostScope: { hostIds: ['local'], omittedHostIds: [] }, totalCount: all.length, truncated: all.length > limit },
          terminals.map((t) => `${t.handle}  ${clean(t.title)}  ${t.worktreePath}`).join('\n') || '열린 터미널이 없습니다.');
      },
    },

    'terminal show': {
      use: `[--terminal <term_…>] [--json]`,
      flags: ['terminal', 'agent-wait'],
      run: async (c) => {
        const t = await target(c), r = room.row(t.id), terminal = { ...await face(t, await treeAt(t.folder)), agentWait: r?.state === 'window' ? { reason: clean(r.line) } : null };
        const { preview, agentWait, ...rest } = terminal;
        return wrap(c.flags, { terminal }, [
          ...(['handle', 'title'] as const).map((x) => `${x}: ${clean(String(rest[x]))}`), `worktree: ${rest.worktreePath}`, `branch: ${rest.branch}`, `leaf: ${rest.leafId}`, `ptyId: ${rest.ptyId}`,
          `connected: ${rest.connected}`, `writable: ${rest.writable}`, `agentWait: ${agentWait?.reason ?? 'none'}`, `preview: ${clean(preview)}`,
        ].join('\n'));
      },
    },

    'terminal read': {
      use: `[--terminal <term_…>] [--limit <n>] [--screen] [--json]`,
      flags: ['terminal', 'limit', 'screen', 'cursor'],
      run: async (c) => {
        const { id } = await target(c), limit = count(c.flags, 'limit', 120);
        if (c.flags.cursor !== undefined) throw bad('--cursor 는 없습니다. --limit 을 늘려 읽으십시오.');
        const rows = (await room.text(id, limit + 1)).split('\n'), tail = rows.slice(-limit);
        return wrap(c.flags, { terminal: { handle: id, status: 'running', tail, truncated: rows.length > limit, nextCursor: null, source: 'screen' } }, tail.join('\n'));
      },
    },

    'terminal send': {
      once: true,
      use: `--terminal <term_…> [--text <글>] [--enter] [--wait-submit <초>] [--retry-request <번호>] [--json]
  확인창이나 쓰다 만 글이 있으면 넣지 않고 까닭을 알려 드립니다. 다른 세션에 말할 때는 orchestration send 를 쓰십시오.
  글 앞에는 「다른 세션이 보냄」 표식이 붙고, 보낸 곳은 ORCA_TERMINAL_HANDLE 에서 읽습니다. 비어 있으면 보내지 않습니다. --enter 만 부르면 이 명령으로 넣어 둔 글이 그대로일 때만 칩니다.
  terminal create 나 split 으로 직접 연 셸에는 표식 없이 그대로 칩니다. 거기서 Codex 같은 세션을 띄웠으면 그 뒤의 글에는 표식이 붙습니다.
  --wait-submit 은 세션이 그 글을 받아 일을 시작하는지 그만큼 지켜봅니다. 시간이 지나도 다시 보내지 않습니다.
  --retry-request 에 앞서 받은 번호를 적으면 다시 보내지 않고, 그 글로 일을 시작했는지만 봅니다.`,
      flags: ['terminal', 'text', 'enter', 'wait-submit', 'interrupt'],
      run: async (c) => {
        need(c.flags, 'terminal');
        const t = await target(c), id = t.id, text = clean(str(c.flags, 'text') ?? ''), enter = !!c.flags.enter;
        if (!text && !enter) throw bad('--text 나 --enter 가 필요합니다.');
        if (c.flags.interrupt) throw bad('하던 일을 끊고 넣는 것(--interrupt)은 받지 않습니다. 은석님이 그 칸에서 Esc 를 누르셔야 합니다.');
        const wait = count(c.flags, 'wait-submit', 0) * 1000, st = room.row(id)?.state;
        const sent = (n: number) => wrap(c.flags, { send: { handle: id, accepted: true, bytesWritten: n } }, `보냈습니다: ${id} (${n} 바이트)`);
        /** 넣은 글로 일을 시작했는가. 이미 일하던 세션이면 줄만 섰을 수 있어, 상태가 바뀐 것을 봐야 한다 */
        const receipt = async (n: number, at: number, was: boolean): Promise<Done> => {
          const began = () => { const r = room.row(id); return !!r && (r.since > at || (!was && (r.state === 'working' || r.state === 'window'))); }, end = Date.now() + wait;
          while (!began() && Date.now() < end && !c.signal.aborted) await sleep(200);
          const ok = began(), prompt = { requestId: c.request, provider: 'claude', stages: ['input_accepted', 'submitted', ...(ok ? ['turn_started'] : [])], observation: ok ? 'observed' : 'pending' };
          const warnings = ok ? [] : [`글은 들어갔지만 그 글로 일을 시작한 것은 아직 보지 못했습니다. 다시 보내지 말고 같은 명령에 --retry-request ${c.request} --wait-submit <초> 를 붙여 확인하십시오.`];
          return { ...wrap(c.flags, { send: { handle: id, accepted: true, bytesWritten: n, prompt }, ...(warnings.length ? { warnings } : {}) }, [`보냈습니다: ${id} (${n} 바이트)`, `requestId: ${c.request}`, `stages: ${prompt.stages.join(' -> ')}`, ...warnings.map((w) => `warning: ${w}`)].join('\n')), keep: JSON.stringify([n, at, was]) };
        };
        if (c.again) { const [n, at, was] = JSON.parse(c.again) as [number, number, boolean]; return at ? receipt(n, at, was) : { ...sent(n), keep: c.again }; }
        const typed = (n: number) => ({ ...sent(n), keep: JSON.stringify([n, 0, false]) });
        if (!t.sid && crew.openedBy(id) === c.from && (st === 'shell' || st === 'program')) {
          let mark = '';
          if (text && st === 'shell') { if (launching(line(text))) summoned.add(id); else summoned.delete(id); } else if (text) {
            const heard = speaks(room.row(id)!.line);
            // 뜨는 중에 친 글은 앞이 잘린다. 표식이 잘리면 은석님 말씀으로 읽힌다
            if (heard === 'claude' || (!heard && summoned.has(id))) throw new Fail('terminal_held', `넣지 않았습니다: 띄운 세션이 아직 다 뜨지 않았습니다. orca terminal wait --terminal ${id} --for tui-idle 로 기다린 뒤 다시 보내십시오.`);
            if (heard || crew.lastAt(id)) mark = relay(sender(c));
          }
          return typed(await inTurn(id, () => raw(t, text, enter, mark)));
        }
        // 붙여넣기 밖에 쳐야 입력칸에도 보인다
        const mark = relay(sender(c)), began = Date.now(), was = t.busy;
        const n = await inTurn(id, async () => {
          const box = async () => { const { draft } = await mail.look(id); return draft === null ? null : squeeze(draft); };
          let why = mail.unsent(id) ? '우편 알림의 Enter 가 아직 남아 있음' : await room.hold(id);
          if (!why) {
            const now = await box();
            if (now === null) why = '입력칸이 보이지 않음';
            else if (text && now) why = '입력칸에 쓰다 만 글이 있음';
            else if (!text && (!now || now !== mail.left.get(id))) why = 'terminal send 로 넣어 둔 글이 그대로 있지 않음';
          }
          if (why) throw new Fail('terminal_held', `넣지 않았습니다: ${why}`);
          const at = Date.now();
          // 맨 끝의 \ 는 Enter 를 줄바꿈으로 바꾼다. 한 칸 띄우면 글자로만 읽힌다
          const paste = text ? `${mark}\x1b[200~${text}${text.endsWith('\\') ? ' ' : ''}\x1b[201~` : '';
          /** 친 Enter 가 먹었는지까지 본다. 창이 막 떴거나 하면 글이 입력칸에 그대로 남는다 */
          const press = async (was: string) => {
            mail.left.delete(id);
            await room.type(id, '\r');
            for (let i = 0; i < 20; i++) { await sleep(100); if (await box() !== was) return; }
            mail.left.set(id, was);
            throw new Fail('terminal_held', 'Enter 를 쳤지만 글이 입력칸에 그대로 있습니다. 다시 보내지 말고 화면을 확인하십시오.');
          };
          if (!paste) {
            await press(mail.left.get(id)!);
            return 1;
          }
          mail.left.delete(id);
          await room.type(id, paste);
          await sleep(500);
          const shown = await box();
          const drawn = !!shown?.startsWith(squeeze(mark));
          if (drawn) mail.left.set(id, shown!);
          if (!enter) return Buffer.byteLength(paste);
          const later = await room.hold(id) || (((await mail.live()).get(id)?.keyed ?? Infinity) > at ? '그사이 자판 입력이 있었음' : '') || (drawn ? '' : '넣은 글이 입력칸에 보이지 않음');
          if (later) throw new Fail('terminal_held', `글은 넣었지만 Enter 는 치지 않았습니다: ${later}. 다시 보내지 말고 화면을 확인하십시오.`);
          await press(shown!);
          return Buffer.byteLength(paste) + 1;
        });
        return enter ? receipt(n, began, was) : typed(n);
      },
    },

    'terminal wait': {
      use: `[--terminal <term_…>] --for <exit|tui-idle> [--timeout-ms <n>] [--json]
  exit 는 터미널이 닫힐 때까지, tui-idle 은 세션이 하던 일을 마치고 쉴 때까지 기다립니다(기본 300000ms). 시간이 지나거나 은석님의 답을 기다리는 창이 뜨면 1 로 끝납니다.`,
      flags: ['terminal', 'for', 'timeout-ms'],
      run: async (c) => {
        need(c.flags, 'for');
        const condition = one(c.flags, 'for', ['exit', 'tui-idle'] as const, 'exit'), t = await target(c), ms = count(c.flags, 'timeout-ms', 300_000), end = Date.now() + ms;
        const r = await waiting(c, k, ms, async () => {
          for (let calm = 0; ; await sleep(300)) {
            const now = (await mail.live()).get(t.id);
            if (!now) { if (await room.sure()) return { satisfied: condition === 'exit', status: 'exited' }; } else if (condition === 'tui-idle') {
              const state = room.row(t.id)?.state;
              if (state === 'window') return { satisfied: false, status: 'running', blockedReason: '은석님의 답을 기다리는 창이 떠 있습니다' };
              // 한 번 쉬는 것으로 보인 것은 다음 말로 넘어가는 틈일 수 있다. 모르는 프로그램은 화면이 멎었는지만 본다
              const quiet = state === 'program' ? Date.now() - now.out > 3000 : state === 'idle' || state === 'background' || state === 'shell' || state === 'ended';
              if (!quiet) calm = 0; else if (!calm) calm = Date.now(); else if (Date.now() - calm > 1000) return { satisfied: true, status: 'running' };
            }
            if (Date.now() > end || c.signal.aborted) return { satisfied: false, status: now ? 'running' : 'unknown', blockedReason: '시간 안에 끝나지 않았습니다' };
          }
        });
        const wait = { handle: t.id, condition, ...r, exitCode: null };
        return { ...wrap(c.flags, { wait }, Object.entries(wait).map(([a, v]) => `${a}: ${v}`).join('\n')), code: r.satisfied ? 0 : 1 };
      },
    },

    'terminal create': {
      once: true,
      use: `[--worktree <고르개>] [--title <이름>] [--command <명령>] [--focus] [--json]
  셸을 하나 엽니다. --command 는 그 셸에 칩니다. 은석님 화면은 바꾸지 않고, --focus 를 주면 알림으로만 알려 드립니다.
  Claude 같은 세션을 띄우려면 orca agent launch, 일을 맡기려면 orchestration worker-start 를 쓰십시오.`,
      flags: ['worktree', 'title', 'command', 'focus', 'keep-open'],
      run: async (c) => {
        const t = await start(c, { folder: await folderOf(k, str(c.flags, 'worktree'), c.cwd), title: str(c.flags, 'title') });
        return wrap(c.flags, { terminal: { handle: t.id, title: t.title, worktreeId: (await treeAt(t.folder))?.id ?? null, tabId: t.tab, surface: 'visible' } }, `Created terminal ${t.id} (title: "${clean(t.title)}")`);
      },
    },

    'terminal split': {
      once: true,
      use: `[--terminal <term_…>] [--direction <vertical|horizontal>] [--command <명령>] [--json]
  자기 칸이나 자기가 연 칸을 나눕니다. vertical 은 옆으로, horizontal 은 아래로 나눕니다.`,
      flags: ['terminal', 'direction', 'command', 'keep-open'],
      run: async (c) => {
        const t = await target(c);
        own(c, t.id, '나눌');
        const n = await start(c, { folder: t.folder, near: t.id, dir: one(c.flags, 'direction', ['horizontal', 'vertical'] as const, 'horizontal') === 'vertical' ? 'row' : 'col' });
        return wrap(c.flags, { split: { handle: n.id, tabId: n.tab } }, `Split terminal ${t.id} → ${n.id}`);
      },
    },

    'terminal switch': {
      use: `[--terminal <term_…>] [--json]
  은석님 화면을 바꾸지 않고, 누르시면 그 터미널로 가는 알림을 띄웁니다.`,
      flags: ['terminal'],
      run: async (c) => {
        const t = await target(c);
        room.tell(`보실 터미널: ${t.title}`, room.row(t.id)?.line ?? t.folder, `/s/${t.id}`);
        return wrap(c.flags, { focus: { handle: t.id, navigated: false } }, `알림을 띄웠습니다: ${t.id}. 은석님이 누르시면 그 터미널로 갑니다.`);
      },
    },

    'terminal close': {
      use: `[--terminal <term_…>] [--tab] [--json]
  자기 자신이나 자기가 연 터미널만 닫습니다. 일하는 중이거나, 은석님의 답을 기다리거나, 은석님이 글을 치신 칸은 닫지 않습니다. --tab 은 그 탭의 칸을 모두 닫습니다.`,
      flags: ['terminal', 'tab', 'worktree', 'all'],
      run: async (c) => {
        if (c.flags.all || c.flags.worktree) throw bad('한꺼번에 닫는 것은 받지 않습니다. 닫을 터미널을 --terminal 로 하나씩 적으십시오.');
        const t = await target(c), all = c.flags.tab ? [...(await mail.live()).values()].filter((x) => x.tab === t.tab) : [t];
        await closable(c, all);
        // 자기를 먼저 닫으면 나머지를 닫을 수 없다. 하나를 닫는 사이에 다음 칸이 달라질 수 있어 그때마다 다시 본다
        let shut = 0;
        for (const x of all.sort((a, b) => Number(a.id === c.from) - Number(b.id === c.from))) {
          try {
            if (x !== all[0]) await closable(c, [x]);
            await room.close(x.id);
            shut++;
          } catch (e) {
            // 그사이 은석님이 직접 닫으신 칸은 닫을 것이 없다. 셸이 꺼진 칸은 목록에 남아 있다
            if (c.flags.tab && await room.sure() && !room.row(x.id)) continue;
            throw shut && e instanceof Error ? new Fail(e instanceof Fail ? e.code : 'terminal_busy', `${e.message} 이 탭의 다른 칸 ${shut}개는 이미 닫았습니다.`) : e;
          }
        }
        return wrap(c.flags, { close: { handle: t.id, tabId: t.tab, ptyKilled: true, closeMode: c.flags.tab ? 'tab' : 'pane' } }, `Closed terminal ${t.id}`);
      },
    },

    'terminal rename': {
      use: `[--terminal <term_…>] [--title <이름>] [--json]
  자기 자신이나 자기가 연 터미널의 이름을 바꿉니다. --title 을 빼면 저절로 붙는 이름으로 돌아갑니다.`,
      flags: ['terminal', 'title'],
      run: async (c) => {
        const t = await target(c), title = clean(str(c.flags, 'title') ?? '').replace(/\s+/g, ' ').trim();
        own(c, t.id, '이름을 바꿀');
        room.name(t.id, title);
        return wrap(c.flags, { rename: { handle: t.id, title: title || null } }, title ? `Renamed terminal ${t.id} to "${title}"` : `Cleared title for terminal ${t.id}`);
      },
    },

    'terminal clear': {
      use: `[--terminal <term_…>] [--json]
  자기가 연 빈 셸의 화면을 비웁니다. Claude 세션의 화면은 비우지 않습니다.`,
      flags: ['terminal'],
      run: async (c) => {
        const t = await target(c);
        own(c, t.id, '비울');
        if (t.sid || room.row(t.id)?.state !== 'shell') throw new Fail('terminal_busy', '비우지 않았습니다: 빈 셸이 아닙니다.');
        await room.type(t.id, '\x0c');
        return wrap(c.flags, { clear: { handle: t.id } }, `Cleared terminal ${t.id}`);
      },
    },
  };
}

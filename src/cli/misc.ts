// 그 밖의 명령: status · agent · search · repo · file open, 그리고 우리가 만들지 않은 것의 대신할 길
import { randomUUID } from 'node:crypto';
import { readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { AGENTS, installed, line, type Agent } from '../agents.ts';
import type { DeskTerm } from '../desk.ts';
import { sys } from '../live.ts';
import { clean } from '../mail.ts';
import { search } from '../past.ts';
import { stateDir } from '../state.ts';
import { repos, trees } from '../trees.ts';
import { relay } from '../words.ts';
import { bad, count, Fail, folders, HANDLE, need, notOurs, one, runtime, str, text, wrap, type Commands, type Kit } from './args.ts';
import { talk, talkText } from './crew.ts';
import { sender, waiting } from './mail.ts';
import { folderOf } from './terminal.ts';
import { stateOf } from './worktree.ts';

/** 열면 실행되는 것. 「파일 열기」로 프로그램이 도는 일은 없어야 한다 */
// iTerm 은 맡은 파일을 받으면 실행하거나(.pl 같은 스크립트) 그 안에 적힌 명령을 돌린다(창 배치)
const RUNS = new Set('.app .command .tool .terminal .sh .zsh .bash .csh .tcsh .ksh .fish .pl .its .itermscript .iterm2arrangement .itermtab .itermexport .scpt .scptd .applescript .workflow .action .pkg .mpkg .dmg .prefpane .jar .webloc .inetloc .url .fileloc .mobileconfig .shortcut'.split(' '));

/** 띄울 때 적는 지시 파일. 셸이 언제 읽었는지 확실히 알 수 없어, 하루 지난 것만 다음에 띄울 때 치운다 */
function sweep(dir: string): void {
  for (const f of readdirSync(dir)) if (/^launch-.*\.txt$/.test(f)) {
    try { if (Date.now() - statSync(join(dir, f)).mtimeMs > 86_400_000) rmSync(join(dir, f)); } catch { /* 다른 명령이 먼저 지웠다 */ }
  }
}

/** 30일 동안 아무도 쓰지 않아 만들지 않은 것 */
const INSTEAD: Record<string, string> = {
  linear: 'Linear 는 웹에서 여십시오',
  jira: 'Jira 는 Atlassian MCP 도구를 쓰십시오',
  gmail: 'Gmail 은 웹에서 여십시오',
  slack: '슬랙은 종료됐습니다. 사내 메신저 Buzz 를 쓰십시오',
  emulator: 'iOS 시뮬레이터는 xcrun simctl, 안드로이드는 adb 를 쓰십시오',
  host: '이 앱은 이 맥에서만 띄웁니다. 다른 기계는 ssh 로 들어가십시오',
  vm: '이 앱은 이 맥에서만 띄웁니다. 다른 기계는 ssh 로 들어가십시오',
  account: '사용량 조회와 계정 자동 전환은 은석님이 끄셨습니다(2026-12-25). 사용량은 세션 아래 상태 줄에 나오는 것만 봅니다',
  serve: '앱은 orca open 으로 켭니다',
  plugin: '이 앱에는 플러그인이 없습니다',
  bot: '봇을 만들고 고치는 일은 앱의 봇 자리에서 합니다. 말은 orca orchestration send --to bot:<이름> 으로 겁니다',
  project: '저장소는 orca repo list, 작업 폴더는 orca worktree list 로 보십시오',
  diff: 'git diff 를 쓰십시오',
};
export function missing(argv: string[], known: string[]): string {
  const [group, sub = ''] = argv, name = [group, sub.startsWith('-') ? '' : sub].filter(Boolean).join(' ');
  if (Object.hasOwn(INSTEAD, group)) return `ADE 에는 '${name}' 이 없습니다. ${INSTEAD[group]}.`;
  const near = known.filter((k) => k.split(' ')[0] === group);
  return `ADE 에는 '${name}' 이 없습니다. ${near.length ? `${group} 에서 되는 것: ${near.map((k) => k.split(' ')[1]).join(', ')}` : '되는 명령은 orca --help 로 보십시오'}.`;
}

export function miscCommands(k: Kit): Commands {
  const { room, mail, crew } = k;
  const kind = (t: DeskTerm) => (t.sid ? 'claude' : room.row(t.id)?.state === 'program' ? crew.lastAt(t.id)?.agent : undefined);
  /** 대화 번호나 터미널 번호로 */
  const agent = async (id: string) => {
    const v = mail.find(id)?.to_h ?? id.replace(/^orca_session_id:/, ''), live = await mail.live(), t = HANDLE.test(v) ? live.get(v) : [...live.values()].find((x) => x.sid === v), d = HANDLE.test(v) ? crew.lastAt(v) : undefined;
    if (!t && HANDLE.test(v) && !d) throw notOurs(v);
    return { t, sid: t?.sid ?? d?.sid ?? (HANDLE.test(v) ? '' : v), term: t?.id ?? v, folder: t?.folder ?? d?.folder ?? '', agent: t ? kind(t) ?? 'claude' : d?.agent ?? 'claude' };
  };

  return {
    status: {
      use: `[--json]`, flags: [],
      run: async (c) => {
        const app = { running: true, pid: process.pid, desktopWindowStatus: 'unknown' }, rt = { state: 'ready', reachable: true, connectionState: 'connected', runtimeId: runtime, appVersion: 'ade', capabilities: ['orchestration', 'terminal', 'worktree', 'automations', 'agent', 'search'] };
        return wrap(c.flags, { target: { kind: 'local' }, app, runtime: rt, graph: { state: 'ready' } }, `appRunning: true\npid: ${app.pid}\ndesktopWindowStatus: ${app.desktopWindowStatus}\nruntimeState: ready\nruntimeReachable: true\nruntimeConnectionState: connected\nruntimeId: ${runtime}\ngraphState: ready`);
      },
    },

    'agent installed': {
      use: `[--json]`, flags: [],
      run: async (c) => {
        const agents = (Object.keys(AGENTS) as Agent[]).filter(installed).map((id) => ({ id, name: AGENTS[id], default: id === 'claude' }));
        return wrap(c.flags, { agents }, agents.map((a) => `${a.id.padEnd(20)} ${a.name}`).join('\n') || '깔린 것이 없습니다.');
      },
    },
    'agent list': {
      use: `[--worktree <고르개>] [--state <working|blocked|waiting|done>] [--json]`, flags: ['worktree', 'state'],
      run: async (c) => {
        const only = str(c.flags, 'worktree'), at = only && await folderOf(k, only, c.cwd), want = c.flags.state === undefined ? '' : one(c.flags, 'state', ['working', 'blocked', 'waiting', 'done'] as const, 'done'), live = [...(await mail.live()).values()], all = await trees(live.map((t) => t.folder));
        const agents = live.filter(kind).flatMap((t) => {
          const r = room.row(t.id), w = all.filter((x) => t.folder === x.path || t.folder.startsWith(`${x.path}/`)).sort((a, b) => b.path.length - a.path.length)[0], state = stateOf(r?.state, r?.asks);
          return (at && at !== t.folder && at !== w?.path) || (want && want !== state) ? [] : [{ orcaSessionId: t.sid && `orca_session_id:${t.sid}`, kind: 'terminal', agent: kind(t)!, state, worktreeId: w?.id ?? null, workspace: w?.name ?? basename(t.folder), repo: w?.repo.name, hostId: 'local', paneKey: t.id, title: t.title, lastAssistantMessage: r?.line || null, updatedAt: t.out }];
        });
        return wrap(c.flags, { agents, truncated: false, hostScope: { hostIds: ['local'], omittedHostIds: [] } }, agents.map((a) => `${a.repo ? `${a.repo} › ` : ''}${clean(a.workspace)} · ${a.agent} ${a.kind} · ${a.state}\n  id: ${a.orcaSessionId ?? a.paneKey}\n  title: ${clean(a.title)}\n`).join('\n') || '열린 세션이 없습니다.');
      },
    },
    'agent launch': {
      once: true,
      use: `--agent <claude|codex|antigravity> [--worktree <고르개>] [--prompt <글> | --prompt-file <경로>] [--model <모델>] [--effort <강도>] [--title <이름>] [--focus] [--json]
  새 터미널에 세션을 띄웁니다. 결과를 돌려받아야 하는 일이면 orchestration worker-start 를 쓰십시오.`,
      flags: ['agent', 'worktree', 'prompt', 'prompt-file', 'model', 'effort', 'title', 'focus', 'surface'],
      run: async (c) => {
        const f = c.flags, a = one(f, 'agent', Object.keys(AGENTS) as Agent[], 'claude'), prompt = text(c, 'prompt'), folder = await folderOf(k, str(f, 'worktree'), c.cwd);
        if (f.surface === 'chat') throw bad('이 앱은 터미널로만 띄웁니다.');
        if (!installed(a)) throw new Fail('agent_not_installed', `이 맥에 ${AGENTS[a]} 명령이 없습니다. 깔린 것은 orca agent installed 로 봅니다.`);
        const file = prompt.trim() ? join(stateDir('crew'), `launch-${randomUUID()}.txt`) : '';
        let cmd: string;
        try { cmd = line(a, { model: str(f, 'model'), effort: str(f, 'effort'), many: true }, file); } catch (e) { throw bad((e as Error).message); }
        // 터미널 밖에서 불러도 은석님이 치신 말로 읽히면 안 된다
        sweep(stateDir('crew'));
        if (file) writeFileSync(file, `${relay(c.from || '(터미널 밖)').replace('(터미널 밖)', '(터미널-밖)')}\n${prompt}`, { mode: 0o600 });
        const title = clean(str(f, 'title') ?? '').trim(), id = await room.open({ folder, title, line: cmd, agent: true });
        crew.opened(id, c.from);
        if (f.focus) room.tell('세션을 띄웠습니다', folder, `/s/${id}`);
        for (let i = 0; i < 80 && !c.signal.aborted && ['starting', 'shell', undefined].includes(room.row(id)?.state); i++) await sleep(250);
        const t = (await mail.live()).get(id);
        if (!t) throw new Fail('launch_failed', '띄웠지만 바로 닫혔습니다.');
        return wrap(f, { outcome: { kind: 'terminal' }, agent: a, terminal: { handle: id, title: t.title, tabId: t.tab }, orcaSessionId: t.sid && `orca_session_id:${t.sid}`, worktreePath: folder }, `Launched ${a} in ${id}${t.sid ? ` (orca_session_id:${t.sid})` : ''}`);
      },
    },
    'agent show': {
      use: `<대화 번호 | term_…> [--json]`, flags: ['id'], pos: 'id',
      run: async (c) => {
        const id = need(c.flags, 'id'), a = await agent(id), r = a.t && room.row(a.t.id);
        const v = { orcaSessionId: a.sid ? `orca_session_id:${a.sid}` : null, kind: 'terminal', agent: a.agent, state: a.t ? stateOf(r?.state, r?.asks) : 'done', open: !!a.t, terminals: a.t ? [a.t.id] : [], title: a.t?.title ?? null, path: a.folder || null, lastAssistantMessage: r?.line || null };
        return wrap(c.flags, { agent: v }, Object.entries(v).map(([x, y]) => `${x}: ${clean(Array.isArray(y) ? y.join(', ') : String(y ?? 'none'))}`).join('\n'));
      },
    },
    'agent send': {
      once: true,
      use: `<대화 번호 | term_…> <글> [--json]\n  그 세션에 편지를 보냅니다. 돌려받은 번호를 agent wait 에 주면 그 세션이 쉴 때까지 기다립니다.`, flags: ['id', 'text', 'now'], pos: 'id', pos2: 'text',
      run: async (c) => {
        const id = need(c.flags, 'id'), a = await agent(id), words = need(c.flags, 'text'), from = sender(c);
        if (c.flags.now) throw bad('하던 일에 끼어드는 것(--now)은 받지 않습니다. 편지는 그 세션이 쉴 때 닿습니다.');
        if (!a.t) throw new Fail('agent_not_found', `열려 있는 세션이 아닙니다: ${id}`);
        const why = await mail.held(a.t.id), m = mail.add({ from, to: a.t.id, subject: words.trim().split('\n')[0].slice(0, 120), body: words, type: 'status', priority: 'normal' });
        const warnings = why ? [`보관했습니다. 지금은 알림을 넣을 수 없습니다(${why}). 괜찮아지면 알립니다.`] : [];
        return wrap(c.flags, { accepted: true, requestId: m.id, ...(warnings.length ? { warnings } : {}) }, [`Accepted: ${m.id}`, ...warnings].join('\n'));
      },
    },
    'agent read': {
      use: `<대화 번호 | term_…> [--limit <n>] [--json]\n  최근 말을 n 마디(기본 20, 많게는 100) 보여 줍니다. 닫힌 세션도 대화 번호로 읽습니다.`, flags: ['id', 'limit'], pos: 'id',
      run: async (c) => {
        const id = need(c.flags, 'id'), a = await agent(id), t = await talk(k, a, Math.min(count(c.flags, 'limit', 20), 100));
        if (!a.t && t.source === 'terminal') throw new Fail('agent_not_found', `그런 대화가 없습니다: ${id}`);
        return wrap(c.flags, { id, orcaSessionId: a.sid ? `orca_session_id:${a.sid}` : null, agent: a.agent, state: a.t ? stateOf(room.row(a.t.id)?.state, room.row(a.t.id)?.asks) : 'done', source: t.source, messages: t.transcript.messages, limited: t.transcript.limited }, talkText(t));
      },
    },
    'agent wait': {
      use: `<대화 번호 | term_… | agent send 가 준 번호> [--timeout <초>] [--json]\n  그 세션이 하던 일을 마치고 쉴 때까지 기다립니다(기본 60초, 길게는 600초). 0 은 마침, 2 는 시간 초과, 1 은 그 밖입니다.`, flags: ['id', 'request-id', 'timeout'], pos: 'id',
      run: async (c) => {
        const id = str(c.flags, 'request-id') ?? need(c.flags, 'id'), a = await agent(id), end = Date.now() + Math.min(count(c.flags, 'timeout', 60), 600) * 1000;
        if (!a.t) throw new Fail('agent_not_found', `열려 있는 세션이 아닙니다: ${id}`);
        const status = await waiting(c, k, end - Date.now(), async () => {
          for (let calm = 0; ; await sleep(300)) {
            const now = (await mail.live()).get(a.t!.id), s = now && room.row(now.id)?.state;
            if (!now && await room.sure()) return 'closed';
            if (s === 'window') return 'blocked';
            const quiet = s === 'program' ? Date.now() - now!.out > 3000 : ['idle', 'background', 'shell', 'ended'].includes(s ?? '');
            if (!quiet) calm = 0; else if (!calm) calm = Date.now(); else if (Date.now() - calm > 1000) return 'done';
            if (Date.now() > end || c.signal.aborted) return 'timed_out';
          }
        });
        return { ...wrap(c.flags, { id, status }, `status: ${status}`), code: status === 'done' ? 0 : status === 'timed_out' ? 2 : 1 };
      },
    },

    search: {
      use: `<찾을 말> [--limit <n>] [--since <날짜>] [--path <폴더>] [--agent claude] [--json]
  Claude 대화 기록에서 그 글이 그대로 나온 세션을 최근 것부터 찾습니다. 도구 결과에만 나온 것은 빼고, 25초까지 찾습니다. 여러 낱말은 따옴표로 묶으십시오.`,
      flags: ['query', 'limit', 'since', 'path', 'agent', 'scope', 'sort', 'fresh'], pos: 'query',
      run: async (c) => {
        const q = need(c.flags, 'query').trim(), since = str(c.flags, 'since') ? Date.parse(need(c.flags, 'since')) : undefined, path = str(c.flags, 'path');
        if (q.length < 2) throw bad('두 글자 이상 적으십시오.');
        if (since !== undefined && Number.isNaN(since)) throw bad('--since 는 2026-12-01 같은 날짜여야 합니다.');
        if (c.flags.agent !== undefined && c.flags.agent !== 'claude') throw bad('Claude 의 기록만 찾습니다.');
        const { hits, whole } = await search(q, { limit: Math.min(count(c.flags, 'limit', 20), 100), since, path: path && resolve(c.cwd, path) });
        const rows = hits.map((h) => ({ orcaSessionId: `orca_session_id:${h.sid}`, agent: 'claude', cwd: h.cwd, path: h.path, role: h.role, timestamp: h.at, snippet: h.snippet }));
        return wrap(c.flags, { kind: 'results', hits: rows, complete: whole }, [...rows.map((h) => `${h.orcaSessionId}  ${new Date(h.timestamp).toISOString()}  ${h.cwd}\n  [${h.role}] ${clean(h.snippet)}`), ...(rows.length ? [] : ['나온 곳이 없습니다.']), ...(whole ? [] : ['더 있을 수 있습니다. --limit 을 늘리거나 --since, --path 로 좁히십시오.'])].join('\n'));
      },
    },

    'repo list': {
      use: `[--json]`, flags: ['limit'],
      run: async (c) => { const all = (await repos([...await folders(k), c.cwd])).map((r) => ({ id: r.id, path: r.path, displayName: r.name, kind: 'git' })); return wrap(c.flags, { repos: all }, all.map((r) => `${r.id}  ${r.displayName}  ${r.path}`).join('\n') || '저장소가 없습니다.'); },
    },

    'file open': {
      use: `<경로> [--json]\n  맥의 기본 앱으로 엽니다. 폴더는 Finder 로 엽니다. 열면 실행되는 파일은 열지 않습니다.`, flags: ['path', 'line', 'column', 'worktree', 'focus'], pos: 'path',
      run: async (c) => {
        const path = resolve(c.cwd, need(c.flags, 'path'));
        let real, st;
        try { real = realpathSync(path); st = statSync(real); } catch { throw new Fail('file_not_found', `없는 파일입니다: ${path}`); }
        // 링크는 가리키는 것을 보고, 연 것도 그것이어야 한다. 이름 끝의 점과 빈칸은 확장자를 숨긴다
        if (RUNS.has(extname(real.replace(/[. ]+$/, '')).toLowerCase()) || (st.isFile() && st.mode & 0o111)) throw new Fail('not_openable', `열면 실행될 수 있는 것이라 열지 않았습니다: ${path}`);
        await sys.run('/usr/bin/open', [real]);
        return wrap(c.flags, { opened: true, path }, `열었습니다: ${path}`);
      },
    },
  };
}

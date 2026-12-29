// orchestration 가운데 지휘: 묶음(run)·할 일(task)·워커·결정문(gate)
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { AGENTS, type Agent } from '../agents.ts';
import { TASK, type Dispatch, type Run, type Task } from '../crew.ts';
import { clean } from '../mail.ts';
import { transcriptOf } from '../sources.ts';
import { last } from '../past.ts';
import { create, repoOf, treeAt } from '../trees.ts';
import { bad, caller, count, Fail, lean, lines, need, one, plain, str, text, type Call, type Commands, type Kit } from './args.ts';
import { folderOf } from './terminal.ts';
import { repoBy } from './worktree.ts';

/** 한 세션의 최근 말. 기록이 없거나 다른 프로그램이면 화면을 준다 */
export async function talk(k: Kit, o: { term: string; sid: string; folder: string; agent: string }, limit: number) {
  const path = o.sid && await transcriptOf(o.sid, o.folder).catch(() => null);
  if (path) {
    const { said, more } = await last(path, limit);
    return { source: 'transcript', provider: o.agent, transcript: { messages: said.map((s, i) => ({ id: `${o.sid}:${i}`, timestamp: s.at, source: 'transcript', role: s.role, blocks: [{ type: 'text', text: s.text }] })), nextCursor: null, limited: more, returnedMessageCount: said.length }, fallbackReason: null };
  }
  const screen = (await k.mail.live()).has(o.term) ? await k.room.text(o.term, 60) : '';
  return { source: 'terminal', provider: o.agent, transcript: { messages: screen.trim() ? [{ id: `${o.term}:screen`, timestamp: Date.now(), source: 'terminal', role: 'assistant' as const, blocks: [{ type: 'text', text: screen }] }] : [], nextCursor: null, limited: false, returnedMessageCount: screen.trim() ? 1 : 0 }, fallbackReason: o.agent === 'claude' ? '아직 적힌 대화 기록이 없습니다' : `${AGENTS[o.agent as Agent] ?? o.agent} 의 기록은 읽지 않고 화면만 보여 드립니다` };
}
export const talkText = (t: Awaited<ReturnType<typeof talk>>) => [...(t.fallbackReason ? [`# ${t.fallbackReason}`] : []), ...t.transcript.messages.map((m) => `[${m.role}] ${clean(m.blocks[0].text)}`)].join('\n\n') || '아직 말이 없습니다.';

export function crewCommands(k: Kit): Commands {
  const { room, mail, crew } = k;
  /** 읽을 묶음: 적은 것, 지금 쥔 것, 워커면 자기에게 일을 맡긴 것 */
  const read = (c: Call): Run => {
    const at = str(c.flags, 'run');
    if (at) return crew.run(at);
    const me = str(c.flags, 'from') || c.from, r = crew.current(me), d = crew.workerAt(me);
    if (r ?? d) return r ?? crew.run(d!.run_id);
    throw new Fail('run_required', '지금 쥔 묶음이 없습니다. --run <run_…> 을 적거나 run-create 로 만드십시오.');
  };
  /** 바꿀 묶음 */
  const held = async (c: Call): Promise<{ me: string; run: Run }> => {
    const me = await caller(k, c), at = str(c.flags, 'run');
    if (at) return { me, run: crew.mine(me, at) };
    const run = crew.current(me);
    if (!run) throw new Fail('run_required', '지금 쥔 묶음이 없습니다. run-create 로 먼저 만드십시오.');
    return { me, run };
  };
  const tasked = async (c: Call, key = 'id'): Promise<Task> => { const me = await caller(k, c), t = crew.task(need(c.flags, key)); crew.mine(me, t.run_id); return t; };
  const mine = async (c: Call): Promise<Dispatch> => { const me = await caller(k, c), d = crew.dispatch(need(c.flags, 'dispatch')); crew.mine(me, d.run_id); return d; };

  const taskView = (t: Task) => { const d = crew.dispatchOf(t.id); return lean({ id: t.id, status: t.status, title: clean(t.title), deps: (JSON.parse(t.deps) as string[]).length ? JSON.parse(t.deps) as string[] : undefined, parentId: t.parent_id, dispatchId: d?.id, assignee: d?.term, note: t.note }); };
  const alive = async (d: Dispatch) => {
    const on = !!d.term && (await mail.live()).has(d.term), r = on ? room.row(d.term) : undefined, active = d.state === 'ready' || d.state === 'starting';
    // Codex 와 Antigravity 는 처음 여는 폴더에서 믿을지 묻고 멈춘다. 상태 신호가 없어 화면으로만 안다
    const trust = active && on && d.agent !== 'claude' && /\btrust\b[^?]{0,80}\?/i.test(await room.text(d.term, 40));
    return {
      terminalState: d.released_at ? 'released' : on ? (active ? 'active' : d.keep_open ? 'retained' : 'reusable') : 'closed',
      liveness: !on ? 'exited' : r && ['cut', 'ended', 'lost'].includes(r.state) ? 'exited' : 'live',
      activity: r ? r.state === 'window' ? 'waiting' : r.state === 'working' || r.state === 'background' ? 'working' : 'idle' : undefined,
      human: trust ? '이 폴더를 믿을지 묻는 창이 떠 있습니다' : active && (r?.state === 'window' || r?.asks) ? clean(r.line) || '은석님의 답을 기다리고 있습니다' : undefined,
    };
  };
  const row = async (d: Dispatch) => { const a = await alive(d); return lean({ dispatchId: d.id, taskId: d.task_id, state: d.state, outcome: d.report ? d.state : undefined, liveness: a.liveness, activity: a.activity, agent: d.agent, terminal: d.term, terminalState: a.terminalState, workspace: d.folder, host: 'local', waitingOnHuman: a.human }); };
  const next = (d: Dispatch, a: Awaited<ReturnType<typeof alive>>) => {
    if (d.state === 'ready' && a.human) return '워커의 칸에 은석님이 답하셔야 이어집니다. 은석님께 알리십시오.';
    if (d.state === 'ready') return '차례를 끝내십시오. 보고나 물음이 오면 알림이 옵니다.';
    if (d.state === 'failed' || d.state === 'stopped') return d.report ? undefined : `orca orchestration worker-start --task ${d.task_id} --retry-of ${d.id}`;
    return a.terminalState === 'reusable' ? `orca orchestration worker-release --dispatch ${d.id}` : undefined;
  };
  const show = async (d: Dispatch) => {
    const a = await alive(d), rep = d.report ? mail.find(d.report) : undefined;
    return lean({ dispatchId: d.id, taskId: d.task_id, runId: d.run_id, state: d.state, stage: d.state === 'starting' ? 'launching' : d.state === 'ready' ? 'running' : 'settled', liveness: a.liveness, activity: a.activity, agent: d.agent, model: d.model, effort: d.effort, terminal: d.term, terminalState: a.terminalState, workspace: d.folder, keptOpen: !!d.keep_open, lastReport: rep && { messageId: rep.id, subject: clean(rep.subject), body: clean(rep.body) }, waitingOnHuman: a.human, lastError: d.error, next: next(d, a) });
  };

  return {
    'orchestration run-create': {
      once: true,
      use: `--objective <글> [--from <term_…>] [--json]`, flags: ['objective', 'from', 'spec'],
      run: async (c) => { const r = crew.runCreate(await caller(k, c), clean(need(c.flags, 'objective')).slice(0, 500)); return plain(c.flags, { runId: r.id, objective: r.objective, next: 'orca orchestration worker-start --spec-file <파일> --worktree current' }); },
    },
    'orchestration run-use': {
      use: `<run_…> [--from <term_…>] [--json]\n  다른 세션이 지휘하던 묶음을 이어받습니다. 그 세션이 아직 열려 있으면 거절합니다.`, flags: ['run', 'id', 'from'], pos: 'run',
      run: async (c) => { const r = await crew.runUse(await caller(k, c), str(c.flags, 'id') ?? need(c.flags, 'run')); return plain(c.flags, { runId: r.id, objective: r.objective }); },
    },
    'orchestration run-current': {
      use: `[--from <term_…>] [--json]`, flags: ['from'],
      run: async (c) => { const r = read(c); return plain(c.flags, { runId: r.id, objective: r.objective }); },
    },
    'orchestration run-list': {
      use: `[--limit <n>] [--json]`, flags: ['limit', 'cursor'],
      run: async (c) => { const runs = crew.runs(count(c.flags, 'limit', 50)).map((r) => ({ id: r.id, objective: r.objective })); return lines(c.flags, { runs }, runs, '묶음이 없습니다.'); },
    },
    'orchestration run-show': {
      use: `[<run_…>] [--json]`, flags: ['run', 'id'], pos: 'run',
      run: async (c) => {
        const r = c.flags.id ? crew.run(need(c.flags, 'id')) : read(c), ts = crew.tasks(r.id), boss = await crew.atHelm(r.id);
        return plain(c.flags, lean({ runId: r.id, objective: r.objective, coordinator: boss, tasks: Object.fromEntries(TASK.flatMap((s) => { const n = ts.filter((t) => t.status === s).length; return n ? [[s, n]] : []; })), activeWorkers: crew.dispatches(r.id).filter((d) => d.state === 'ready' || d.state === 'starting').length }));
      },
    },

    'orchestration task-create': {
      once: true,
      use: `(--spec <글> | --spec-file <경로>) [--task-title <글>] [--deps <task_…,…>] [--parent <task_…>] [--run <run_…>] [--json]`,
      flags: ['spec', 'spec-file', 'task-title', 'title', 'display-name', 'deps', 'parent', 'run', 'from'],
      run: async (c) => {
        const { run } = await held(c), f = c.flags, spec = text(c, 'spec');
        if (!spec.trim()) throw bad('--spec 이나 --spec-file 이 필요합니다.');
        let deps = str(f, 'deps')?.split(',').map((x) => x.trim()).filter(Boolean);
        if (f.deps && /^\s*\[/.test(String(f.deps))) try { deps = JSON.parse(String(f.deps)) as string[]; } catch { throw bad('--deps 를 읽을 수 없습니다. 쉼표로 나눠 적으십시오.'); }
        const t = crew.taskCreate(run.id, { spec, title: clean(str(f, 'task-title') ?? str(f, 'title') ?? ''), deps, parent: str(f, 'parent') });
        return plain(f, { taskId: t.id, status: t.status });
      },
    },
    'orchestration task-list': {
      use: `[--run <run_…>] [--status <상태>] [--ready] [--full] [--json]`, flags: ['run', 'status', 'ready', 'from', 'limit', 'cursor'],
      run: async (c) => {
        const r = read(c), want = c.flags.ready ? 'ready' : c.flags.status !== undefined ? one(c.flags, 'status', TASK, 'ready') : '', ts = crew.tasks(r.id).filter((t) => !want || t.status === want);
        const tasks = c.flags.full ? ts.map((t) => ({ ...taskView(t), spec: t.spec, result: t.result, createdAt: t.created_at, updatedAt: t.updated_at })) : ts.map(taskView);
        return plain(c.flags, { tasks, runId: r.id }, [`runId=${r.id}`, ...(ts.length ? tasks.map((t) => Object.entries(t).map(([a, v]) => `${a}=${a === 'title' ? JSON.stringify(v) : Array.isArray(v) ? v.join(',') : typeof v === 'string' && /\s/.test(v) ? JSON.stringify(v) : v}`).join(' ')) : ['할 일이 없습니다.'])].join('\n'));
      },
    },
    'orchestration task-update': {
      once: true,
      use: `[--id <task_…>] (--status <${TASK.filter((s) => s !== 'dispatched').join('|')}> | --note <글> | --note-file <경로>) [--json]
  워커는 --id 없이 자기 할 일에 --note 만 적습니다. 상태는 그 묶음을 지휘하는 세션만 바꿉니다.`,
      flags: ['id', 'status', 'note', 'note-file', 'from', 'run', 'result'],
      run: async (c) => {
        const me = await caller(k, c), d = crew.workerAt(me), f = c.flags, note = clean(text(c, 'note')).slice(0, 2000), status = f.status === undefined ? undefined : one(f, 'status', TASK, 'ready'), tid = str(f, 'id') ?? d?.task_id;
        if (!tid) throw bad('--id 가 필요합니다.');
        if (!note && !status) throw bad('--status 나 --note 가 필요합니다.');
        const t = crew.task(tid);
        if (status || t.id !== d?.task_id) crew.mine(me, t.run_id);
        if (note) crew.taskNote(t.id, note);
        const now = status ? crew.taskStatus(t.id, status) : crew.task(t.id);
        return plain(f, lean({ taskId: now.id, status: now.status, note: now.note, updatedAt: now.updated_at }));
      },
    },

    'orchestration worker-start': {
      once: true,
      use: `(--task <task_…> | --spec <글> | --spec-file <경로>) --worktree <current|new-child|고르개> [--agent <claude|codex|antigravity>] [--model <모델>] [--effort <강도>] [--task-title <글>] [--name <새 작업 폴더 이름>] [--run <run_…>] [--retry-of <ctx_…>] [--keep-open] [--json]
  새 터미널에 워커를 띄우고 할 일을 건넵니다. 묶음이 없으면 새로 만듭니다. 한 묶음에서 여덟까지 함께 돌고, 워커가 또 워커를 띄우는 것은 네 단계까지입니다.
  새 폴더(new-child)는 ~/orca/workspaces 아래에 만듭니다. 끝난 워커의 칸은 저절로 닫히지 않으니 worker-release 로 닫으십시오.`,
      flags: ['task', 'spec', 'spec-file', 'worktree', 'agent', 'model', 'effort', 'task-title', 'title', 'display-name', 'name', 'run', 'retry-of', 'parent', 'keep-open', 'from', 'base-branch', 'comment', 'repo'],
      run: async (c) => {
        const f = c.flags, me = await caller(k, c), spec = text(c, 'spec'), at = str(f, 'worktree') ?? 'current', here = (await mail.live()).get(me)!.folder;
        if (!!str(f, 'task') === !!spec.trim()) throw bad('--task 와 --spec(-file) 중 하나를 쓰십시오.');
        if (f['retry-of'] && !f.task) throw bad('--retry-of 는 --task 와 함께 쓰십시오.');
        const agent = one(f, 'agent', Object.keys(AGENTS) as Agent[], 'claude'), title = clean(str(f, 'task-title') ?? str(f, 'title') ?? str(f, 'display-name') ?? (f.name && at !== 'new-child' ? String(f.name) : '')).trim();
        // 부른 세션이 cd 로 옮겨 다녀도 그 자리에서 띄운다
        const base = str(f, 'from') && f.from !== c.from ? here : c.cwd || here, child = at === 'new-child';
        let place: () => Promise<string>;
        if (child) {
          const repo = f.repo ? await repoBy(k, str(f, 'repo'), base) : await repoOf(base), parent = await treeAt(base);
          if (!repo) throw new Fail('repo_not_found', `git 저장소가 아니라 새 작업 폴더를 만들 수 없습니다: ${base}`);
          const from = parent?.repo.id === repo.id ? parent : undefined;
          // 작업 폴더에서 부르면 하던 데서 갈라져 나온다
          place = async () => (await create(repo, { name: str(f, 'name') ?? `worker-${randomUUID().slice(0, 6)}`, base: str(f, 'base-branch') ?? (from && !from.main ? from.head : undefined), comment: str(f, 'comment') ?? title, parent: from?.id })).path;
        } else { const folder = await folderOf(k, at, base); place = async () => folder; }
        const r = await crew.start({ from: me, run: str(f, 'run'), task: str(f, 'task'), spec: spec || undefined, title, parent: str(f, 'parent'), agent, model: str(f, 'model') ?? '', effort: str(f, 'effort') ?? '', place, child, keep: !!f['keep-open'], retry: str(f, 'retry-of') });
        // 뜨는 데 몇 초 걸린다. 확인창에 막혔으면 그것까지 알려 준다
        const up = () => { const s = room.row(r.d.term)?.state; return s && !['starting', 'shell'].includes(s); }, slow = agent !== 'claude';
        for (let i = 0; i < 80 && r.d.state === 'ready' && !up() && !c.signal.aborted; i++) await sleep(250);
        if (slow && r.d.state === 'ready') await sleep(3000);
        const d = crew.dispatch(r.d.id), a = await alive(d), failed = d.state === 'failed';
        const result = lean({ dispatchId: d.id, taskId: d.task_id, runId: d.run_id, runCreated: r.made, state: d.state, agent: d.agent, model: d.model, effort: d.effort, terminal: d.term, workspace: d.folder, keptOpen: !!d.keep_open, failedStage: failed ? 'launch' : undefined, lastError: d.error, waitingOnHuman: a.human, next: next(d, a) });
        return { ...plain(f, result), ...(failed ? { code: 1, fail: { code: 'start_failed', message: d.error! } } : {}) };
      },
    },
    'orchestration worker-list': {
      use: `[--run <run_…>] [--all] [--state <상태>] [--limit <n>] [--json]\n  묶음을 적지 않으면 지금 쥔 묶음, 쥔 것이 없거나 --all 이면 모든 묶음의 워커를 보여 줍니다.`, flags: ['run', 'all', 'state', 'limit', 'cursor', 'from'],
      run: async (c) => {
        const f = c.flags, me = str(f, 'from') || c.from, r = f.all ? undefined : f.run ? crew.run(need(f, 'run')) : crew.current(me), limit = count(f, 'limit', 100);
        const all = crew.dispatches(r?.id).filter((d) => !f.state || d.state === f.state), workers = await Promise.all(all.slice(0, limit).map(row)), scope = lean({ source: f.run ? 'explicit' : r ? 'current' : 'all', runId: r?.id });
        return plain(f, { workers, scope, ...(all.length > limit ? { warnings: [`${all.length}개 가운데 최근 ${limit}개입니다`] } : {}) }, [`scope.source=${scope.source}`, ...(workers.length ? workers.map((w) => Object.entries(w).map(([a, v]) => `${a}=${/\s/.test(String(v)) ? JSON.stringify(v) : v}`).join(' ')) : ['워커가 없습니다.'])].join('\n'));
      },
    },
    'orchestration worker-show': {
      use: `--dispatch <ctx_…> [--json]`, flags: ['dispatch', 'from'], pos: 'dispatch',
      run: async (c) => plain(c.flags, await show(crew.dispatch(need(c.flags, 'dispatch')))),
    },
    'orchestration worker-read': {
      use: `--dispatch <ctx_…> [--limit <n>] [--json]\n  워커가 한 말을 최근 것부터 n 마디 보여 줍니다(기본 20). 터미널이 닫힌 뒤에도 됩니다.`, flags: ['dispatch', 'limit', 'from', 'cursor', 'source'], pos: 'dispatch',
      run: async (c) => {
        const d = crew.dispatch(need(c.flags, 'dispatch')), a = await alive(d), sid = (await mail.live()).get(d.term)?.sid ?? d.sid ?? '', t = await talk(k, { term: d.term, sid, folder: d.folder, agent: d.agent }, Math.min(count(c.flags, 'limit', 20), 200));
        return plain(c.flags, { dispatchId: d.id, ...t, status: { worker: d.state, terminal: a.terminalState, liveness: a.liveness }, warnings: [], archived: a.liveness === 'exited' }, talkText(t));
      },
    },
    'orchestration worker-stop': {
      use: `--dispatch <ctx_…> [--json]\n  일하는 중인 워커의 터미널을 닫고 할 일을 blocked 로 둡니다. 은석님이 직접 글을 치신 칸은 닫지 않습니다.`, flags: ['dispatch', 'from', 'reason'], pos: 'dispatch',
      run: async (c) => { const d = await crew.stop((await mine(c)).id, c.signal); return plain(c.flags, { dispatchId: d.id, taskId: d.task_id, state: d.state, processAction: 'closed', next: `orca orchestration worker-start --task ${d.task_id} --retry-of ${d.id}` }); },
    },
    'orchestration worker-release': {
      use: `--dispatch <ctx_…> [--json]\n  끝난 워커의 터미널을 닫습니다. 은석님이 이어 쓰시거나 아직 도는 것이 있으면 남겨 두고 retained 로 답합니다.`, flags: ['dispatch', 'from'], pos: 'dispatch',
      run: async (c) => { const d = await mine(c), r = await crew.release(d.id, c.signal); return plain(c.flags, { dispatchId: d.id, ...r, processAction: r.state === 'released' ? 'closed' : 'none' }); },
    },
    'orchestration worker-abandon': {
      use: `--dispatch <ctx_…> [--json]\n  맡긴 것을 거둡니다. 세션은 그대로 둡니다.`, flags: ['dispatch', 'from', 'reason'], pos: 'dispatch',
      run: async (c) => { const d = crew.abandon((await mine(c)).id); return plain(c.flags, { dispatchId: d.id, taskId: d.task_id, state: d.state, processAction: 'none' }); },
    },
    'orchestration worker-keep-open': {
      use: `--dispatch <ctx_…> [--json]\n  끝난 뒤에도 칸을 남겨 두겠다고 적습니다.`, flags: ['dispatch', 'from'], pos: 'dispatch',
      run: async (c) => { const d = crew.keepOpen((await mine(c)).id); return plain(c.flags, { dispatchId: d.id, keptOpen: true }); },
    },

    'orchestration dispatch-show': {
      use: `(--task <task_…> | --dispatch <ctx_…>) [--preamble] [--json]`, flags: ['task', 'dispatch', 'preamble', 'from'],
      run: async (c) => {
        const d = c.flags.dispatch ? crew.dispatch(need(c.flags, 'dispatch')) : crew.dispatchOf(crew.task(need(c.flags, 'task')).id), dispatch = d ? { id: d.id, task_id: d.task_id, status: d.state, assignee: d.term } : null, preamble = d && c.flags.preamble ? { preamble: d.brief } : {};
        return plain(c.flags, { dispatch, ...preamble }, dispatch ? `${Object.entries(dispatch).map(([a, v]) => `${a}=${v}`).join(' ')}${d && c.flags.preamble ? `\n${d.brief}` : ''}` : '맡긴 적이 없습니다.');
      },
    },
    'orchestration brief': {
      use: `[--dispatch <ctx_…>] [--json]\n  워커가 자기가 받은 지시를 다시 봅니다.`, flags: ['dispatch', 'from'],
      run: async (c) => {
        const me = str(c.flags, 'from') || c.from, d = c.flags.dispatch ? crew.dispatch(need(c.flags, 'dispatch')) : crew.workerAt(me) ?? crew.lastAt(me);
        if (!d) throw new Fail('dispatch_not_found', '이 터미널에 맡겨진 일이 없습니다.');
        return plain(c.flags, { dispatchId: d.id, taskId: d.task_id, fetchedAt: Date.now(), preamble: d.brief }, d.brief);
      },
    },

    'orchestration gate-create': {
      once: true,
      use: `--task <task_…> --question <글> [--options <쉼표로 나눈 보기>] [--json]\n  정하기 전까지 시작하지 않을 할 일에 겁니다. 은석님이 정하실 것이면 직접 여쭌 뒤 gate-resolve 로 적으십시오.`, flags: ['task', 'question', 'question-file', 'options', 'from', 'run'],
      run: async (c) => {
        const t = await tasked(c, 'task'), q = text(c, 'question').trim();
        if (!q) throw bad('--question 이 필요합니다.');
        const g = crew.gateCreate(t, q, str(c.flags, 'options')?.split(',').map((x) => x.trim()).filter(Boolean) ?? []);
        return plain(c.flags, { gateId: g.id, taskId: g.task_id, status: g.status });
      },
    },
    'orchestration gate-resolve': {
      once: true,
      use: `--id <gate_…> --resolution <글> [--json]`, flags: ['id', 'resolution', 'from', 'run'], pos: 'id',
      run: async (c) => { const me = await caller(k, c), g = crew.gate(need(c.flags, 'id')); crew.mine(me, g.run_id); const r = crew.gateResolve(g.id, need(c.flags, 'resolution')); return plain(c.flags, { gateId: r.id, taskId: r.task_id, status: r.status, resolution: r.resolution }); },
    },
    'orchestration gate-list': {
      use: `[--run <run_…>] [--task <task_…>] [--status <pending|resolved>] [--json]`, flags: ['run', 'task', 'status', 'from'],
      run: async (c) => {
        const r = c.flags.task ? crew.run(crew.task(need(c.flags, 'task')).run_id) : read(c), gates = crew.gates(r.id).filter((g) => (!c.flags.task || g.task_id === c.flags.task) && (!c.flags.status || g.status === c.flags.status)).map((g) => lean({ id: g.id, taskId: g.task_id, status: g.status, question: clean(g.question), options: (JSON.parse(g.options) as string[]).length ? JSON.parse(g.options) as string[] : undefined, resolution: g.resolution }));
        return lines(c.flags, { gates, runId: r.id }, gates, '결정문이 없습니다.');
      },
    },

    'orchestration request-show': {
      use: `--request <번호> [--json]\n  답을 못 받은 명령이 실제로 됐는지 봅니다. completed 면 됐고, absent 면 닿지 않았거나 실패한 것입니다. pending 이면 하는 중이거나, 하다가 앱이 꺼졌습니다.`, flags: ['request', 'from'], pos: 'request',
      run: async (c) => { const id = need(c.flags, 'request'), r = crew.request(id); return plain(c.flags, lean({ requestId: id, state: !r ? 'absent' : r.keep === null ? 'pending' : 'completed', command: r?.name, at: r?.at })); },
    },

    'orchestration reset': {
      use: `(--all | --tasks | --messages) [--run <run_…>] [--json]\n  지금 쥔 묶음의 기록만 지웁니다. 도는 워커가 있으면 거절합니다.`, flags: ['all', 'tasks', 'messages', 'run', 'from'],
      run: async (c) => {
        const kinds = (['all', 'tasks', 'messages'] as const).filter((x) => c.flags[x]);
        if (kinds.length !== 1) throw bad('--all, --tasks, --messages 중 하나를 쓰십시오.');
        const { run } = await held(c);
        return plain(c.flags, { reset: kinds[0], runId: run.id, removed: crew.reset(run.id, kinds[0]) });
      },
    },
  };
}

// automations: 때맞춰 도는 일 보기·만들기·고치기·지우기·지금 돌리기
import { AGENTS, installed, type Agent } from '../agents.ts';
import { nextAt, tooMany, ZONE, type Auto, type Draft, type Ran } from '../auto.ts';
import { ruleOf, zoneOk } from '../cron.ts';
import { clean } from '../mail.ts';
import { mask } from '../mask.ts';
import { repoOf, treeAt } from '../trees.ts';
import { bad, count, Fail, need, one, str, text, wrap, type Call, type Commands, type Kit } from './args.ts';
import { folderOf } from './terminal.ts';

const iso = (t: number | null) => (t ? new Date(t).toISOString() : '-');
const FLAGS = ['name', 'trigger', 'schedule', 'time', 'day', 'timezone', 'prompt', 'prompt-file', 'provider', 'agent', 'precheck', 'precheck-timeout', 'workspace', 'model', 'effort', 'extra-agent-args', 'enabled', 'disabled', 'reuse-session', 'fresh-session', 'missed-run-grace-minutes', 'workspace-mode', 'repo', 'bot'];
/** 셸에 치는 줄에 붙는다. 명령을 잇거나 바꿔 넣는 글자는 받지 않는다 */
const ARGS = /^(?:[\w.,:/@=+-]+(?: +|$))*$/;

export function automationCommands(k: Kit): Commands {
  const { room } = k, { autos } = room;
  const find = (c: Call): Auto => {
    const id = need(c.flags, 'id'), a = autos.all.find((x) => x.id === id);
    if (!a) throw new Fail('automation_not_found', `그런 자동화가 없습니다: ${id}`);
    return a;
  };
  const face = async (a: Auto) => {
    const at = a.on ? nextAt(a) : null, repo = await repoOf(a.folder).catch(() => null), last = autos.runs(a.id)[0];
    return {
      id: a.id, name: a.name, prompt: a.prompt, precheck: a.check ? { command: a.check, timeoutSeconds: a.wait ?? 30 } : null, agentId: a.agent ?? 'claude',
      runContext: { kind: 'local', projectId: repo?.id ?? null, hostId: 'local', repoId: repo?.id ?? null, path: a.folder }, timezoneExplicit: !!a.tz, projectId: repo?.id ?? null, executionTargetType: 'local', executionTargetId: 'local', schedulerOwner: 'local',
      workspaceMode: 'existing', workspaceId: repo ? `${repo.id}::${a.folder}` : a.folder, baseBranch: null, reuseSession: false, timezone: a.tz ?? ZONE, rrule: a.rule ?? `*/${a.every} * * * *`, dtstart: a.made ?? 0, enabled: a.on, nextRunAt: at === null ? null : Math.max(at, Date.now()),
      missedRunPolicy: 'run_once_within_grace', missedRunGraceMinutes: 720, createdAt: a.made ?? 0, updatedAt: a.edited ?? 0, lastRunAt: last?.last ?? (a.at || null), extraAgentArgs: a.args, launchSetup: { extraAgentArgs: a.args }, ...(a.why ? { lastError: a.why } : {}),
    };
  };
  const asText = (a: Awaited<ReturnType<typeof face>>) => `${a.id}  ${clean(a.name)}  ${a.agentId}  ${a.enabled ? 'enabled' : 'disabled'}\n${a.rrule} (${a.timezone})  next: ${iso(a.nextRunAt)}${a.lastError ? `\n${clean(a.lastError)}` : ''}`;
  const run = (r: Ran, a: Auto) => ({
    id: r.id, automationId: a.id, runNumber: r.n, runContext: { kind: 'local', hostId: 'local', path: a.folder }, title: r.title, scheduledFor: r.at, status: r.status, trigger: r.trigger, workspaceId: a.folder, sessionKind: 'terminal', terminalSessionId: r.term || null,
    precheckResult: r.check ? { ...r.check, error: r.error || null } : null, usage: null, error: r.error || null, startedAt: r.at, dispatchedAt: r.term ? r.at : null, createdAt: r.at, ...(r.times > 1 ? { occurrenceCount: r.times, lastOccurrenceAt: r.last } : {}),
  });
  const runText = (r: ReturnType<typeof run>) => `${r.id}  #${r.runNumber}  ${r.status}  ${r.trigger}  ${iso(r.scheduledFor)}${r.occurrenceCount ? `  x${r.occurrenceCount} (last ${iso(r.lastOccurrenceAt!)})` : ''}${r.terminalSessionId ? `  ${r.terminalSessionId}` : ''}${r.error ? `\n  ${clean(r.error)}` : ''}`;

  /** 인자를 자동 처리의 꼴로. 적은 것만 담는다 */
  const draft = async (c: Call): Promise<Partial<Draft>> => {
    const f = c.flags, d: Partial<Draft> = {}, rule = str(f, 'trigger') ?? str(f, 'schedule');
    if (f.bot) throw bad('--bot 은 받지 않습니다. 봇에 거는 일은 앱의 봇 화면에서 정합니다.');
    if (f['reuse-session']) throw bad('--reuse-session 은 받지 않습니다. 돌 때마다 새 세션을 띄웁니다. 이어 갈 것은 파일에 적게 하십시오.');
    if (f['workspace-mode'] !== undefined && f['workspace-mode'] !== 'existing') throw bad('돌 때마다 작업 폴더를 새로 만들지는 않습니다. 지침에 orca worktree create 를 적으십시오.');
    if (f['missed-run-grace-minutes'] !== undefined) throw bad('--missed-run-grace-minutes 는 받지 않습니다. 맥이 자느라 지나친 때는 12시간 안에 깨면 한 번 합니다.');
    if (rule !== undefined) try { d.rule = ruleOf(rule, str(f, 'time'), str(f, 'day')); } catch (e) { throw bad((e as Error).message); } else if (f.time !== undefined || f.day !== undefined) throw bad('--time 과 --day 는 --trigger 와 함께 쓰십시오.');
    if (f.timezone !== undefined) { d.tz = need(f, 'timezone'); if (!zoneOk(d.tz)) throw bad(`모르는 시간대입니다: ${d.tz}`); }
    if (f.name !== undefined) d.name = clean(need(f, 'name')).replace(/\s+/g, ' ').trim().slice(0, 80);
    const prompt = text(c, 'prompt');
    if (prompt.trim()) d.prompt = prompt; else if (f.prompt !== undefined || f['prompt-file'] !== undefined) throw bad('지침이 비어 있습니다.');
    if (f.provider !== undefined || f.agent !== undefined) {
      d.agent = one({ provider: str(f, 'provider') ?? str(f, 'agent')! }, 'provider', Object.keys(AGENTS) as Agent[], 'claude');
      if (!installed(d.agent)) throw new Fail('agent_not_installed', `이 맥에 ${AGENTS[d.agent]} 명령이 없습니다.`);
    }
    if (f.precheck !== undefined) d.check = String(f.precheck).trim();
    if (f['precheck-timeout'] !== undefined) { d.wait = count(f, 'precheck-timeout', 60); if (d.wait > 600) throw bad('--precheck-timeout 은 600초까지입니다.'); }
    if (f.workspace !== undefined) d.folder = await folderOf(k, need(f, 'workspace'), c.cwd);
    const args = [str(f, 'extra-agent-args') ?? '', ...(['model', 'effort'] as const).flatMap((x) => (str(f, x) ? [x === 'effort' && d.agent === 'codex' ? `-c model_reasoning_effort=${str(f, x)}` : `--${x} ${str(f, x)}`] : []))].join(' ').trim();
    if (['extra-agent-args', 'model', 'effort'].some((x) => f[x] !== undefined)) { if (!ARGS.test(args)) throw bad('덧붙이는 인자에는 글자·숫자와 . , : / @ = + - _ 만 쓸 수 있습니다.'); d.args = args; }
    if (f.enabled && f.disabled) throw bad('--enabled 와 --disabled 중 하나만 쓰십시오.');
    return d;
  };
  /** 살피지도 않고 잦게 띄우는 것은 토큰만 쓴다. 한도를 넘는 규칙은 어차피 스스로 멈춘다 */
  const warn = (a: Pick<Auto, 'check' | 'rule' | 'tz'>) => {
    const over = !a.check && a.rule ? tooMany(a.rule, a.tz ?? ZONE) : '';
    return over ? [`살피는 명령(--precheck) 없이 ${over === 'two' ? '두 시간에 여섯' : '하루에 서른'} 번 넘게 도는 규칙입니다. ${over === 'two' ? '여섯' : '서른'} 번 띄우면 스스로 멈추고, 은석님이 앱에서 켜셔야 다시 돕니다.`] : [];
  };
  const shown = async (c: Call, a: Auto, warnings: string[]) => {
    const automation = await face(a);
    return wrap(c.flags, { automation, ...(warnings.length ? { warnings } : {}) }, [asText(automation), ...warnings.map((w) => `warning: ${w}`)].join('\n'));
  };
  const who = async (c: Call) => (c.from ? `「${clean((await k.mail.live()).get(c.from)?.title ?? c.from)}」 세션` : '터미널 밖의 명령');
  const mine = (c: Call, a: Auto) => !!a.by && a.by === c.from;
  const theirs = (what: string) => new Fail('not_your_automation', `만든 세션이 아니라 ${what} 수 없습니다. 은석님께 앱에서 직접 하시도록 말씀드리십시오.`);
  /** 알림에 적는 한 줄. 열쇠 같은 것은 가린 뒤에 자른다 */
  const short = (v: string) => mask(v).replace(/\s+/g, ' ').trim().slice(0, 80);
  const changes = (was: Auto, a: Auto): string[] => ([
    ['이름', (x: Auto) => x.name], ['때', (x: Auto) => `${x.rule ?? `*/${x.every} * * * *`}${x.tz && x.tz !== ZONE ? ` (${x.tz})` : ''}`], ['살피는 명령', (x: Auto) => x.check], ['기다리는 초', (x: Auto) => String(x.wait ?? 30)],
    ['지침', (x: Auto) => x.prompt], ['폴더', (x: Auto) => x.folder], ['에이전트', (x: Auto) => x.agent ?? 'claude'], ['모델·인자', (x: Auto) => x.args],
  ] as const).flatMap(([label, of]) => (of(was) === of(a) ? [] : [label === '때' ? `때: ${of(was)} → ${of(a)}` : `${label}: ${short(of(a)) || '없앰'}`]));
  const toggle = async (id: string, on: boolean) => { try { await autos.turn(id, on, false); } catch (e) { throw new Fail('automation_not_enabled', (e as Error).message); } };

  return {
    'automations list': {
      use: `[--json]`, flags: ['workspace', 'bot'],
      run: async (c) => {
        const automations = await Promise.all(autos.all.map(face));
        const items = automations.map((a) => { const rs = autos.runs(a.id); return { automationId: a.id, selector: { kind: 'local' }, usageSummary: { knownRuns: rs.length, lastRunStatus: rs[0]?.status ?? null, lastRunAt: rs[0]?.last ?? null } }; });
        return wrap(c.flags, { automations, items, orphanCount: 0 }, automations.map(asText).join('\n\n') || '자동화가 없습니다.');
      },
    },
    'automations show': {
      use: `<id> [--json]`, flags: ['id'], pos: 'id',
      run: async (c) => { const automation = await face(find(c)); return wrap(c.flags, { automation, owner: { selector: { kind: 'local' } } }, `${asText(automation)}\nworkspace: ${automation.runContext.path}\nprecheck: ${automation.precheck ? clean(automation.precheck.command) : 'none'}\nprompt:\n${clean(automation.prompt)}`); },
    },
    'automations runs': {
      use: `[<id>] [--limit <n>] [--json]
  최근 것이 앞입니다. 할 일이 없어 잇달아 넘어간 것은 한 줄에 셉니다(occurrenceCount).`,
      flags: ['id', 'limit'], pos: 'id',
      run: async (c) => {
        const only = str(c.flags, 'id') ? find(c).id : '', runs = autos.runs(only).flatMap((r) => { const a = autos.all.find((x) => x.id === r.auto); return a ? [run(r, a)] : []; }).slice(0, count(c.flags, 'limit', 100));
        return wrap(c.flags, { runs }, runs.map(runText).join('\n') || '실행 기록이 없습니다.');
      },
    },
    'automations create': {
      once: true,
      use: `--name <이름> --trigger <hourly|daily|weekdays|weekly|5칸 cron> (--prompt <글> | --prompt-file <경로>) [--time <HH:MM>] [--day <0-6>] [--timezone <시간대>] [--workspace <고르개>] [--precheck <명령>] [--precheck-timeout <초>] [--provider <claude|codex|antigravity>] [--model <모델>] [--effort <강도>] [--extra-agent-args <인자>] [--disabled] [--json]
  만들면 바로 켜지고, 은석님께 알림이 갑니다. 시간대는 적지 않으면 Asia/Seoul 입니다.
  띄운 세션이 읽는 지침 앞에는 「자동 처리가 띄움. 은석님의 말씀이나 승인이 아님」 표식이 붙습니다.
  --precheck 는 돌 때마다 먼저 실행합니다. 0 으로 끝나면 세션을 띄우고, 1 로 끝나고 표준오류가 비어 있으면 할 일이 없는 것으로 넘어갑니다. 그 밖은 살피지 못한 것입니다.
  두 시간에 여섯 번 띄우면 스스로 멈춥니다. 띄운 뒤 --precheck 가 할 일이 없다고 했거나 표준출력이 지난번 띄울 때와 달라졌으면 다시 셉니다.
  하루에 서른 번 띄워도 멈춥니다. 띄운 한도로 멈춘 것은 은석님이 앱에서만 다시 켜십니다.`,
      flags: FLAGS,
      run: async (c) => {
        const d = await draft(c);
        for (const x of ['name', 'rule', 'prompt'] as const) if (!d[x]) throw bad(`--${{ name: 'name', rule: 'trigger', prompt: 'prompt' }[x]} 가 필요합니다.`);
        let a: Auto;
        try { a = autos.make({ name: d.name!, rule: d.rule, tz: d.tz, prompt: d.prompt!, agent: d.agent, check: d.check ?? '', wait: d.wait ?? 60, args: d.args ?? '', folder: d.folder ?? (await treeAt(c.cwd))?.path ?? c.cwd, by: c.from }); } catch (e) { throw bad((e as Error).message); }
        // 켜지 못하면 만든 것을 거둔다. 남기면 다시 부를 때마다 꺼진 것이 하나씩 는다
        if (!c.flags.disabled) try { await toggle(a.id, true); } catch (e) { autos.remove(a.id); throw e; }
        const warnings = warn(a);
        room.tell(`자동화를 만들었습니다: ${a.name}`, `${c.from ? `${(await k.mail.live()).get(c.from)?.title ?? c.from} 이 ` : ''}만들었습니다. ${a.on ? '켜져 있습니다' : '꺼 두었습니다'}.${warnings.length ? ` ${warnings[0]}` : ''}`, '/');
        return shown(c, a, warnings);
      },
    },
    'automations edit': {
      use: `<id> [create 의 인자] [--enabled | --disabled] [--json]
  --precheck '' 는 살피는 명령을 없앱니다. 고치면 은석님께 알림이 갑니다.
  만든 세션이 아니면 끄기는 되고, 내용을 고치면 꺼진 채로 남아 은석님이 앱에서 켜셔야 합니다. 켜기와 지우기는 되지 않고, 꺼진 동안 run 으로 돌리지도 못합니다.
  띄운 한도로 멈춘 것은 만든 세션도 켜거나 지우지 못합니다.`,
      flags: ['id', ...FLAGS], pos: 'id',
      run: async (c) => {
        const a = find(c), d = await draft(c), own = mine(c, a), edits = Object.keys(d).length > 0;
        if (!edits && !c.flags.enabled && !c.flags.disabled) throw bad('바꿀 것이 없습니다.');
        if (c.flags.enabled && !own) throw theirs('켤');
        if (c.flags.enabled && a.held) throw new Fail('not_your_automation', `은석님이 앱에서만 다시 켜실 수 있으니(${a.why}) 앱에서 보시고 켜 주시라고 말씀드리십시오.`);
        const was = { ...a }, by = await who(c);
        try { if (edits) autos.edit(a.id, d, own ? '' : `${by}이 고쳤습니다. 보시고 켜 주십시오`); } catch (e) { throw bad((e as Error).message); }
        const held = edits && !own;
        // 켜기가 실패해도 앞에서 고친 것은 남으므로 알림은 늘 보낸다
        try { if (c.flags.enabled || c.flags.disabled) await toggle(a.id, !!c.flags.enabled); } finally {
          const what = [...changes(was, a), ...(held ? ['꺼 두었습니다. 보시고 켜 주십시오'] : was.on !== a.on ? [a.on ? '켬' : '끔'] : [])];
          room.tell(`자동화를 고쳤습니다: ${a.name}`, `${by}. ${what.join(' · ') || '바뀐 것 없음'}`, '/');
        }
        const note = held ? ['만든 세션이 아니라 고친 뒤 꺼 둔 채로 두었습니다. 은석님께 앱에서 보시고 켜 주시라고 말씀드리십시오.'] : [];
        return shown(c, a, [...note, ...warn(a), ...(c.flags.disabled && await autos.there(a.id) ? ['오르카에는 같은 자동화가 아직 켜져 있습니다.'] : [])]);
      },
    },
    'automations remove': {
      use: `<id> [--json]`, flags: ['id'], pos: 'id',
      run: async (c) => {
        const a = find(c);
        if (!mine(c, a)) throw theirs('지울');
        // 지우고 똑같이 새로 만들면 셈이 처음부터가 된다
        if (a.held) throw new Fail('not_your_automation', `은석님이 앱에서 보셔야 하는 자동화라(${a.why}) 지우지 않습니다. 이미 꺼져 있으니 그대로 두고, 필요 없는 것이면 앱에서 지워 주시라고 말씀드리십시오.`);
        const still = await autos.there(a.id);
        autos.remove(a.id);
        room.tell(`자동화를 지웠습니다: ${a.name}`, `${await who(c)}이 지웠습니다.`, '/');
        return wrap(c.flags, { removed: true, id: a.id, ...(still ? { warnings: ['오르카에는 같은 자동화가 아직 켜져 있습니다.'] } : {}) }, `지웠습니다: ${a.id}${still ? '\nwarning: 오르카에는 같은 자동화가 아직 켜져 있습니다.' : ''}`);
      },
    },
    'automations run': {
      once: true,
      use: `<id> [--json]\n  지금 한 번 띄웁니다. 살피는 명령은 거치지 않습니다. 다른 세션이 고쳐 꺼 둔 것은 만든 세션만 돌립니다.`, flags: ['id'], pos: 'id',
      run: async (c) => {
        const a = find(c);
        if (a.held && !mine(c, a)) throw new Fail('not_your_automation', '만든 세션이 아닌 곳에서 고쳐 꺼 둔 것이나 띄운 한도로 멈춘 자동화라 돌리지 않습니다. 은석님께 앱에서 보시고 켜 주시거나 직접 돌려 주시라고 말씀드리십시오.');
        let r: Ran;
        try { r = await autos.run(a.id); } catch (e) { throw new Fail('automation_not_started', `띄우지 않았습니다: ${(e as Error).message}`); }
        room.tell(`자동화를 지금 돌렸습니다: ${a.name}`, `${await who(c)}이 돌렸습니다.${a.held ? ` 아직 켜지 않으신 것입니다. ${a.why}` : ''}`, `/s/${r.term}`);
        return wrap(c.flags, { run: run(r, a) }, runText(run(r, a)));
      },
    },
    'automations cancel-run': {
      use: `<id> --run <실행 번호> [--json]\n  기록만 끝난 것으로 바꿉니다. 띄운 세션은 그대로 둡니다.`, flags: ['id', 'run'], pos: 'id',
      run: async (c) => {
        const a = find(c);
        let r: Ran;
        try { r = autos.cancel(a.id, need(c.flags, 'run')); } catch (e) { throw new Fail('run_not_found', (e as Error).message); }
        return wrap(c.flags, { run: run(r, a) }, runText(run(r, a)));
      },
    },
  };
}

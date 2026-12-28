// orchestration 가운데 편지: send · reply · check · inbox · ask
import { clean, type Letter } from '../mail.ts';
import type { Dispatch } from '../crew.ts';
import { bad, count, Fail, HANDLE, lean, need, notOurs, one, plain, str, text, type Call, type Commands, type Done, type Flags, type Kit } from './args.ts';
import { botAt } from './bots.ts';

const TYPES = ['status', 'dispatch', 'worker_done', 'merge_ready', 'escalation', 'handoff', 'decision_gate', 'question', 'heartbeat'] as const;
const PRIORITIES = ['normal', 'high', 'urgent'] as const;
const UNVERIFIED = '터미널 밖에서 보내 보낸 곳을 확인하지 못함';

function view(r: Letter): Record<string, unknown> {
  let payload: unknown = r.payload;
  try { payload = JSON.parse(r.payload!) ?? undefined; } catch { /* 객체가 아니면 보낸 글 그대로 */ }
  return {
    id: r.id, type: r.type, from: r.from_h,
    ...(r.unproven ? { unverified: UNVERIFIED } : {}),
    ...(r.subject ? { subject: r.subject } : {}),
    ...(r.body ? { body: r.body } : {}),
    ...(r.priority !== 'normal' ? { priority: r.priority } : {}),
    ...(payload ? { payload } : {}),
  };
}
function asText(v: Record<string, unknown>, reply?: string): string {
  const indent = (s: unknown) => clean(String(s)).split('\n').map((l) => `  ${l}`).join('\n');
  const p = v.payload;
  return [
    `${v.id} ${v.type} from ${v.from}${v.unverified ? ` (${v.unverified})` : ''}${v.to ? ` to ${v.to}` : ''}${v.priority ? ` [${String(v.priority).toUpperCase()}]` : ''}${v.handled === false ? ' [unhandled]' : ''}`,
    ...(v.subject ? [indent(v.subject)] : []),
    ...(v.body ? [indent(v.body)] : []),
    ...(p ? [indent(`payload: ${typeof p === 'object' ? Object.entries(p).map(([k, x]) => `${k}=${typeof x === 'string' ? x : JSON.stringify(x)}`).join(', ') : p}`)] : []),
    ...(reply ? [reply] : []),
  ].join('\n');
}
const receipt = (f: Flags, messageId: string, warnings: string[], more: object = {}): Done => plain(f, { messageId, ...more, ...(warnings.length ? { warnings } : {}) });

export function sender(c: Call): string {
  const from = str(c.flags, 'from') || c.from;
  if (!from) throw new Fail('no_active_sender_terminal', '보내는 터미널을 알 수 없습니다(ORCA_TERMINAL_HANDLE 이 비어 있음). orchestration 명령은 --from 에 본인 주소를 적어도 됩니다.');
  if (!HANDLE.test(from)) throw bad('보낸 곳 주소의 꼴이 맞지 않습니다. term_ 뒤에 영문자·숫자·_·- 로 64자까지입니다.');
  return from;
}

/** 할 일의 상태를 바꾸거나 남의 이름으로 묻고 답하는 것은 그 터미널 안에서만 된다 */
function inside(c: Call, from: string): void {
  if (c.unproven(from)) throw new Fail('not_this_terminal', `${from} 안에서 부른 것이 아닙니다. 터미널 밖에서는 보통 편지만 보낼 수 있습니다.`);
}

export function mailCommands(k: Kit): Commands {
  const { mail, crew } = k;
  /** 받는 쪽이 없으면 실패, 끝났거나 붙들려 있으면 보낸 쪽에 알릴 말 */
  const recipient = async (to: string): Promise<() => Promise<string[]>> => {
    if (!(await mail.live()).has(to)) {
      if (!mail.knows(to)) throw notOurs(to, ' 오르카에 열려 있는 Claude 세션이면 SendMessage 로 보내십시오.');
      return async () => [`받는 쪽 터미널(${to})은 이미 끝났습니다. 편지는 남겨 두었지만 알림은 가지 않습니다.`];
    }
    return async () => {
      const why = await mail.held(to);
      return why ? [`보관했습니다. ${to} 에는 지금 알림을 넣을 수 없습니다(${why}). 괜찮아지면 알립니다.`] : [];
    };
  };
  /** run: 은 지휘하는 세션, dispatch: 는 그 워커, bot: 은 봇. 안 적으면 일을 맡긴 세션 */
  const address = async (to: string | undefined, from: string): Promise<string> => {
    const [, kind, v] = /^(run|dispatch|bot):(.+)$/.exec(to ?? '') ?? [];
    if (kind === 'bot') return botAt(v);
    if (kind === 'run') { crew.run(v); return crew.atHelm(v); }
    if (kind === 'dispatch') {
      const d = crew.dispatch(v);
      if (!d.term || !(await mail.live()).has(d.term)) throw new Fail('dispatch_inactive', `${v} 의 터미널은 닫혔습니다. 이어 시키려면 worker-start 로 새로 맡기십시오.`);
      return d.term;
    }
    if (to) return to;
    const d = crew.workerAt(from) ?? crew.lastAt(from);
    if (!d) throw bad('--to 가 필요합니다.');
    return crew.bossOf(d);
  };

  return {
    'orchestration send': {
      once: true,
      use: `[--to <term_…|dispatch:<ctx_…>|run:<run_…>|bot:<이름>>] --subject <글> [--body <글> | --body-file <경로|->] [--type <${TYPES.join('|')}>] [--priority <normal|high|urgent>] [--from <term_…>] [--thread-id <id>] [--payload <json>] [--task-id <id>] [--dispatch-id <id>] [--outcome <succeeded|failed>] [--report-path <경로>] [--files-modified <csv>] [--json]
  워커가 --to 없이 보내면 일을 맡긴 세션으로 갑니다. 워커의 worker_done 은 한 번만 받고, 받으면 할 일과 맡김이 끝난 것으로 바뀝니다.
  맡긴 세션이 끝난 워커(dispatch:)에게 보내면 이어서 맡기는 새 할 일이 됩니다.
  터미널 밖에서 --from 만 적어 보내면 보낸 곳을 확인하지 못했다고 편지에 남습니다. worker_done 과 이어서 맡기기, ask, reply 는 그 터미널 안에서만 됩니다.`,
      flags: ['to', 'subject', 'body', 'body-file', 'type', 'priority', 'from', 'thread-id', 'payload', 'task-id', 'dispatch-id', 'outcome', 'report-path', 'files-modified', 'interrupt', 'delivery'],
      run: async (c) => {
        const f = c.flags, from = sender(c), subject = need(f, 'subject');
        const type = one(f, 'type', TYPES, 'status'), priority = one(f, 'priority', PRIORITIES, 'normal'), body = text(c, 'body');
        if (type === 'worker_done') inside(c, from);
        const unproven = c.unproven(from);
        let payload: Record<string, unknown> = {};
        if (f.payload !== undefined) {
          try { payload = JSON.parse(String(f.payload)); } catch { throw bad('--payload 가 JSON 이 아닙니다.'); }
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw bad('--payload 는 JSON 객체여야 합니다.');
        }
        for (const [flag, key] of [['task-id', 'taskId'], ['dispatch-id', 'dispatchId'], ['outcome', 'outcome'], ['report-path', 'reportPath']]) if (f[flag] !== undefined) payload[key] = f[flag];
        if (f['files-modified'] !== undefined) payload.filesModified = String(f['files-modified']).split(',');
        // 번호는 인자로도 payload 로도 온다
        const named = (key: string) => (typeof payload[key] === 'string' ? payload[key] : undefined), did = named('dispatchId');
        // 정품에서 시작한 일의 번호면 우리가 적을 상태가 없다. 편지로만 전한다
        const job = type === 'worker_done' ? (did ? (crew.knows(did) ? crew.dispatch(did) : undefined) : crew.workerAt(from)) : undefined;
        const post = async (dest: string) => { const warn = await recipient(dest); return { dest, warnings: await warn() }; };
        if (job) {
          const outcome = one({ outcome: named('outcome') ?? 'succeeded' }, 'outcome', ['succeeded', 'failed'] as const, 'succeeded');
          if (!body.trim()) throw bad('worker_done 에는 본문이 필요합니다. 무엇을 했고, 무엇을 알았고, 무엇이 남았는지 적으십시오.');
          // 보고는 맡긴 세션에 간다. 다른 곳을 적었어도 상태가 바뀌었는데 지휘한 쪽이 모르면 안 된다
          const { dest, warnings } = await post(await crew.bossOf(job));
          let id = '';
          const done = crew.report(from, { dispatch: job.id, task: named('taskId'), outcome, text: `${subject}\n${body}` }, (d: Dispatch) => (id = mail.add({ from, to: dest, subject, body, type, priority, thread: str(f, 'thread-id'), payload: JSON.stringify({ ...payload, taskId: d.task_id, dispatchId: d.id, outcome }) }).id));
          return receipt(f, id, warnings, { lifecycle: done.state === 'succeeded' ? 'completed' : 'failed' });
        }
        // 알림을 넣기 전에 봐야 우리가 넣은 글을 붙들 까닭으로 세지 않는다
        const { dest: to, warnings } = await post(await address(str(f, 'to'), from));
        // 끝난 워커에게 맡긴 쪽이 더 시키는 것은 새 일이다. 앞의 번호로는 다시 보고할 수 없다
        const was = /^dispatch:(.+)$/.exec(str(f, 'to') ?? '')?.[1], old = was ? crew.dispatch(was) : undefined;
        if (old && old.settled_at && ['status', 'dispatch', 'handoff'].includes(type) && crew.owns(from, old.run_id)) {
          inside(c, from);
          const next = crew.follow(from, old, subject, body || subject);
          const id = mail.add({ from, to, subject, type, priority, thread: str(f, 'thread-id'), payload: JSON.stringify({ ...payload, taskId: next.task_id, dispatchId: next.id }), body: `${body}\n\n이어서 맡기는 일입니다. 끝나면 새 번호로 한 번 보고하십시오:\norca orchestration send --type worker_done --subject '<짧은 결과>' --body '<세 문장>' --task-id ${next.task_id} --dispatch-id ${next.id} --outcome succeeded`.trim() }).id;
          return receipt(f, id, warnings, { lifecycle: 'follow_up', taskId: next.task_id, dispatchId: next.id });
        }
        return receipt(f, mail.add({ from, unproven, to, subject, body, type, priority, thread: str(f, 'thread-id'), payload: Object.keys(payload).length ? JSON.stringify(payload) : undefined }).id, warnings);
      },
    },

    'orchestration reply': {
      once: true,
      use: `--id <msg_…> (--body <글> | --body-file <경로|->) [--from <term_…>] [--json]`,
      flags: ['id', 'body', 'body-file', 'from'],
      run: async (c) => {
        const from = sender(c), id = need(c.flags, 'id'), body = text(c, 'body');
        inside(c, from);
        if (!body) throw bad('--body 나 --body-file 이 필요합니다.');
        const orig = mail.find(id);
        if (!orig) throw new Fail('message_not_found', `그런 편지가 없습니다: ${id}`);
        const warnings = await (await recipient(orig.from_h))();
        // 남에게 온 편지에 답한 것이면 그 편지의 주인은 아직 읽지 않았다
        if (orig.to_h === from) mail.read(orig.id);
        return receipt(c.flags, mail.add({ from, to: orig.from_h, subject: /^Re: /.test(orig.subject) ? orig.subject : `Re: ${orig.subject}`, body, type: 'status', priority: 'normal', thread: orig.thread_id ?? orig.id, replyTo: orig.id }).id, warnings);
      },
    },

    'orchestration check': {
      use: `[--terminal <term_…>] [--run <run_…>] [--peek|--unread|--all] [--types <종류,…>] [--wait] [--timeout-ms <n>] [--json]
  안 읽은 편지를 모두 보여 주고 읽은 것으로 칩니다. --peek 와 --all 은 읽음 처리를 하지 않습니다. 다른 세션에 온 편지와 터미널 밖에서 꺼내 본 편지는 보여만 주고 안 읽은 채로 둡니다.
  --types 를 적으면 그 종류의 편지만, --run 을 적으면 그 묶음의 워커가 보낸 편지만 꺼내거나 기다립니다. 나머지는 안 읽은 채로 남습니다.
  --wait 는 편지가 올 때까지 기다립니다(기본 120000ms). 15초마다 표준오류에 _keepalive 줄이 나옵니다.`,
      flags: ['terminal', 'peek', 'unread', 'all', 'types', 'wait', 'timeout-ms', 'ack', 'run'],
      run: async (c) => {
        const f = c.flags;
        if (['unread', 'peek', 'all'].filter((x) => f[x]).length > 1) throw bad('--unread, --peek, --all 중 하나만 쓰십시오.');
        const ms = count(f, 'timeout-ms', 120_000), types = str(f, 'types')?.split(',').map((x) => x.trim()).filter(Boolean) ?? [], odd = types.find((x) => !(TYPES as readonly string[]).includes(x));
        if (odd) throw bad(`--types 에 모르는 종류가 있습니다: ${odd}. ${TYPES.join(', ')} 가운데서 고르십시오.`);
        const me = str(f, 'terminal') || c.from, rid = str(f, 'run');
        if (!me || (!(await mail.live()).has(me) && !mail.knows(me))) throw new Fail('stable_pane_required', `${me || '(주소 없음)'}: 새 앱에서 연 세션이 아닙니다. --terminal 에 본인 주소${me && c.from && me !== c.from ? `(${c.from})` : ''}를 적으십시오.`);
        if (rid) crew.mine(me, rid);
        // 기다리는 사이에 새로 띄운 워커의 편지도 받는다
        const want = (r: Letter) => (!types.length || types.includes(r.type)) && (!rid || crew.dispatches(rid).some((d) => d.term === r.from_h));
        // --full 은 정품에서 원래 꼴을 달라는 뜻이다. 우리는 늘 본문을 다 준다
        const consume = !f.peek && !f.all && (c.from ? me === c.from : !c.unproven(me));
        let rows = f.all ? mail.history(me, 100).reverse().filter(want) : consume ? mail.take(me, want) : mail.unread(me, want);
        if (!rows.length && f.wait) rows = await waiting(c, k, ms, () => mail.wait(me, consume, want, ms, c.signal));
        const messages = rows.map(view);
        return {
          ...plain(f, { messages }, messages.map((v) => asText(v, v.type === 'question' ? `Reply: orca orchestration reply --id ${v.id} --from ${me} --body '...'` : undefined)).join('\n\n') || 'No messages.'),
          taken: consume ? rows.map((r) => r.id) : [],
        };
      },
    },

    'orchestration inbox': {
      use: `[--terminal <term_…>] [--limit <n>] [--full] [--json]
  읽음 처리 없이 최신순으로 보여 줍니다. --full 이 없으면 본문은 앞 200자입니다.`,
      flags: ['terminal', 'limit'],
      run: async (c) => {
        const f = c.flags;
        const messages = mail.history(str(f, 'terminal') ?? null, count(f, 'limit', 50)).map((r) => {
          const v: Record<string, unknown> = { ...view(r), to: r.to_h, handled: r.read_at !== null };
          const chars = Array.from(r.body);
          if (!f.full && chars.length > 200) v.body = `${chars.slice(0, 200).join('')}… (truncated; --full)`;
          return v;
        });
        return plain(f, { messages }, messages.map((v) => asText(v)).join('\n\n') || 'No messages.');
      },
    },

    'orchestration ask': {
      once: true,
      use: `(--question <글> | --question-file <경로> | --resume <msg_…>) [--options <쉼표로 나눈 보기>] [--to <term_…>] [--wait] [--timeout-ms <n>] [--from <term_…>] [--json]
  일을 맡긴 세션에 묻고 바로 돌아옵니다. 답이 오면 알림이 갑니다. --wait 는 답이 올 때까지 기다립니다(기본 600000ms, 길게는 1800000ms).
  --resume 은 앞서 물은 것의 답을 이어서 기다립니다. 같은 것을 다시 묻지 마십시오.`,
      flags: ['question', 'question-file', 'options', 'to', 'wait', 'resume', 'timeout-ms', 'from'],
      run: async (c) => {
        const f = c.flags, from = sender(c), again = str(f, 'resume'), question = text(c, 'question');
        inside(c, from);
        if (!!again === !!question.trim()) throw bad('--question 과 --resume 중 하나를 쓰십시오.');
        const ms = Math.min(count(f, 'timeout-ms', 600_000), 1_800_000);
        let id = again ?? '', warnings: string[] = [];
        if (again) {
          const q = mail.find(again);
          if (!q || q.from_h !== from || q.type !== 'question') throw new Fail('message_not_found', `이 터미널에서 물은 편지가 아닙니다: ${again}`);
        } else {
          const to = await address(str(f, 'to'), from), d = crew.workerAt(from), options = str(f, 'options')?.split(',').map((x) => x.trim()).filter(Boolean);
          warnings = await (await recipient(to))();
          id = mail.add({ from, to, subject: question.trim().split('\n')[0].slice(0, 120), body: question, type: 'question', priority: 'high', payload: JSON.stringify(lean({ taskId: d?.task_id, dispatchId: d?.id, options })) }).id;
          if (!f.wait) return plain(f, { messageId: id, pending: true, ...(warnings.length ? { warnings } : {}), next: '차례를 끝내십시오. 답이 오면 알림이 옵니다.' });
        }
        const mine = (r: Letter) => r.reply_to === id;
        // 이미 온 답이면 읽었던 것이라도 준다. 앞서 받다가 끊겼을 수 있다
        const old = mail.history(from, 1000).find(mine);
        const [a] = old ? (mail.read(old.id), [old]) : await waiting(c, k, ms, () => mail.wait(from, true, mine, ms, c.signal));
        if (a) return { ...plain(f, { answer: a.body, messageId: id }, a.body), taken: old ? [] : [a.id] };
        const next = `orca orchestration ask --resume ${id} --timeout-ms ${ms}`;
        return { ...plain(f, { messageId: id, timedOut: true, timeoutMs: ms, next }), code: 1, fail: { code: 'ask_timeout', message: `${ms}ms 동안 답이 없었습니다. 다시 묻지 말고 이어서 기다리십시오: ${next}` } };
      },
    },
  };
}

/** 기다리는 동안 살아 있다는 줄을 낸다. 조용하면 부른 쪽이 멈춘 것으로 안다 */
export async function waiting<T>(c: Call, k: Kit, ms: number, f: () => Promise<T>): Promise<T> {
  const started = Date.now(), beat = setInterval(() => c.err(`${JSON.stringify({ _keepalive: true, _heartbeat: true, elapsedMs: Date.now() - started, deadlineMs: ms })}\n`), k.keepaliveMs);
  try { return await f(); } finally { clearInterval(beat); }
}

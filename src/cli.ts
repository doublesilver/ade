// 대역 orca(bin/orca)가 넘긴 명령을 받아 처리한다. 출력 모양은 오르카를 따라, 세션들이 쓰던 뒷처리가 그대로 돌게 한다.
// 명령은 src/cli/ 에 묶음별로 있고, 여기는 받아서 나누고 답하는 일만 한다.
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createConnection } from 'node:net';
import { resolve, sep } from 'node:path';
import { bad, BOOL, Fail, HANDLE, parse, str, type Command, type Commands, type Done, type Kit } from './cli/args.ts';
import { automationCommands } from './cli/automations.ts';
import { botCommands } from './cli/bots.ts';
import { crewCommands } from './cli/crew.ts';
import { mailCommands } from './cli/mail.ts';
import { missing, miscCommands } from './cli/misc.ts';
import { skillCommands } from './cli/skills.ts';
import { terminalCommands } from './cli/terminal.ts';
import { worktreeCommands } from './cli/worktree.ts';
import { Crew, No } from './crew.ts';
import type { Room } from './desk.ts';
import { Mail } from './mail.ts';
import { sealOf, stateDir } from './state.ts';
import { NoTree } from './trees.ts';

const ALIAS: Record<string, string> = { 'terminal focus': 'terminal switch', 'worktree remove': 'worktree rm', 'worktree delete': 'worktree rm', 'automations delete': 'automations remove', 'skills show': 'skills get' };
/** 처음부터 우리가 맡은 것. 우리 것이 아닌 번호를 적어도 정품에 넘기지 않고 그렇다고 답한다. 편지가 두 앱으로 갈라지면 아무도 못 받는다 */
const ALWAYS = new Set(['orchestration check', 'orchestration send', 'orchestration reply', 'orchestration inbox', 'terminal list', 'terminal read', 'terminal send']);

/** 터미널 밖에서도 부르는 것. 제 세션을 깨우는 예약 작업은 환경변수 없이 --from 만 적는다 */
const OUTSIDE = new Set(['orchestration send', 'orchestration reply', 'orchestration ask', 'orchestration check', 'orchestration inbox']);
const REFS = new Set(['terminal', 'to', 'from', 'run', 'task', 'task-id', 'dispatch', 'dispatch-id', 'retry-of', 'id', 'parent', 'deps']);
/** 번호가 들어가는 자리에 적힌 것만 고른다. 이름이나 본문도 term_ 으로 시작할 수 있다 */
function named({ pos, pos2 }: Command, args: string[]): [string, string][] {
  const out: [string, string][] = [], seats = [pos, pos2];
  for (let i = 0; i < args.length; i++) {
    const m = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(args[i]), key = m ? m[1] : seats.shift(), v = !m ? args[i] : BOOL.has(m[1]) ? undefined : m[2] ?? args[++i];
    if (key && v && REFS.has(key)) for (const x of v.split(',')) out.push([key, x.replace(/[\s"[\]]/g, '').replace(/^(?:dispatch|run):/, '')]);
  }
  return out;
}

export const commands = (k: Kit): Commands => ({ ...mailCommands(k), ...crewCommands(k), ...terminalCommands(k), ...worktreeCommands(k), ...automationCommands(k), ...botCommands(), ...miscCommands(k), ...skillCommands() });

type Body = { argv: string[]; from: string; /** 부른 터미널의 표 */ seal?: string; cwd: string; stdin: string | null; /** 정품이 깔려 있는가 */ real?: boolean; request?: string };
async function read(req: IncomingMessage): Promise<Body> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const p of req) {
    size += p.length;
    if (size > 2_000_000) throw bad('보낸 내용이 너무 큽니다.');
    parts.push(p);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

export async function serveCli(path: string, room: Room, opts: { keepaliveMs?: number; watchMs?: number } = {}): Promise<{ mail: Mail; crew: Crew; close(): void }> {
  if (!resolve(path).startsWith(resolve(stateDir()) + sep)) throw new Error('대역 명령 소켓은 상태 폴더 안에만 만듭니다');
  const taken = await new Promise<boolean>((ok) => {
    const s = createConnection(path);
    s.once('connect', () => { s.destroy(); ok(true); }).once('error', () => ok(false));
  });
  if (taken) throw new Error('다른 서버가 이미 대역 명령을 받고 있습니다');
  rmSync(path, { force: true });

  const mail = new Mail(room), crew = new Crew(room, mail, opts.watchMs);
  const all = commands({ room, mail, crew, keepaliveMs: opts.keepaliveMs ?? 15_000 }), names = Object.keys(all);
  const usage = (name: string) => `사용법: orca ${name} ${all[name].use}`;
  const list = (group?: string) => [group ? `orca ${group} 의 명령` : 'orca 의 명령', ...names.filter((n) => !group || n.split(' ')[0] === group).map((n) => `  ${n}`), ...(group ? [] : ['  open']), '', '인자는 orca <명령> --help 로 봅니다.'].join('\n');

  const ours = async (id: string) => (id.startsWith('term_') ? mail.knows(id) || crew.openedBy(id) !== undefined || (await mail.live()).has(id) : crew.knows(id));
  /** 정품이 할 일인가: 정품의 번호를 가리켰거나, 정품의 터미널에서 불렀다 */
  async function theirs(name: string, argv: string[], from: string): Promise<boolean> {
    if (HANDLE.test(from) && !await ours(from)) return true;
    const ids = named(all[name], argv.slice(name.split(' ').length));
    for (const [, a] of ids) if (/^(?:term|run|task|ctx|gate)_[\w-]+$/.test(a) && !await ours(a)) return true;
    return name.startsWith('automations ') && ids.some(([k, id]) => k === 'id' && !room.autos.all.some((a) => a.id === id));
  }

  async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST' || req.url !== '/cli') return void res.writeHead(404).end();
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    const line = (m: object) => `${JSON.stringify(m)}\n`;
    let json = false, group = '';
    // 편지·지휘 쪽은 정품도 한 겹이다
    const wrapError = (error: object, more: object = {}) => ({ ...(group === 'orchestration' || group === 'skills' ? {} : { id: randomUUID() }), ok: false, error, ...more });
    try {
      const { argv, from, seal = '', cwd, stdin, real = false, request = randomUUID() } = await read(req);
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.flushHeaders();
      json = argv.includes('--json');
      group = argv[0] ?? '';
      const two = `${argv[0]} ${argv[1]}`, known = ALIAS[two] ?? two, name = all[known] ? known : all[group] ? group : '';
      const pass = () => void res.end(line({ pass: true }));
      if (!name) {
        const within = names.some((n) => n.split(' ')[0] === group) || !group;
        if (!argv[1]?.match(/^[a-z]/) && (within || group.startsWith('-'))) return void res.end(line({ out: `${list(within ? group || undefined : undefined)}\n` }) + line({ code: 0 }));
        // 우리 터미널 번호를 적었으면 정품은 알 수 없다
        for (const a of argv.map((x) => x.replace(/^--[a-z-]+=/, ''))) if (HANDLE.test(a) && await ours(a)) throw new Fail('not_supported', `${a} 은 새 앱 터미널이라 정품 오르카가 모릅니다. ${missing(argv, names)}`);
        if (real) return pass();
        throw new Fail('not_supported', missing(argv, names));
      }
      const rest = argv.slice(name.split(' ').length);
      if (rest.includes('--help')) return void res.end(line({ out: `${usage(name)}\n` }) + line({ code: 0 }));
      if (real && !ALWAYS.has(name) && group !== 'skills' && await theirs(name, argv, from)) return pass();
      const cmd = all[name], flags = parse(cmd, rest), retry = str(flags, 'retry-request'), id = retry ?? request, as = str(flags, 'from') || from;
      if (from && as !== from && HANDLE.test(as)) throw new Fail('not_this_terminal', `--from 에는 이 터미널의 주소만 적을 수 있습니다: ${from}`);
      const unproven = (term: string) => room.sealed(term) && seal !== sealOf(term);
      if (unproven(as) && (from || !OUTSIDE.has(name))) throw new Fail('not_this_terminal', `${as} 안에서 부른 것이 아닙니다. 번호는 ORCA_TERMINAL_HANDLE 에 있는 것을 그대로 쓰십시오.`);
      // 보는 방법만 바꾸는 인자는 같은 명령인지를 가를 때 뺀다
      const key = createHash('sha256').update(JSON.stringify([name, Object.entries(flags).filter(([k]) => !['retry-request', 'wait-submit'].includes(k)).sort(), from, stdin])).digest('hex');
      let again: string | null = null;
      if (cmd.once) {
        const was = crew.request(id);
        if (retry && !was) throw new Fail('request_not_found', `그 번호로 한 일의 기록이 없습니다. 닿지 않았거나 실패한 것이니, 확인한 뒤 --retry-request 없이 다시 하십시오: ${retry}`);
        if (was && was.key !== key) throw new Fail('request_mismatch', '그 번호로 한 명령과 다릅니다. 똑같은 명령에 번호만 붙이십시오.');
        if (was?.keep === null) throw new Fail('request_pending', '그 명령은 아직 하는 중이거나, 하다가 앱이 꺼졌습니다. 다시 하지 말고 됐는지 직접 확인하십시오.');
        again = was?.keep ?? null;
        if (again !== null && name !== 'terminal send') return void res.end(line({ out: `${again}\n` }) + line({ code: 0 }));
        if (!was) { crew.asked(id, key, name); res.write(line({ request: id })); }
      }
      let done: Done;
      try {
        done = await cmd.run({ flags, from, cwd: cwd || '/', stdin, signal: gone.signal, request: id, again, unproven, err: (s) => { if (!res.destroyed) res.write(line({ err: s })); } });
      } catch (e) { if (cmd.once && again === null) crew.unasked(id); throw e; }
      if (cmd.once) { if (done.fail) crew.unasked(id); else crew.asked(id, key, name, done.keep ?? done.out); }
      const giveBack = () => mail.giveBack(done.taken ?? []);
      if (res.destroyed) return giveBack();
      res.on('close', () => { if (!res.writableFinished) giveBack(); });
      const out = done.fail && json ? JSON.stringify(wrapError(done.fail, { result: JSON.parse(done.out).result })) : done.out;
      res.end(line({ out: `${out}\n` }) + (done.fail ? line({ err: `error: ${done.fail.code}: ${done.fail.message}\n` }) : '') + line({ code: done.code ?? 0 }));
    } catch (e) {
      if (res.destroyed) return;
      const code = e instanceof Fail || e instanceof No || e instanceof NoTree ? e.code : 'internal_error', message = (e as Error).message;
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.end((json ? line({ out: `${JSON.stringify(wrapError({ code, message }))}\n` }) : '') + line({ err: `error: ${code}: ${message}\n` }) + line({ code: 1 }));
    }
  }

  const server = createServer((req, res) => void serve(req, res));
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(path, ok); });
  chmodSync(path, 0o600);
  return {
    mail, crew,
    // 기다리던 연결은 답 없이 끊는다. 대역 명령은 그것을 보고 새 서버에 다시 붙는다
    close() { crew.close(); server.close(); server.closeAllConnections(); mail.close(); },
  };
}

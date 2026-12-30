// 대역 명령 시험이 쓰는 가짜 책상과, bin/orca 를 진짜 프로세스로 부르는 도우미. 터미널은 배열이고 연 것·닫은 것·알린 것을 적어 둔다.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { Autos } from '../src/auto.ts';
import { serveCli } from '../src/cli.ts';
import type { Desk, DeskTerm, NewTerm, Room } from '../src/desk.ts';
import { shell } from '../src/launch.ts';
import { sys } from '../src/live.ts';
import { sealOf } from '../src/state.ts';
import { scratch } from './scratch.ts';

export const BIN = new URL('../bin/orca', import.meta.url).pathname;
export const A = 'term_aaaaaaaa-0000-0000-0000-000000000001', B = 'term_bbbbbbbb-0000-0000-0000-000000000002';
type Row = NonNullable<ReturnType<Room['row']>>;

export function fake(desk: Desk, terms: DeskTerm[]) {
  const seen = { opened: [] as (NewTerm & { id: string })[], closed: [] as string[], lent: [] as string[], read: [] as string[], onRead: (() => {}) as (id: string, signal?: AbortSignal) => unknown, told: [] as string[][], rows: new Map<string, Partial<Row>>(), sealed: new Set<string>(), sure: true, busy: false, fail: '' };
  const autos = new Autos({ open: async (a, line) => room.open({ folder: a.folder, title: a.name, line, agent: true }), busy: () => seen.busy, tell: (...x) => { seen.told.push(x); }, changed() {} });
  autos.orca = () => false;
  const room: Room = {
    ...desk, autos,
    open: async (o) => {
      if (seen.fail) throw new Error(seen.fail);
      const id = o.id ?? `term_${randomUUID()}`;
      seen.opened.push({ ...o, id });
      terms.push({ id, title: o.title ?? '셸', folder: o.folder, branch: '', tab: terms.find((t) => t.id === o.near)?.tab ?? id, sid: o.agent ? `sid-${id}` : null, pid: 1, busy: false, out: 1, keyed: 0, used: 0 });
      seen.rows.set(id, { state: o.agent ? 'idle' : 'shell' });
      return id;
    },
    close: async (id) => { seen.closed.push(id); const i = terms.findIndex((t) => t.id === id); if (i >= 0) terms.splice(i, 1); },
    row: (id) => (terms.some((t) => t.id === id) ? { state: 'idle', asks: 0, held: false, unsure: false, maybe: '', line: '', since: 0, named: false, sid: '', wakes: [], twin: false, ...seen.rows.get(id) } : undefined),
    used: (id) => terms.find((t) => t.id === id)?.used ?? 0,
    read: async (id, signal) => { seen.read.push(id); await seen.onRead(id, signal); return seen.sure && !signal?.aborted; },
    sure: async () => seen.sure,
    name: (id, name) => { const t = terms.find((x) => x.id === id); if (t) t.title = name; },
    tell: (...x) => { seen.told.push(x); },
    lend: (id) => { seen.lent.push(id); },
    sealed: (id) => seen.sealed.has(id),
  };
  return { room, seen };
}

export type Ran = { child: ChildProcess; done: Promise<{ code: number | null; out: string; err: string }> };
export type How = { from?: string; env?: Record<string, string>; stdin?: string; cwd?: string };
/** PATH 를 비운 채 돌린다. from 의 터미널 안에서 부른 것과 같게 그 표도 준다 */
export function caller(base: { cwd: string; env: Record<string, string>; from: string }) {
  const kids: ChildProcess[] = [];
  const start = (args: string[], o: How = {}): Ran => {
    const child = spawn(BIN, args, { cwd: o.cwd ?? base.cwd, env: { PATH: '', ...base.env, ORCA_TERMINAL_HANDLE: o.from ?? base.from, ADE_SEAL: sealOf(o.from ?? base.from), ORCA_PANE_KEY: 'x:y', ...o.env } });
    kids.push(child);
    let out = '', err = '';
    child.stdout!.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr!.setEncoding('utf8').on('data', (d) => { err += d; });
    child.stdin!.end(o.stdin ?? '');
    return { child, done: new Promise((ok) => child.on('close', (code) => ok({ code, out, err }))) };
  };
  const orca = (args: string[], o?: How) => start(args, o).done;
  const json = async (args: string[], o?: How) => { const r = await orca([...args, '--json'], o); try { return JSON.parse(r.out); } catch { throw new Error(`JSON 이 아닙니다: ${args.join(' ')}\n${r.out}\n${r.err}`); } };
  return { start, orca, json, kill: () => { for (const k of kids) if (k.exitCode === null) k.kill('SIGKILL'); } };
}

/** 서버까지 세운 무대. 집도 상태 폴더도 임시 폴더라 진짜 저장소와 세션을 보지 않는다. 정품은 없다 */
export async function stage(t: TestContext) {
  const dir = realpathSync(scratch('stage-')), state = join(dir, 'state');
  process.env.GYEOLJAE_STATE = state;
  sys.home = dir;
  shell.claude = process.execPath;
  mkdirSync(state);
  mkdirSync(join(dir, 'projects'));
  const terms: DeskTerm[] = [A, B].map((id, i) => ({ id, title: '가나'[i], folder: dir, branch: '', tab: `tab${i}`, sid: `s${i}`, pid: 1, busy: false, out: 1, keyed: 0, used: 0 })), typed: { id: string; d: string }[] = [];
  /** 화면을 정해 둔 터미널 */
  const screens = new Map<string, string>();
  const f = fake({ list: async () => terms.filter((t) => f.seen.rows.get(t.id)?.state !== 'ended'), hold: async () => '', text: async (id) => screens.get(id) ?? '화면', type: async (id, d) => { typed.push({ id, d }); } }, terms);
  const sock = join(state, 'cli.sock');
  let server = await serveCli(sock, f.room, { watchMs: 3600_000 });
  const c = caller({ cwd: dir, from: A, env: { ADE_SOCK: sock, ADE_REAL_ORCA: join(dir, 'none') } });
  t.after(() => { c.kill(); server.close(); });
  return {
    dir, terms, typed, screens, ...f, ...c, crew: () => server.crew, mail: () => server.mail,
    /** 보고를 읽는 사이에 부른 쪽을 강제로 끈다. 세션의 명령은 2분이면 이렇게 끊긴다 */
    cut: async (args: string[]): Promise<void> => {
      const run = c.start(args), { promise, resolve } = Promise.withResolvers<void>();
      f.seen.onRead = async (_, signal) => { run.child.kill('SIGKILL'); await new Promise((ok) => (signal ? signal.addEventListener('abort', ok, { once: true }) : setTimeout(ok, 500))); f.seen.onRead = () => {}; setTimeout(resolve, 200); };
      await run.done;
      await promise;
    },
    restart: async () => { server.close(); server = await serveCli(sock, f.room, { watchMs: 3600_000 }); },
    /** 실패의 갈래. 됐으면 '' */
    code: async (args: string[], o?: How): Promise<string> => (await c.json(args, o)).error?.code ?? '',
    ok: async (args: string[], o?: How): Promise<any> => { const r = await c.json(args, o); if (!r.ok) throw new Error(`${args.join(' ')}: ${r.error.code} ${r.error.message}`); return r.result; },
  };
}
export const git = (cwd: string, ...args: string[]): string => execFileSync('/usr/bin/git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
/** 커밋 하나가 든 저장소 */
export function repo(path: string): string {
  mkdirSync(path, { recursive: true });
  git(path, 'init', '-q', '-b', 'main');
  writeFileSync(join(path, 'a.txt'), 'a\n');
  git(path, 'add', '.');
  git(path, 'commit', '-qm', 'first');
  return path;
}

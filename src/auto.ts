// 때맞춰 살피다가 할 일이 있을 때만 세션을 하나 띄워 맡긴다. 지금 쓰는 것은 Buzz 티켓 처리 하나다.
// 세션은 다른 세션과 똑같이 목록에 보이고, 물을 것이 있으면 결재함에 올라온다.
import { execFile } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { shell } from './launch.ts';
import { sys } from './live.ts';
import { mask } from './mask.ts';
import { keep, log, readState, stateDir } from './state.ts';

export type Auto = {
  id: string; name: string; on: boolean;
  /** 몇 분마다 살피는지 */
  every: number;
  /** 살피는 명령. 끝난 코드 0 = 할 일 있음, 1 = 없음, 그 밖 = 살피지 못함 */
  check: string;
  folder: string;
  /** claude 에 덧붙이는 인자 */
  args: string;
  prompt: string;
  /** 마지막으로 살핀 때 */
  at: number;
  /** 잇달아 살피지 못한 횟수와, 살피지 못했거나 스스로 멈춘 까닭 */
  bad: number; why: string;
  /** 띄운 세션. 최근 것이 앞이다 */
  ran: { term: string; at: number }[];
};
/** 허브가 해 주는 일 */
export type Doer = {
  open(a: Auto, line: string): Promise<string>;
  /** 그 세션이 아직 일하거나 기다리는 중인가 */
  busy(term: string): boolean;
  tell(title: string, body: string): void;
  changed(): void;
};

/** 두 시간에 이만큼 띄웠는데도 할 일이 줄지 않으면 무언가 잘못된 것이다. 토큰만 쓰며 끝없이 띄우지 않게 멈춘다 */
const MANY = 6, WITHIN = 2 * 3600_000;
const ORCA_APP = '/Applications/Orca.app';

const look = (cmd: string) => new Promise<{ code: number; why: string }>((ok) => {
  const me = userInfo().username, env = { HOME: homedir(), USER: me, LOGNAME: me, LANG: 'ko_KR.UTF-8', PATH: `${homedir()}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin` };
  execFile('/bin/bash', ['-c', cmd], { timeout: 30_000, killSignal: 'SIGKILL', env, cwd: homedir() }, (e, _out, err) => {
    const code = !e ? 0 : typeof e.code === 'number' ? e.code : -1;
    ok({ code, why: code === 0 || code === 1 ? '' : e!.killed ? '30초 안에 끝나지 않았습니다' : mask(err.trim().split('\n').at(-1)!) || `끝난 코드 ${code}` });
  });
});

type Theirs = { id: string; name: string; enabled: boolean; prompt: string; rrule?: string; extraAgentArgs?: string; workspaceId?: string; precheck?: { command?: string } | null };
async function inOrca(): Promise<Theirs[]> {
  const r = await sys.run('orca', ['automations', 'list', '--json']).then((s) => JSON.parse(s) as { ok?: boolean; result?: { automations?: Theirs[] } }).catch(() => null);
  if (!r?.ok || !r.result?.automations) throw new Error('오르카에 물어보지 못했습니다. 오르카를 켠 뒤 다시 해 주세요');
  return r.result.automations;
}

export class Autos {
  #all: Auto[] = readState<Auto[]>('autos.json', []);
  #looking = new Set<string>();
  #do: Doer;
  constructor(d: Doer) { this.#do = d; }
  get all(): readonly Auto[] { return this.#all; }
  #save(): void { keep('autos.json', this.#all); this.#do.changed(); }

  /** 때가 된 것을 살핀다. 맥이 자다 깨면 밀린 것을 한 번만 살핀다 */
  async tick(now = Date.now()): Promise<void> {
    await Promise.all(this.#all.filter((a) => a.on && now - a.at >= a.every * 60_000 && !this.#looking.has(a.id)).map(async (a) => {
      this.#looking.add(a.id);
      a.at = now;
      const r = await look(a.check);
      let why = r.why, what = '살피지';
      if (r.code === 0 && a.on) try { await this.#start(a, now); } catch (e) { why = (e as Error).message; what = '띄우지'; }
      if (a.on) {
        a.bad = why ? a.bad + 1 : 0;
        a.why = why;
        // 한두 번은 잠깐 끊긴 것일 수 있다. 잇달아 못 하면 할 일이 쌓여도 모르므로 한 번 알린다
        if (a.bad === 3) this.#do.tell(`「${a.name}」을 ${what} 못하고 있습니다`, why);
      }
      this.#looking.delete(a.id);
      this.#save();
    }));
  }
  #halt(a: Auto, why: string): void {
    Object.assign(a, { on: false, bad: 0, why });
    this.#do.tell(`「${a.name}」을 멈췄습니다`, why);
  }
  async #start(a: Auto, now: number): Promise<void> {
    if (a.ran[0] && this.#do.busy(a.ran[0].term)) return;
    if (a.ran.filter((r) => now - r.at < WITHIN).length >= MANY) return this.#halt(a, `두 시간에 ${MANY}번 띄웠는데도 할 일이 남아 있어 멈췄습니다`);
    // 오르카가 꺼져 있으면 답이 없고, 그러면 오르카 쪽 자동화도 돌지 않는다
    if (this.orca() && (await inOrca().catch(() => [])).some((x) => x.id === a.id && x.enabled)) return this.#halt(a, '오르카에서도 같은 자동화가 켜져 있어 멈췄습니다. 한쪽만 켜 주세요');
    const file = join(stateDir('autos'), `${a.id.replace(/[^\w-]/g, '')}.txt`);
    writeFileSync(file, a.prompt, { mode: 0o600 });
    // 지침은 여러 줄이라 치지 않고 파일로 건넨다
    a.ran = [{ term: await this.#do.open(a, `${shell.claude} ${a.args} "$(cat '${file}')"`), at: now }, ...a.ran].slice(0, 20);
    log('자동 처리', '');
  }

  /** 둘 다 켜져 있으면 같은 일을 두 세션이 집는다. 오르카 쪽이 꺼진 것을 보고 나서 켠다 */
  async turn(id: string, on: boolean): Promise<void> {
    const a = this.#all.find((x) => x.id === id);
    if (!a) throw new Error('없는 자동 처리입니다');
    if (on && this.orca()) {
      const theirs = async () => (await inOrca()).some((x) => x.id === id && x.enabled);
      if (await theirs()) await sys.run('orca', ['automations', 'edit', '--id', id, '--disabled', '--json']).catch(() => '');
      if (await theirs()) throw new Error('오르카 쪽이 꺼지지 않아 켜지 않았습니다. 오르카에서 먼저 꺼 주세요');
    }
    Object.assign(a, { on, bad: 0, why: '' }, on ? { at: 0, ran: a.ran.map((r) => ({ ...r, at: Math.min(r.at, Date.now() - WITHIN) })) } : {});
    log(on ? '자동 처리 켬' : '자동 처리 끔', '');
    this.#save();
    if (on) void this.tick();
  }
  orca = (): boolean => existsSync(ORCA_APP);

  /** 오르카에 걸어 두신 것을 꺼진 채로 옮겨 적는다. 「n분마다 살피고 있으면 띄우기」 꼴만 옮긴다 */
  async bring(): Promise<void> {
    for (const o of await inOrca()) {
      const every = Number(/^\*\/(\d+) \* \* \* \*$/.exec(o.rrule ?? '')?.[1]), folder = o.workspaceId?.split('::')[1];
      if (!every || !folder || !o.precheck?.command || this.#all.some((a) => a.id === o.id)) continue;
      this.#all.push({ id: o.id, name: o.name.replace(/\s*\(\d+분\)$/, ''), on: false, every, check: o.precheck.command, folder, args: o.extraAgentArgs ?? '', prompt: o.prompt.replace('Orca 자동화', 'ADE 자동 처리'), at: 0, bad: 0, why: '', ran: [] });
    }
    this.#save();
  }
}

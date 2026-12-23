// 상주 프로세스(host.ts)와 이야기하는 쪽. 없으면 띄우고, 돌고 있는 것은 모두 찾아 붙는다.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { createConnection, type Socket } from 'node:net';
import { join } from 'node:path';
import { startHost } from './boot.ts';
import type { Ask, Event, Info, Spec, Tag } from './host.ts';
import { stateDir } from './state.ts';

const HOST = new URL('./host.ts', import.meta.url).pathname;
/** 상주 프로세스는 자기 코드의 지문을 이름으로 쓴다. 코드가 바뀌면 새 세션만 새 프로세스로 가고, 돌던 세션은 끊기지 않는다 */
const current = () => `host-${createHash('sha256').update(readFileSync(HOST)).digest('hex').slice(0, 8)}.sock`;

export class Link {
  #sock: Socket;
  #n = 0;
  #wait = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  on: (e: Event) => void = () => {};
  closed: () => void = () => {};
  constructor(sock: Socket) {
    this.#sock = sock.setEncoding('utf8');
    let rest = '';
    sock.on('data', (chunk: unknown) => {
      const parts = (rest + chunk).split('\n');
      rest = parts.pop()!;
      for (const line of parts) {
        const m = JSON.parse(line) as Event | { n: number; error?: string };
        if ('ev' in m) { this.on(m); continue; }
        const w = this.#wait.get(m.n);
        this.#wait.delete(m.n);
        if (m.error) w?.no(new Error(m.error)); else w?.ok(m);
      }
    });
    sock.on('error', () => {});
    sock.on('close', () => { for (const w of this.#wait.values()) w.no(new Error('터미널을 붙들고 있는 프로세스와 끊겼습니다')); this.#wait.clear(); this.closed(); });
  }
  tell(m: Ask): void { if (!this.#sock.destroyed) this.#sock.write(`${JSON.stringify(m)}\n`); }
  ask<T>(m: Ask): Promise<T> {
    return new Promise((ok, no) => {
      if (this.#sock.destroyed) return no(new Error('터미널을 붙들고 있는 프로세스와 끊겼습니다'));
      const n = ++this.#n;
      this.#wait.set(n, { ok, no });
      this.#sock.write(`${JSON.stringify({ n, ...m })}\n`);
    });
  }
  close(): void { this.#sock.end(); }
}

const dial = (path: string) => new Promise<Link | null>((ok) => {
  const s = createConnection(path);
  s.once('connect', () => ok(new Link(s))).once('error', () => ok(null));
});

async function start(name: string): Promise<Link> {
  const path = join(stateDir(), name);
  await startHost(path);
  const l = await dial(path);
  if (!l) throw new Error('터미널을 붙들 프로세스에 붙지 못했습니다');
  return l;
}

/** 도는 상주 프로세스 모두에 붙는다. 새 터미널은 지금 코드의 것에 연다 */
export class Terms {
  #links = new Map<string, Link>();
  #home = new Map<string, string>(); // 터미널 번호 → 소켓 이름
  #opening: Promise<Link> | null = null;
  on: (e: Event) => void = () => {};

  #keep(name: string, l: Link): Link {
    this.#links.set(name, l);
    l.on = (e) => this.on(e);
    l.closed = () => { this.#links.delete(name); this.on({ ev: 'changed' }); };
    return l;
  }
  async #find(): Promise<void> {
    await Promise.all(readdirSync(stateDir()).filter((f) => /^host-.*\.sock$/.test(f) && !this.#links.has(f)).map(async (f) => {
      const l = await dial(join(stateDir(), f));
      if (l) this.#keep(f, l); else rmSync(join(stateDir(), f), { force: true });
    }));
  }
  async list(): Promise<Info[]> {
    await this.#find();
    const all = await Promise.all([...this.#links].map(async ([name, l]) => {
      const { list } = await l.ask<{ list: Info[] }>({ do: 'list' }).catch(() => ({ list: [] as Info[] }));
      for (const i of list) this.#home.set(i.id, name);
      // 옛 코드의 프로세스는 붙든 세션이 다 끝나면 내려보낸다
      if (name !== current() && !list.some((i) => i.exit === null)) l.tell({ do: 'bye' });
      return list;
    }));
    return all.flat();
  }
  async open(spec: Spec): Promise<Info> {
    await this.#find();
    const name = current();
    const l = this.#links.get(name) ?? await (this.#opening ??= start(name).then((x) => this.#keep(name, x)).finally(() => { this.#opening = null; }));
    const { info } = await l.ask<{ info: Info }>({ do: 'open', spec });
    this.#home.set(info.id, name);
    return info;
  }
  async #of(id: string): Promise<Link> {
    if (!this.#home.has(id)) await this.list();
    const l = this.#links.get(this.#home.get(id) ?? '');
    if (!l) throw new Error('없는 터미널입니다');
    return l;
  }
  type = async (id: string, d: string) => (await this.#of(id)).tell({ do: 'type', id, d });
  text = async (id: string, lines = 60, solid = false) => (await (await this.#of(id)).ask<{ text: string }>({ do: 'text', id, lines, solid })).text;
  tag = async (id: string, tag: Tag) => void await (await this.#of(id)).ask({ do: 'tag', id, tag });
  kill = async (id: string) => void await (await this.#of(id)).ask({ do: 'kill', id });
  drop = async (id: string) => void await (await this.#of(id)).ask({ do: 'drop', id });
  /** 화면 하나에 따로 붙이는 줄. 화면마다 밀린 양을 따로 세야 해서 연결을 나눈다 */
  async wire(id: string): Promise<Link> {
    await this.#of(id);
    const l = await dial(join(stateDir(), this.#home.get(id)!));
    if (!l) throw new Error('없는 터미널입니다');
    return l;
  }
  /** 붙은 줄만 놓는다. 터미널은 계속 돈다. bye 면 빈 상주 프로세스를 내려보낸다 */
  close(bye = false): void { for (const l of this.#links.values()) { l.closed = () => {}; if (bye) l.tell({ do: 'bye' }); l.close(); } this.#links.clear(); }
}

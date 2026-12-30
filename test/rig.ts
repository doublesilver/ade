// 서버를 통째로 세우는 시험 틀. 상태 폴더·집·Claude 를 모두 가짜로 바꿔, 진짜 세션과 계정을 건드리지 않는다.
import { mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Fates, Verdict } from '../src/judge.ts';
import { HOLD } from '../src/words.ts';
import { scratch } from './scratch.ts';

/** 판정 모델 대신, 마지막 보고(all 이면 모든 보고)에 적힌 「…까요?」 줄을 그대로 항목으로 만든다 */
export const simple = (all = false) => async (text: string): Promise<Verdict> => {
  const src = all ? text : text.split(/\[보고 \d+[^\]]*\]\n/).at(-1)!, items = [...new Set(src.split('\n').filter((l) => /까요\?$/.test(l)).map((l) => l.replace(/^\d+\. /, '')))];
  return { title: '크롤러 손보기', items: items.map((l) => ({ ask: l, quote: l, kind: '선택' as const, recommend: '', options: [], notes: [], deadline: '' })), plans: [], done: '준비를 마쳤습니다', running: '' };
};

/** 남은 물음 판정 대신: 아직이라고 적힌 것은 미루신 것, 마지막 말씀이 물음표로 끝나면 되물으신 것이고, 아니면 모두 정하신 것이다 */
export const plainly = async (text: string): Promise<Fates> => {
  const said = text.split('[은석님]\n').at(-1)!.split('\n\n[세션]\n')[0], held = said.split(HOLD)[1] ?? '', asks = text.split('\n\n')[0].split('\n').slice(1).map((l) => l.replace(/^\d+\. /, ''));
  return { items: asks.map((q, i) => ({ no: i + 1, fate: held.includes(`「${q}」`) ? '미룸' : /[?？]\s*$/.test(said) ? '되물음' : '정함' })) };
};

export async function rig(o: { ask?: (text: string) => Promise<Verdict>; fates?: (text: string) => Promise<Fates> } = {}) {
  const home = realpathSync(scratch());
  process.env.GYEOLJAE_STATE = join(home, 'state');
  for (const d of ['.claude/sessions', '.claude/projects/x', 'projects/가나', 'projects/다라']) mkdirSync(join(home, d), { recursive: true });
  const { sys } = await import('../src/live.ts'), { shell } = await import('../src/launch.ts'), { deps } = await import('../src/cards.ts');
  const { Hub } = await import('../src/hub.ts'), { Terms } = await import('../src/terms.ts'), { app } = await import('../src/server.ts');
  sys.home = home;
  sys.temp = [join(home, 'temp')];
  Object.assign(shell, { file: '/bin/sh', args: [], claude: `${process.execPath} ${import.meta.dirname}/fake-claude.mjs ${home}` });
  Object.assign(deps, { ask: o.ask ?? simple(), fates: o.fates ?? plainly });
  const terms = new Terms(), hub = new Hub(terms);
  const wait = async <T>(f: () => T | Promise<T>, what: string, ms = 8000): Promise<NonNullable<Awaited<T>>> => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) { const v = await f(); if (v) return v as NonNullable<Awaited<T>>; }
    throw new Error(`기다리다 그만둠: ${what}`);
  };
  const token = 'ab'.repeat(24);
  let port = 0, web: ReturnType<typeof app> | null = null;
  const serve = async () => {
    const { createConnection } = await import('node:net');
    // 남이 모든 주소(*)로 듣는 번호도 맥은 127.0.0.1 로 또 열어 준다. 열리는지가 아니라 붙는지를 본다
    const free = (p: number) => new Promise<boolean>((ok) => { const s = createConnection(p, '127.0.0.1', () => { s.destroy(); ok(false); }).on('error', () => ok(true)); });
    // 폰 문이 바로 다음 번호를 쓴다. 맥이 나눠 주는 번호(49152~)에서 고르면 다음 번호를 크롬의 연결이 먼저 가져간다
    do port = 20_000 + Math.floor(Math.random() * 20_000); while (!await free(port) || !await free(port + 1));
    web = app(port, hub, token);
    await new Promise<void>((ok) => web!.server.listen(port, '127.0.0.1', ok));
    return web;
  };
  const at = () => `http://127.0.0.1:${port}`;
  const post = async (what: string, body: object, headers: Record<string, string> = {}) => {
    const r = await fetch(`${at()}/api/${what}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: at(), 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const row = (term: string) => hub.view.rows.find((r) => r.term === term);
  const card = (term: string) => hub.board.cards.find((c) => c.terminal === term);
  return {
    home, hub, terms, token, serve, at, post, wait, row, card,
    /** 상주 프로세스의 번호. 이것만 끄면 맥이 꺼진 것과 같다 */
    hostPid: async (): Promise<number> => {
      const sock = join(home, 'state', readdirSync(join(home, 'state')).find((f) => /^host-.*sock$/.test(f))!);
      let pid = 0;
      // -b 가 없으면 응답 없는 공유 폴더 하나에 십몇 초씩 묶인다
      for (const l of (await sys.run('/usr/sbin/lsof', ['-b', '-w', '-a', '-U', '-c', 'node', '-Fpn'])).split('\n')) {
        if (l[0] === 'p') pid = Number(l.slice(1));
        else if (l === `n${sock}` && pid !== process.pid) return pid;
      }
      throw new Error('상주 프로세스를 찾지 못했습니다');
    },
    write: (name: string, v: unknown) => writeFileSync(join(home, name), typeof v === 'string' ? v : JSON.stringify(v)),
    /** 가짜 Claude 를 띄우고 쉬는 상태가 될 때까지 기다린다 */
    claude: async (folder = join(home, 'projects/가나'), extra: object = {}) => {
      const term = await hub.open({ folder, claude: true, ...extra });
      await wait(() => row(term)?.state === 'idle', '가짜 Claude 가 뜸');
      return term;
    },
    close: async () => { hub.stop(); web?.close(); for (const i of await terms.list()) await terms.drop(i.id); terms.close(true); },
  };
}

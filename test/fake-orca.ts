// 가짜 오르카: 진짜와 같은 표의 배치 기록, 오르카 환경을 물려받고 밖에서 도는 가짜 Claude, orca 명령의 답.
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawn, type IPty } from 'node-pty';
import type { rig } from './rig.ts';

const RULE = '─'.repeat(40), box = (draft: string) => ['Claude 의 답', RULE, `❯ ${draft}`, RULE, '  ? for shortcuts'];
export async function fakeOrca(r: Pick<Awaited<ReturnType<typeof rig>>, 'home' | 'wait'>) {
  const { sys } = await import('../src/live.ts'), { shell } = await import('../src/launch.ts');
  const dir = join(r.home, 'Library/Application Support/Orca/profiles/local-default'), path = join(dir, 'profile-state.db'), run = sys.run, bare = shell.claude;
  mkdirSync(dir, { recursive: true });
  const parts: [string[], unknown][] = [], ptys = new Map<string, IPty>();
  const o = {
    /** orca 명령을 부른 차례 */
    calls: [] as string[][],
    /** 터미널마다 화면. 없으면 빈 입력 칸이 보인다 */
    screens: new Map<string, { source: string; tail: string[]; draft?: string }>(),
    /** 화면을 읽는 순간에 할 일 */
    onRead: async (_term: string): Promise<void> => {},
    closes: true,
    /** 진짜는 입력 칸의 글을 화면에서 지우고 따로 준다 */
    draft: (term: string, text: string) => o.screens.set(term, { source: 'screen', tail: box(''), draft: text }),
    /** 오르카의 칸들. connected 는 그 칸에 셸이 살아 있는지 */
    panes: [] as { handle: string; tabId: string; leafId: string; connected: boolean }[],
    pane: (key: string, handle: string, connected: boolean) => { const [tabId, leafId] = key.split(':'); o.panes.push({ handle, tabId, leafId, connected }); },
    /** 배치 기록에 적는다. kind 와 그 번호는 진짜와 같다 */
    write: (kind: string, id: string, payload: unknown) => {
      parts.push([[kind, id], payload]);
      rmSync(path, { force: true });
      const db = new DatabaseSync(path);
      db.exec('create table profile_state_document_parts(domain text, part_key text, ordinal integer, payload text, content_hash text)');
      for (const [i, [key, v]] of parts.entries()) db.prepare('insert into profile_state_document_parts values(?,?,?,?,?)').run('workspaceSession', JSON.stringify(key), i, JSON.stringify(v), '');
      db.close();
    },
    asleep: (key: string, sid: string, cwd: string, agent = 'claude', connected = false) => { o.pane(key, `term_asleep-${key.replace(':', '-')}`, connected); o.write('sleepingAgentSessionsByPaneKey', key, { paneKey: key, tabId: key.split(':')[0], agent, providerSession: { id: sid, cwd }, updatedAt: 1000 }); },
    /** 오르카의 칸에서 Claude 를 띄운다 */
    claude: async (key: string, term: string, folder: string, first = '첫 일') => {
      const p = spawn('/bin/sh', ['-c', `exec ${bare}`], { cwd: folder, cols: 120, rows: 40, env: { PATH: process.env.PATH!, ORCA_PANE_KEY: key, ORCA_TERMINAL_HANDLE: term, SECRET: '새면-안-됨' } });
      ptys.set(term, p);
      o.pane(key, term, true);
      const reg = () => { try { return JSON.parse(readFileSync(join(r.home, '.claude/sessions', `${p.pid}.json`), 'utf8')) as { sessionId: string; status: string }; } catch { return null; } };
      await r.wait(() => reg()?.status === 'idle', '오르카에서 뜸');
      const say = async (text: string) => { p.write(text); await new Promise((ok) => setTimeout(ok, 80)); p.write('\r'); };
      if (first) { await say(first); await r.wait(() => { try { return reg()?.status === 'idle' && readFileSync(join(r.home, '.claude/projects/x', `${reg()!.sessionId}.jsonl`), 'utf8').includes('다 했습니다'); } catch { return false; } }, '답함'); }
      return { pid: p.pid, sid: reg()!.sessionId, say, status: () => reg()?.status };
    },
    end: () => { sys.run = run; for (const p of ptys.values()) try { p.kill('SIGKILL'); } catch { /* 이미 꺼짐 */ } },
  };
  sys.run = async (cmd, args) => {
    if (!cmd.endsWith('/orca')) return run(cmd, args);
    o.calls.push(args);
    if (args[1] === 'list') return JSON.stringify({ ok: true, result: { terminals: o.panes } });
    const term = args[args.indexOf('--terminal') + 1];
    if (args[1] === 'read') { await o.onRead(term); return JSON.stringify({ ok: true, result: { terminal: o.screens.get(term) ?? { source: 'screen', tail: box('') } } }); }
    if (args[1] === 'close') { ptys.get(term)?.kill('SIGHUP'); return JSON.stringify({ ok: o.closes }); }
    throw new Error('모르는 명령');
  };
  return o;
}
export const leaf = (leafId: string) => ({ type: 'leaf', leafId });
export const split = (direction: 'vertical' | 'horizontal', first: object, second: object, ratio?: number) => ({ type: 'split', direction, first, second, ratio });

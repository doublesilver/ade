// 대화 기록을 읽어 세션들에게 건네는 것: 한 세션의 최근 말과, 모든 기록에서 낱말 찾기. 도구 결과와 비밀값은 뺀다.
import { execFile } from 'node:child_process';
import { open, readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { sys } from './live.ts';
import { mask } from './mask.ts';

export type Said = { at: number; role: 'user' | 'assistant'; text: string; cwd: string };
type Line = { type?: string; isSidechain?: boolean; isMeta?: boolean; timestamp?: string; cwd?: string; message?: { content?: string | { type: string; text?: string }[] } };

function said(raw: string): Said | null {
  if (!raw.includes('"type":"assistant"') && !raw.includes('"type":"user"')) return null;
  let o: Line;
  try { o = JSON.parse(raw) as Line; } catch { return null; }
  if ((o.type !== 'user' && o.type !== 'assistant') || o.isSidechain || o.isMeta) return null;
  const c = o.message?.content, text = (typeof c === 'string' ? c : (c ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n')).trim();
  return text ? { at: Date.parse(o.timestamp ?? '') || 0, role: o.type, text: mask(text), cwd: o.cwd ?? '' } : null;
}

/** 마지막 n 마디. 큰 기록은 끝의 8MB 만 읽는다 */
export async function last(path: string, n: number): Promise<{ said: Said[]; more: boolean }> {
  const f = await open(path, 'r');
  try {
    const size = (await f.stat()).size, from = Math.max(0, size - 8 * 1024 * 1024), { buffer } = await f.read(Buffer.alloc(size - from), 0, size - from, from);
    const all = buffer.toString('utf8').split('\n').flatMap((l) => said(l) ?? []);
    return { said: all.slice(-n), more: all.length > n || from > 0 };
  } finally { await f.close(); }
}

export type Hit = { sid: string; path: string; cwd: string; at: number; role: Said['role']; snippet: string };
const holds = (files: string[], words: string) => new Promise<string[]>((ok) => {
  execFile('/usr/bin/grep', ['-l', '-i', '-F', '-e', words, '--', ...files], { maxBuffer: 8 * 1024 * 1024, timeout: 60_000, env: { LC_ALL: 'C' } }, (_e, out) => ok(out.split('\n').filter(Boolean)));
});
/** 최근에 쓴 기록부터 뒤져 세션마다 마지막으로 나온 자리 하나를 준다. 색인은 두지 않는다. ms 를 넘기면 거기까지 찾은 것을 준다 */
export async function search(words: string, o: { limit: number; since?: number; path?: string; ms?: number }): Promise<{ hits: Hit[]; whole: boolean }> {
  const root = join(sys.home, '.claude', 'projects'), end = Date.now() + (o.ms ?? 25_000), low = words.toLowerCase(), slug = o.path?.replace(/[^a-zA-Z0-9]/g, '-');
  const files = (await Promise.all((await readdir(root).catch(() => [])).filter((d) => !slug || d === slug || d.startsWith(`${slug}-`)).map(async (d) => Promise.all((await readdir(join(root, d)).catch(() => [])).filter((f) => f.endsWith('.jsonl')).map((f) => stat(join(root, d, f)).then((s) => ({ p: join(root, d, f), m: s.mtimeMs }), () => ({ p: '', m: 0 }))))))).flat()
    .filter((f) => f.p && f.m >= (o.since ?? 0)).sort((a, b) => b.m - a.m), hits: Hit[] = [];
  // 기록에는 따옴표와 줄바꿈이 JSON 꼴로 적혀 있다
  const raw = JSON.stringify(words).slice(1, -1);
  for (let i = 0; i < files.length; i += 40) {
    if (Date.now() > end) return { hits, whole: false };
    const part = files.slice(i, i + 40).map((f) => f.p), has = new Set(await holds(part, raw));
    for (const p of part) {
      if (!has.has(p)) continue;
      // 도구 결과에만 나온 것은 대화에 나온 것이 아니다
      const s = (await last(p, Infinity)).said.findLast((x) => x.text.toLowerCase().includes(low) && x.at >= (o.since ?? 0));
      if (!s) continue;
      const at = s.text.toLowerCase().indexOf(low), from = Math.max(0, at - 80);
      hits.push({ sid: basename(p, '.jsonl'), path: p, cwd: s.cwd, at: s.at, role: s.role, snippet: `${from ? '…' : ''}${s.text.slice(from, at + words.length + 120)}`.replace(/\s+/g, ' ') });
      if (hits.length >= o.limit) return { hits, whole: false };
    }
  }
  return { hits, whole: true };
}

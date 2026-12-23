// 세션에 글을 넣고, 정말 접수됐는지까지 본다. 터미널에 쓴 것과 Claude 가 받은 것은 다르다.
import { open, stat } from 'node:fs/promises';
import type { Live } from './live.ts';
import { LEAD, needsLead } from './words.ts';

/** left: 글은 들어갔는데 Enter 를 치지 못해 입력 칸에 남아 있음 · unknown: 쳤지만 접수를 확인하지 못함 */
export type Sent = { how: 'sent' | 'left' | 'unknown' | 'refused'; why: string };
export type Door = {
  /** 등록부에서 지금 다시 읽은 이 터미널의 세션 */
  live(): Promise<Live | undefined>;
  type(d: string): Promise<void>;
  /** 화면 아래쪽. 흐린 글자는 뺀 것 */
  screen(): Promise<string>;
  /** 그 세션의 대화 기록 파일 */
  path(sid: string): Promise<string | null>;
};

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const squeeze = (s: string) => s.replace(/\s+/g, '');
/** 터미널을 조종하는 글자는 버린다. 줄바꿈과 탭만 남긴다 */
export const clean = (s: string) => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').trim();

/** 입력 칸. 화면 맨 아래 두 줄금 사이에 있고, 위 줄금에는 세션 이름이 적히기도 한다. 기록 보기(Ctrl+O)나 셸 명령 칸(!)이면 null */
export function box(screen: string): { draft: string; stashed: boolean } | null {
  const ls = screen.split('\n'), to = ls.findLastIndex((l) => /^─{10,}$/.test(l.trim())), from = ls.slice(0, Math.max(to, 0)).findLastIndex((l) => /^─{3}.*─$/.test(l.trim()));
  if (from < 0 || !ls[from + 1].startsWith('❯')) return null;
  return { draft: ls.slice(from + 1, to).join('\n').slice(1).trim(), stashed: !!ls[from - 1]?.includes('draft stashed') };
}
/** 맨 앞의 ! 는 셸 명령으로 실행되고, 맨 끝의 \ 는 Enter 를 줄바꿈으로 바꾼다. 한 칸 띄우면 둘 다 글자로만 읽힌다 */
const plain = (s: string) => `${s.startsWith('!') ? ' ' : ''}${s}${s.endsWith('\\') ? ' ' : ''}`;

/** 기록에 새로 붙은 줄 가운데 보낸 글이 사람 글로 들어 있는지. 일하는 중이면 줄 선 글(queue-operation)로 남는다 */
async function arrived(path: string, from: number, text: string): Promise<boolean> {
  const f = await open(path, 'r');
  try {
    const size = (await f.stat()).size - from;
    if (size <= 0) return false;
    const buf = Buffer.alloc(size), want = squeeze(text), head = want.slice(0, 80), tail = want.slice(-40);
    await f.read(buf, 0, size, from);
    return buf.toString('utf8').split('\n').some((l) => {
      if (!l.includes('"type":"user"') && !l.includes('"enqueue"')) return false;
      try {
        const o = JSON.parse(l) as { content?: unknown; message?: { content?: unknown } }, c = o.message?.content ?? o.content;
        const body = squeeze(Array.isArray(c) ? c.map((b: { text?: string }) => b.text ?? '').join('') : String(c ?? ''));
        return body.includes(head) && body.includes(tail);
      } catch { return false; }
    });
  } finally { await f.close(); }
}

const lines = new Map<string, Promise<unknown>>();
/** 한 터미널에는 한 번에 하나씩만 쓴다. 둘이 함께 쓰면 글이 섞인다 */
export function send(term: string, text: string, door: Door): Promise<Sent> {
  const next = (lines.get(term) ?? Promise.resolve()).then(() => put(clean(text), door), () => put(clean(text), door));
  lines.set(term, next);
  void next.finally(() => { if (lines.get(term) === next) lines.delete(term); }).catch(() => {});
  return next;
}

async function put(text: string, door: Door): Promise<Sent> {
  if (!text) return { how: 'refused', why: '보낼 글이 없습니다' };
  const l = await door.live();
  if (!l) return { how: 'refused', why: '그 터미널에 Claude 가 떠 있지 않습니다' };
  // 허락 창에서는 Enter 가 곧 승인이다. 은석님이 보지 않으신 명령이 실행된다
  if (l.status === 'waiting') return { how: 'refused', why: '고르는 창이 떠 있어 글을 넣지 않았습니다. 터미널에서 직접 골라 주세요' };
  const look = async () => box(await door.screen()), until = async (f: () => Promise<boolean>) => { for (let i = 0; i < 40; i++) { if (await f()) return true; await sleep(40); } return false; };
  const now = await look();
  if (!now) return { how: 'refused', why: '입력 칸이 보이지 않아 넣지 않았습니다. 기록 보기나 셸 명령 칸(!)이 열려 있는지 터미널에서 봐 주세요' };
  if (now.draft) {
    // 치워 두는 자리는 하나뿐이다. 이미 찼는데 또 치우면 먼저 것이 사라진다
    if (now.stashed) return { how: 'refused', why: '입력 칸에 쓰다 만 글이 있고 치워 두신 글도 있어 넣지 않았습니다. 둘 중 하나를 터미널에서 먼저 정리해 주세요' };
    await door.type('\x13'); // 이 글이 나가면 Claude 가 되돌려 놓는다. 빈 칸에서 누르면 거꾸로 치워 둔 글이 튀어나오므로 글이 있을 때만 누른다
    if (!await until(async () => (await look())?.draft === '')) return { how: 'refused', why: '입력 칸에 쓰다 만 글을 치우지 못해 넣지 않았습니다' };
  }
  const path = await door.path(l.sid), from = path ? (await stat(path)).size : 0;
  await door.type(needsLead(text) ? `${LEAD}\x1b[200~${text}\x1b[201~` : `\x1b[200~${plain(text)}\x1b[201~`);
  const shown = await until(async () => !!(await look())?.draft), again = await door.live();
  if (!again || again.status === 'waiting') return { how: 'left', why: '글을 넣는 사이 창이 떠서 보내지 않았습니다. 글은 입력 칸에 남아 있습니다' };
  if (!shown) return { how: 'left', why: '넣은 글이 입력 칸에 보이지 않아 보내지 않았습니다. 터미널에서 확인해 주세요' };
  await door.type('\r');
  for (let i = 0; i < 30; i++) {
    await sleep(100);
    const now = await door.live(), p = path ?? (now ? await door.path(now.sid) : null);
    // /clear 처럼 대화를 바꾸는 명령은 기록에 남지 않고 번호가 바뀐다
    if (now && now.sid !== l.sid && text.startsWith('/')) return { how: 'sent', why: '' };
    if (p && await arrived(p, from, text).catch(() => false)) return { how: 'sent', why: '' };
  }
  const word = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, ''), left = word((await look().catch(() => null))?.draft ?? '');
  if (left && word(text).endsWith(left.slice(-20))) return { how: 'left', why: '글이 입력 칸에 남아 있습니다. 터미널에서 Enter 를 눌러 주세요' };
  // /status 처럼 창만 여는 명령은 기록에 남지 않는다. 입력 칸을 떠났으면 실행된 것이다
  if (text.startsWith('/')) return { how: 'sent', why: '' };
  // 다시 치면 같은 답이 두 번 들어갈 수 있다. 모른다고만 말한다
  return { how: 'unknown', why: '보냈지만 받았는지 확인하지 못했습니다. 터미널에서 확인해 주세요' };
}

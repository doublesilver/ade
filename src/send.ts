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
  /** 그 세션의 대화 기록 파일 */
  path(sid: string): Promise<string | null>;
};

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const squeeze = (s: string) => s.replace(/\s+/g, '');
/** 터미널을 조종하는 글자는 버린다. 줄바꿈과 탭만 남긴다 */
export const clean = (s: string) => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').trim();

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
        const o = JSON.parse(l) as { content?: unknown; message?: { content?: unknown } }, body = squeeze(JSON.stringify(o.message?.content ?? o.content ?? '').replace(/\\n|\\t/g, '').replace(/\\(["\\])/g, '$1'));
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
  const path = await door.path(l.sid), from = path ? (await stat(path)).size : 0;
  await door.type('\x13'); // 쓰다 만 글을 치워 둔다. 이 글이 나가면 Claude 가 되돌려 놓는다
  await sleep(60);
  await door.type(`${needsLead(text) ? LEAD : ''}\x1b[200~${text}\x1b[201~`);
  await sleep(80);
  const again = await door.live();
  if (!again || again.status === 'waiting') return { how: 'left', why: '글을 넣는 사이 창이 떠서 보내지 않았습니다. 글은 입력 칸에 남아 있습니다' };
  await door.type('\r');
  for (let i = 0; i < 30; i++) {
    await sleep(100);
    const now = await door.live(), p = path ?? (now ? await door.path(now.sid) : null);
    if (p && await arrived(p, from, text).catch(() => false)) return { how: 'sent', why: '' };
  }
  // 다시 치면 같은 답이 두 번 들어갈 수 있다. 모른다고만 말한다
  return { how: 'unknown', why: '보냈지만 받았는지 확인하지 못했습니다. 터미널에서 확인해 주세요' };
}

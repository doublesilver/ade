// 세션에 글을 넣고, 정말 접수됐는지까지 본다. 터미널에 쓴 것과 Claude 가 받은 것은 다르다.
import { open, stat } from 'node:fs/promises';
import type { Live } from './live.ts';
import { inTurn, prompt, squeeze } from './prompt.ts';
import { LEAD, lead, PASTED } from './words.ts';

/** left: 글은 들어갔는데 Enter 를 치지 못해 입력 칸에 남아 있음 · unknown: 쳤지만 접수를 확인하지 못함 */
export type Sent = {
  how: 'sent' | 'left' | 'unknown' | 'refused'; why: string;
  /** 하던 일이 끝나면 읽도록 Claude 안에 줄만 서 있다. 그 전에 Claude 가 꺼지면 이 말은 사라진다 */
  queued?: boolean;
};
export type Door = {
  /** 등록부에서 지금 다시 읽은 이 터미널의 세션 */
  live(): Promise<Live | undefined>;
  type(d: string): Promise<void>;
  /** 화면 아래쪽. 흐린 글자는 뺀 것 */
  screen(): Promise<string>;
  /** 그 세션의 대화 기록 파일 */
  path(sid: string): Promise<string | null>;
  /** 은석님이 이 터미널에 마지막으로 자판을 치신 때 */
  keyed(): number;
};

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** 터미널을 조종하는 글자와, Claude 가 받으며 버리는 보이지 않는 글자는 뺀다. 줄바꿈과 탭만 남긴다. 메신저에서 옮긴 글에는 글 방향 표시가 자주 섞여 있다.
 *  맥의 파일 이름은 한글이 자모로 풀려 있어, Claude 가 적는 대로 합쳐 둔다 */
export const clean = (s: string) => s.normalize('NFC').replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200e\u200f\u202a-\u202e\u2061-\u206f\ufeff\ufff9-\ufffb\p{Co}]/gu, '').trim();
/** 맨 앞의 ! 는 셸 명령으로 실행되고, 맨 끝의 \ 는 Enter 를 줄바꿈으로 바꾼다. 한 칸 띄우면 둘 다 글자로만 읽힌다 */
export const plain = (s: string) => `${s.startsWith('!') ? ' ' : ''}${s}${s.endsWith('\\') ? ' ' : ''}`;
const paste = (s: string) => `\x1b[200~${s}\x1b[201~`;
/** 그림 경로만 있는 줄. Claude 가 그림으로 바꿔 「[Image #1]」로 적는다 */
const PICTURES = /^[^\S\n]*(?:(?:\\.|[^\s\\])+\.(?:png|jpe?g|gif|webp)(?=\s|$)[^\S\n]*)+$/gim, MARK = /\[Image #\d+\]/g;
/** Claude 는 보이지 않는 글자를 빼고, 붙여 넣은 여러 줄은 꼬리표로 감싸 적는다. 그림 자리와 앞에 친 한 줄까지 걷어 내야 보낸 글만 남는다 */
const bare = (s: string) => squeeze(s.replace(PASTED, '').replace(PICTURES, '').replace(MARK, '')).replace(/[\u200b-\u200d\u2060]/g, '').replace(squeeze(LEAD), '');
/** 화면에서 읽은 글은 테두리나 기호가 섞이므로 글자만 견준다 */
const core = (s: string) => bare(s).replace(/[^\p{L}\p{N}]/gu, '');

/** 기록에 적힌 글(all)이 보낸 글인가. 「네」 같은 짧은 답은 마침 온 작업 알림 속에도 같은 글자가 있을 수 있다. 그림만 보내셨으면 견줄 글이 없으므로, 글이 없는 도구 결과와 헷갈리지 않게 한다 */
export function isIt(all: string, text: string): boolean {
  const body = bare(all), want = bare(text);
  return !!all.trim() && (want.length < 20 ? body === want : body.includes(want.slice(0, 80)) && body.includes(want.slice(-40)));
}

/** 기록에 새로 붙은 줄 가운데 보낸 글이 사람 글로 들어 있는지. 일하는 중이면 줄 선 글(queue-operation)로만 남는다 */
async function arrived(path: string, from: number, text: string): Promise<'read' | 'queued' | null> {
  const f = await open(path, 'r');
  try {
    const size = (await f.stat()).size - from;
    if (size <= 0) return null;
    const buf = Buffer.alloc(size);
    await f.read(buf, 0, size, from);
    let got: 'queued' | null = null;
    for (const l of buf.toString('utf8').split('\n')) {
      const read = l.includes('"type":"user"');
      if (!read && !l.includes('"enqueue"')) continue;
      try {
        const o = JSON.parse(l) as { content?: unknown; message?: { content?: unknown } }, c = o.message?.content ?? o.content;
        if (!isIt(Array.isArray(c) ? c.map((b: { text?: string }) => b.text ?? '').join('') : String(c ?? ''), text)) continue;
        if (read) return 'read';
        got = 'queued';
      } catch { /* 깨진 줄 */ }
    }
    return got;
  } finally { await f.close(); }
}

/** sid 는 이 글을 쓰실 때 보시던 대화다 */
export const send = (term: string, sid: string, text: string, door: Door): Promise<Sent> => inTurn(term, async () => {
  let typed = false;
  try { return await put(sid, clean(text), { ...door, type: (d) => { typed ||= d !== '\x13'; return door.type(d); } }); }
  // 친 뒤에 끊겼으면 갔는지 모른다. 「못 보냄」이라 하면 다시 보내시게 된다
  catch (e) { return typed ? { how: 'unknown', why: `보내는 중에 끊겨 받았는지 모릅니다. 터미널에서 확인해 주세요 (${(e as Error).message})` } : { how: 'refused', why: (e as Error).message }; }
});

async function put(sid: string, text: string, door: Door): Promise<Sent> {
  const no = (why: string): Sent => ({ how: 'refused', why }), left = (why: string): Sent => ({ how: 'left', why });
  if (!text) return no('보낼 글이 없습니다');
  const l = await door.live();
  if (!l) return no('그 터미널에 Claude 가 떠 있지 않습니다');
  // 차례를 기다리는 사이에도 대화는 바뀐다(/clear). 옛 물음에 하신 승인이 아무 맥락 없는 새 대화로 가면 안 된다
  if (l.sid !== sid) return no('그사이 이 칸의 대화가 바뀌었습니다. 다시 보고 보내 주세요');
  // 허락 창에서는 Enter 가 곧 승인이다. 은석님이 보지 않으신 명령이 실행된다
  if (l.status === 'waiting') return no('고르는 창이 떠 있어 글을 넣지 않았습니다. 터미널에서 직접 골라 주세요');
  if (l.odd) return no(`이 앱이 모르는 상태(${l.odd})라 글을 넣지 않았습니다. 터미널에서 직접 쳐 주세요`);
  const look = async () => prompt(await door.screen()), until = async (f: () => Promise<boolean>, n = 40) => { for (let i = 0; i < n; i++) { if (await f()) return true; await sleep(40); } return false; };
  const now = await look();
  if (now.draft === null || now.shell) return no('입력 칸이 보이지 않아 넣지 않았습니다. 기록 보기, 하위 일꾼 화면, 셸 명령 칸(!)이 열려 있는지 터미널에서 봐 주세요');
  if (now.draft) {
    // 치워 두는 자리는 하나뿐이다. 이미 찼는데 또 치우면 먼저 것이 사라진다
    if (now.stashed) return no('입력 칸에 쓰다 만 글이 있고 치워 두신 글도 있어 넣지 않았습니다. 둘 중 하나를 터미널에서 먼저 정리해 주세요');
    await door.type('\x13'); // 이 글이 나가면 Claude 가 되돌려 놓는다. 빈 칸에서 누르면 거꾸로 치워 둔 글이 튀어나오므로 글이 있을 때만 누른다
    if (!await until(async () => (await look()).draft === '')) return no('입력 칸에 쓰다 만 글을 치우지 못해 넣지 않았습니다');
  }
  const path = await door.path(sid), from = path ? (await stat(path)).size : 0, first = lead(text), at = Date.now();
  await door.type(first ? first + paste(first === LEAD ? text : text.slice(first.length)) : paste(plain(text)));
  // 그림은 읽는 데 시간이 걸리고, 그동안 누른 Enter 는 버려진다. 그림 뒤에 들어가는 글의 끝이 보일 때까지 기다린다
  const pictures = text.search(PICTURES) >= 0, tail = core(text).slice(-12), whole = (d: string) => (tail ? core(d).includes(tail) || d.includes('[Pasted text') : d.search(MARK) >= 0);
  if (pictures) await until(async () => whole((await look()).draft ?? ''), 250);
  const shown = await until(async () => !!(await look()).draft), again = await door.live();
  if (!again) return left('글을 넣는 사이 Claude 가 꺼져 보내지 못했습니다');
  if (again.sid !== sid) return left('글을 넣는 사이 대화가 바뀌어 보내지 않았습니다. 글은 입력 칸에 남아 있습니다');
  if (again.status === 'waiting') return left('글을 넣는 사이 창이 떠서 보내지 않았습니다. 글은 입력 칸에 남아 있습니다');
  if (!shown) return left('넣은 글이 입력 칸에 보이지 않아 보내지 않았습니다. 터미널에서 확인해 주세요');
  if (door.keyed() > at) return left('글을 넣는 사이 자판을 치셔서 보내지 않았습니다. 입력 칸을 보고 Enter 를 눌러 주세요');
  await door.type('\r');
  /** 「/」로 시작하는 쓰다 만 글은 Claude 가 되돌려 놓지 않는다. 두면 하나뿐인 치워 두는 자리를 계속 차지한다 */
  const sent = async (queued = false): Promise<Sent> => {
    if (now.draft!.startsWith('/')) { const p = await look(); if (p.draft === '' && p.stashed) await door.type('\x13'); }
    return { how: 'sent', why: '', ...(queued ? { queued } : {}) };
  };
  for (let i = 0; i < 30; i++) {
    await sleep(100);
    const cur = await door.live(), p = path ?? (cur ? await door.path(cur.sid) : null);
    // /clear 처럼 대화를 바꾸는 명령은 기록에 남지 않고 번호가 바뀐다
    if (cur && cur.sid !== sid && text.startsWith('/')) return sent();
    const got = p && await arrived(p, from, text).catch(() => null);
    if (got) return sent(got === 'queued');
  }
  const rest = (await look().catch(() => null))?.draft ?? '';
  if (core(rest) ? core(text).endsWith(core(rest).slice(-20)) : !core(text) && rest.search(MARK) >= 0) return left('글이 입력 칸에 남아 있습니다. 터미널에서 Enter 를 눌러 주세요');
  // /status 처럼 창만 여는 명령은 기록에 남지 않는다. 입력 칸을 떠났으면 실행된 것이다
  if (text.startsWith('/')) return sent();
  // 다시 치면 같은 답이 두 번 들어갈 수 있다. 모른다고만 말한다
  return { how: 'unknown', why: '보냈지만 받았는지 확인하지 못했습니다. 터미널에서 확인해 주세요' };
}

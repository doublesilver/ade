// 맥 문(server.ts)과 폰 문(phone.ts)이 함께 쓰는 것.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { stateDir } from './state.ts';

const hash = (s: string) => createHash('sha256').update(s).digest();
/** 길이가 다르거나 한글이 섞여 와도 견줄 수 있게 해시로 견준다 */
export const same = (a: string, b: string) => a !== '' && timingSafeEqual(hash(a), hash(b));
export class Refuse extends Error {
  code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
}
export async function body(req: IncomingMessage, max: number): Promise<Buffer> {
  const all: Buffer[] = [];
  let n = 0;
  for await (const c of req as AsyncIterable<Buffer>) { if ((n += c.length) > max) throw new Refuse(413, '너무 큽니다'); all.push(c); }
  return Buffer.concat(all);
}
/** csp 는 문마다 다르다. 스크립트는 우리 파일만 돈다 */
export const replier = (csp: () => string) => {
  const reply = (res: ServerResponse, code: number, type: string, data: string | Buffer) => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': `default-src 'none'; script-src 'self'; ${csp()}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` });
    res.end(data);
  };
  return { reply, json: (res: ServerResponse, code: number, v: unknown) => reply(res, code, 'application/json; charset=utf-8', JSON.stringify(v ?? {})), plain: (res: ServerResponse, code: number, s: string) => reply(res, code, 'text/plain; charset=utf-8', s) };
};

export const PICTURE: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
/** 그림마다 파일 맨 앞에 적힌 표시 */
const HEAD: Record<string, RegExp> = { png: /^\x89PNG/, jpg: /^\xff\xd8\xff/, gif: /^GIF8/, webp: /^RIFF[\s\S]{4}WEBP/ };
/** 붙여 넣은 그림. Claude 가 파일 자리로 읽어 가며, 이레 지나면 지운다 */
export async function savePicture(req: IncomingMessage): Promise<string> {
  const type = req.headers['content-type'] ?? '';
  if (!Object.hasOwn(PICTURE, type)) throw new Refuse(415, '이 그림 형식은 붙일 수 없습니다');
  const d = await body(req, 30 * 1024 * 1024), dir = stateDir('pictures'), week = Date.now() - 7 * 86400_000;
  if (!HEAD[PICTURE[type]].test(d.subarray(0, 12).toString('latin1'))) throw new Refuse(415, '그림 파일이 아닙니다');
  for (const f of readdirSync(dir)) if (statSync(join(dir, f)).mtimeMs < week) rmSync(join(dir, f));
  const path = join(dir, `${Date.now()}-${randomBytes(3).toString('hex')}.${PICTURE[type]}`);
  writeFileSync(path, d, { mode: 0o600 });
  return path;
}

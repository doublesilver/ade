// 폰으로 알림 보내기(Web Push). 본문은 폰만 풀 수 있게 잠그고(RFC 8291), 보내는 쪽이 우리라는 서명을 붙인다(VAPID, RFC 8292).
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';

/** 폰이 알려 준 받을 자리 */
export type Sub = { endpoint: string; p256dh: string; auth: string };
export type Vapid = { pub: string; key: { kty: string; crv: string; x: string; y: string; d: string } };
/** 시험에서 바꿔 끼우는 자리 */
export const net = { fetch: (url: string, o: RequestInit) => fetch(url, o), again: 5000 };

const b64 = (b: Uint8Array | string) => Buffer.from(b).toString('base64url');
const raw = (s: string) => Buffer.from(s, 'base64url');
export function vapid(): Vapid {
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }) as Vapid['key'];
  return { pub: b64(Buffer.concat([Buffer.of(4), raw(key.x), raw(key.y)])), key };
}

/** 알려진 푸시 서비스만. 아무 주소나 받으면 폰 열쇠 하나로 이 맥이 사내망의 아무 곳에나 요청을 보내게 된다 */
const HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'];
export function checked(v: unknown): Sub {
  const s = v as { endpoint?: unknown; p256dh?: unknown; auth?: unknown } | null, no = () => new Error('알림을 받을 주소로 쓸 수 없습니다');
  if (typeof s?.endpoint !== 'string' || typeof s.p256dh !== 'string' || typeof s.auth !== 'string' || s.endpoint.length > 2000 || !URL.canParse(s.endpoint)) throw no();
  const u = new URL(s.endpoint);
  if (u.protocol !== 'https:' || u.port || u.username || u.password || !HOSTS.includes(u.hostname)) throw no();
  if (raw(s.auth).length !== 16 || raw(s.p256dh).length !== 65 || raw(s.p256dh)[0] !== 4) throw no();
  // 곡선 위에 없는 점이면 여기서 걸린다. 받아 두면 보낼 때마다 실패한다
  try { const e = createECDH('prime256v1'); e.generateKeys(); e.computeSecret(raw(s.p256dh)); } catch { throw no(); }
  return { endpoint: u.href, p256dh: s.p256dh, auth: s.auth };
}

/** aes128gcm 으로 잠근다. seed 는 RFC 의 예시와 견줄 때만 준다 */
export function seal(text: string, to: Pick<Sub, 'p256dh' | 'auth'>, seed?: { key: string; salt: string }): Buffer {
  const ec = createECDH('prime256v1'), salt = seed ? raw(seed.salt) : randomBytes(16), theirs = raw(to.p256dh);
  if (seed) ec.setPrivateKey(raw(seed.key)); else ec.generateKeys();
  const ours = ec.getPublicKey(), hkdf = (ikm: Uint8Array, s: Uint8Array, info: Uint8Array | string, n: number) => Buffer.from(hkdfSync('sha256', ikm, s, info, n));
  const ikm = hkdf(ec.computeSecret(theirs), raw(to.auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]), 32);
  const c = createCipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  // 뒤의 2 는 마지막 조각이라는 표시다
  return Buffer.concat([salt, size, Buffer.of(ours.length), ours, c.update(Buffer.concat([Buffer.from(text), Buffer.of(2)])), c.final(), c.getAuthTag()]);
}

/** 연락처 칸은 푸시 회사가 읽는다. 은석님 주소도 맥 이름도 적지 않는다 */
const WHO = 'mailto:ade@example.com';
export function ticket(endpoint: string, v: Vapid, now = Date.now()): string {
  const head = `${b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: WHO }))}`;
  return `vapid t=${head}.${b64(sign('sha256', Buffer.from(head), { key: createPrivateKey({ key: v.key, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }))}, k=${v.pub}`;
}

/** 보낸다. gone 은 폰이 더는 받지 않는 자리라는 뜻이라, 부른 쪽이 지운다. topic 이 같으면 아직 못 받은 옛 알림을 새것이 갈음한다 */
export async function push(to: Sub, v: Vapid, message: object, topic: string): Promise<'ok' | 'gone' | 'failed'> {
  for (let n = 0; n < 2; n++) {
    if (n) await new Promise((ok) => setTimeout(ok, net.again));
    // 넘겨주는 주소(redirect)를 따라가면 위에서 막은 곳으로도 간다
    const r = await net.fetch(to.endpoint, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000), body: new Uint8Array(seal(JSON.stringify(message), to)), headers: { 'content-type': 'application/octet-stream', 'content-encoding': 'aes128gcm', ttl: '43200', urgency: 'high', topic, authorization: ticket(to.endpoint, v) } }).catch(() => null);
    await r?.body?.cancel().catch(() => {});
    if (r?.status === 404 || r?.status === 410) return 'gone';
    if (r?.ok) return 'ok';
    if (r && r.status < 500 && r.status !== 429) return 'failed';
  }
  return 'failed';
}

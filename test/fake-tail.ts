// 가짜 Tailscale. 진짜 명령은 하나도 돌리지 않고, 시킨 것을 적어 두며, 앞에 서는 HTTPS 문이 붙이는 머리글을 흉내 낸다.
import { tail } from '../src/tail.ts';

export const HOST = 'mymac.tail0000.ts.net', LOGIN = 'owner@example.com';
/** 은석님 계정으로 붙은 기계들. 폰 하나, 다른 폰 하나, 매장 윈도우 하나 */
export const PHONE = ['100.64.0.7', 'fd7a:115c:a1e0::7'], OTHER = ['100.64.0.8', 'fd7a:115c:a1e0::8'], STORE = ['100.64.0.9', 'fd7a:115c:a1e0::9'];
export const net = {
  /** 돌린 명령들 */
  ran: [] as string[], serve: {} as Record<string, unknown>, up: true, cert: true, host: HOST,
  /** 답하지 않게 할 명령의 앞머리 */
  dead: '',
};
export const ours = (port: number, host = HOST) => ({ TCP: { 443: { HTTPS: true } }, Web: { [`${host}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } } });
const node = (name: string, OS: string, TailscaleIPs: string[]) => ({ HostName: name, DNSName: `${name}.tail0000.ts.net.`, OS, TailscaleIPs, UserID: 1 });
/** 바꿔 끼우기 전의 진짜 */
export const real = tail.run;
tail.run = async (args) => {
  const cmd = args.join(' ');
  net.ran.push(cmd);
  if (net.dead && cmd.startsWith(net.dead)) throw new Error('Tailscale 이 답하지 않습니다');
  if (cmd === 'status --json') return JSON.stringify({ BackendState: net.up ? 'Running' : 'Stopped', CertDomains: net.cert ? [net.host] : null, Self: { ...node('mymac', 'macOS', ['100.64.0.1']), DNSName: `${net.host}.` }, User: { 1: { LoginName: LOGIN } }, Peer: { a: node('galaxy', 'android', PHONE), b: node('other', 'android', OTHER), c: node('store', 'windows', STORE) } });
  if (cmd === 'serve status --json') return JSON.stringify(net.serve);
  const m = /^serve --bg --https=443 http:\/\/127\.0\.0\.1:(\d+)$/.exec(cmd);
  if (m) { net.serve = ours(Number(m[1]), net.host); return ''; }
  if (cmd === 'serve --https=443 off') {
    // 진짜(1.104.7)는 지금 이름으로 건 것만 찾는다
    if (!(net.serve.Web as object | undefined)?.hasOwnProperty(`${net.host}:443`)) throw new Error('Tailscale 이 답하지 않거나 거절했습니다 (error: handler does not exist)');
    net.serve = {};
    return '';
  }
  throw new Error(`모르는 명령: ${cmd}`);
};
/** serve 가 넘기며 붙이는 머리글 */
export const via = (ip: string) => ({ host: HOST, 'x-forwarded-for': ip, 'x-forwarded-proto': 'https', 'x-forwarded-host': HOST, 'tailscale-user-login': LOGIN, 'tailscale-user-name': 'Owner' });

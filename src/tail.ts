// Tailscale 에 묻고 시키는 곳. 폰은 tailnet 안에서만 이 맥에 닿고(serve), 인터넷에는 열지 않는다(funnel 은 쓰지 않는다).
import { execFile } from 'node:child_process';

/** 앱만 깔면 터미널에 tailscale 이라는 명령은 없다. 안내할 때도 이 자리를 적는다 */
export const BIN = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
/** 시험에서 바꿔 끼우는 자리 */
export const tail = {
  run: (args: string[]): Promise<string> => new Promise((ok, no) => {
    // 상태 폴더를 바꿔 띄운 것은 시험이나 개발이다. 은석님의 진짜 설정을 건드리면 안 된다
    if (process.env.GYEOLJAE_STATE && args[0] === 'serve' && args[1] !== 'status') return no(new Error('시험 중인 서버라 Tailscale 설정을 바꾸지 않습니다'));
    // 앱 안의 실행 파일이라, 이 값이 없으면 터미널 밖에서는 명령이 아니라 앱으로 뜬다
    execFile(BIN, args, { timeout: 15_000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, TAILSCALE_BE_CLI: '1' } }, (e, out, err) => {
      if (!e) return ok(out);
      no(new Error((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'Tailscale 앱이 깔려 있지 않습니다' : `Tailscale 이 답하지 않거나 거절했습니다${err.trim() ? ` (${err.trim().split('\n')[0].slice(0, 200)})` : ''}`));
    });
  }),
};

type Node = { DNSName: string; HostName: string; OS: string; TailscaleIPs?: string[]; UserID: number; Tags?: string[] };
type Status = { BackendState: string; Self: Node; Peer?: Record<string, Node>; User?: Record<string, { LoginName: string }>; CertDomains?: string[] };
const status = async () => JSON.parse(await tail.run(['status', '--json'])) as Status;

/** 이 맥의 tailnet 이름과 주인 계정 */
export async function me(): Promise<{ host: string; login: string }> {
  const s = await status(), host = (s.Self?.DNSName ?? '').replace(/\.$/, ''), login = s.User?.[s.Self?.UserID]?.LoginName ?? '';
  if (s.BackendState !== 'Running') throw new Error('Tailscale 이 꺼져 있습니다. 메뉴 막대에서 켜 주세요');
  if (!host || !login) throw new Error('Tailscale 에서 이 맥의 이름이나 계정을 읽지 못했습니다');
  if (!s.CertDomains?.includes(host)) throw new Error('이 tailnet 은 HTTPS 인증서가 꺼져 있습니다. Tailscale 관리 화면의 DNS 에서 켜 주세요');
  return { host, login };
}
/** 이 주소를 쓰는 기기. 폰은 IPv4 와 IPv6 가운데 아무 쪽으로나 오므로 주소를 모두 받아 둔다 */
export async function nodeAt(ip: string): Promise<{ name: string; os: string; ips: string[] } | null> {
  const n = Object.values((await status()).Peer ?? {}).find((p) => p.TailscaleIPs?.includes(ip));
  return n ? { name: n.DNSName.split('.')[0] || n.HostName, os: n.OS, ips: n.TailscaleIPs! } : null;
}

type Serve = { TCP?: Record<string, { HTTPS?: boolean }>; Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>; AllowFunnel?: Record<string, boolean>; Foreground?: Record<string, Serve> };
/** 443 을 지금 누가 쓰는가: 비었음 · 우리 것 · 다른 것. 다른 것이면 절대 덮지 않는다 */
export async function serving(host: string, port: number): Promise<'free' | 'ours' | 'other'> {
  const c = JSON.parse(await tail.run(['serve', 'status', '--json']) || '{}') as Serve | null, at = `${host}:443`;
  const used = (x: Serve) => !!x.TCP?.['443'] || Object.keys(x.Web ?? {}).some((k) => k.endsWith(':443')) || Object.entries(x.AllowFunnel ?? {}).some(([k, on]) => on && k.endsWith(':443'));
  if (!c) return 'free';
  if (Object.values(c.Foreground ?? {}).some(used)) return 'other';
  if (!used(c)) return 'free';
  const webs = Object.keys(c.Web ?? {}).filter((k) => k.endsWith(':443')), paths = c.Web?.[at]?.Handlers ?? {};
  const ours = c.TCP?.['443']?.HTTPS === true && webs.length === 1 && webs[0] === at && Object.keys(paths).join() === '/' && paths['/'].Proxy?.replace(/\/$/, '') === `http://127.0.0.1:${port}`;
  // 인터넷에서도 열리는 상태(funnel)면 우리가 연 모양이 아니다
  return ours && !Object.entries(c.AllowFunnel ?? {}).some(([k, on]) => on && k.endsWith(':443')) ? 'ours' : 'other';
}
export const serve = (port: number) => tail.run(['serve', '--bg', '--https=443', `http://127.0.0.1:${port}`]);
export const unserve = () => tail.run(['serve', '--https=443', 'off']);

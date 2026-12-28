// 폰 화면 시험의 틀: 맥 화면 하나와 폰 화면 하나를 같은 크롬에 띄우고, 그 사이에 tailscale serve 를 흉내 낸 HTTPS 문을 세운다.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { HOST, PHONE, via } from './fake-tail.ts';
import { page, sleep } from './page.ts';
import { scratch } from './scratch.ts';

const js = JSON.stringify;
export async function phonePage(o: Parameters<typeof page>[0] = {}) {
  const dir = scratch('tls-'), cert = join(dir, 'c.pem'), key = join(dir, 'k.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2', '-subj', `/CN=${HOST}`, '-keyout', key, '-out', cert], { stdio: 'ignore' });
  /** down: 신호 없음 · deaf: 말은 맥에 닿는데 답이 오지 않음(이 길로 시작하는 요청만) */
  const line = { ip: PHONE[0], down: false, deaf: '', seen: [] as string[] }, socks = new Set<Duplex>();
  let to = 0;
  const heads = (h: Record<string, unknown>) => { const { host: _, ...rest } = h; for (const k of Object.keys(rest)) if (/^(tailscale-|x-forwarded-)/.test(k)) delete rest[k]; return { ...rest, ...via(line.ip) } as Record<string, string>; };
  const front = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    line.seen.push(`${req.method} ${req.url}`);
    const mute = line.deaf && req.url!.startsWith(line.deaf);
    const q = request({ host: '127.0.0.1', port: to, path: req.url, method: req.method, headers: heads(req.headers) }, (x) => { if (mute) { x.resume(); x.on('end', () => req.socket.destroy()); return; } res.writeHead(x.statusCode!, x.headers); x.pipe(res); });
    q.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(q);
  });
  front.on('connection', (s) => { if (line.down) return void s.destroy(); socks.add(s); s.on('close', () => socks.delete(s)); s.on('error', () => {}); });
  front.on('upgrade', (req, sock, head) => {
    const q = request({ host: '127.0.0.1', port: to, path: req.url, headers: heads(req.headers) });
    q.on('upgrade', (x, up) => {
      sock.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(x.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      up.write(head);
      up.pipe(sock).pipe(up);
      for (const [a, b] of [[up, sock], [sock, up]]) { a.on('error', () => b.destroy()); a.on('close', () => b.destroy()); }
    });
    q.on('response', (x) => sock.end(`HTTP/1.1 ${x.statusCode} no\r\n\r\n`));
    q.on('error', () => sock.destroy());
    q.end();
  });
  await new Promise<void>((ok) => front.listen(0, '127.0.0.1', ok));
  const p = await page({ ...o, args: [`--host-resolver-rules=MAP ${HOST}:443 127.0.0.1:${(front.address() as AddressInfo).port}`, '--ignore-certificate-errors'] });
  to = Number(new URL(p.at()).port) + 1;
  const w = await p.c.another('about:blank');
  const size = async (width: number, height: number, dark = false) => {
    await w.cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
    await w.cmd('Emulation.setTouchEmulationEnabled', { enabled: true });
    await w.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
  };
  await size(412, 915);
  await w.cmd('Emulation.setFocusEmulationEnabled', { enabled: true });
  /** 손가락으로 누른다 */
  const tap = async (sel: string, text = '') => {
    const find = `[...document.querySelectorAll(${js(sel)})].find((e) => e.checkVisibility() && e.textContent.includes(${js(text)}))`;
    await w.until(`!!${find}`);
    const [x, y] = await w.js(`(() => { const e = ${find}; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    await w.cmd('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await w.cmd('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  return {
    ...p, phone: p.web.phone, w, line, size, tap, sleep,
    cut: () => { line.down = true; for (const s of socks) s.destroy(); },
    type: (text: string) => w.cmd('Input.insertText', { text }),
    text: () => w.js(`document.querySelector('.out textarea')?.value`) as Promise<string | undefined>,
    see: (text: string, ms?: number) => w.until(`document.body.innerText.includes(${js(text)})`, ms),
    /** 맥에서 여는 스위치를 켜고 QR 을 띄워, 찍은 주소로 폰에서 들어온다 */
    join: async () => {
      // 열린 세션이 없으면 go() 는 화면이 다 뜨기 전에도 끝난다
      await p.c.until(`!!document.querySelector('#phones').onclick`);
      await p.click('#phones');
      await p.click('.toggle');
      await p.c.until(`document.querySelector('.toggle').getAttribute('aria-checked') === 'true'`);
      await p.press('QR 띄우기', 'dialog');
      await p.c.until(`!!document.querySelector('.qr')`);
      const url = await scan(p.c);
      await w.cmd('Page.navigate', { url });
      await w.until(`!!document.querySelector('.code')`);
      return url;
    },
    allow: async () => { await p.c.until(`!!document.querySelector('dialog .code')`); await p.press('연결하기', 'dialog'); await w.until(`document.querySelector('#gate').hidden && !document.querySelector('#asks').innerText.includes('잇는 중')`); },
    shot: async (path: string, of: { cmd: typeof w.cmd } = w) => writeFileSync(path, Buffer.from((await of.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64')),
    end: async () => { w.close(); front.close(); for (const s of socks) s.destroy(); await p.end(); },
  };
}
const READ = `ObjC.import('CoreImage'); ObjC.import('Foundation');
function run([p]) { const f = $.CIDetector.detectorOfTypeContextOptions($.CIDetectorTypeQRCode, $(), $()).featuresInImage($.CIImage.imageWithContentsOfURL($.NSURL.fileURLWithPath(p))); return f.count ? ObjC.unwrap(f.objectAtIndex(0).messageString) : ''; }`;
/** 화면을 찍어 맥의 QR 해독기로 읽는다. 폰 카메라가 하는 일이다 */
export async function scan(c: { cmd(m: string, p?: object): Promise<any> }): Promise<string> {
  const file = join(scratch('qr-'), 'q.png');
  writeFileSync(file, Buffer.from((await c.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const out = execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', READ, file], { encoding: 'utf8' }).trim();
  if (!out) throw new Error('QR 을 읽지 못했습니다');
  return out;
}

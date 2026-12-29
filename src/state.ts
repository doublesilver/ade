// 이 맥에만, 본인만 읽을 수 있게(0600) 남기는 작은 기록들. 보고 전문은 저장하지 않는다. 판정 결과에는 물음 문장이 가린 채로 들어 있다.
import { createHmac, randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function stateDir(sub = ''): string {
  const d = join(process.env.GYEOLJAE_STATE ?? join(homedir(), '.local', 'state', 'gyeoljae'), sub);
  if (!existsSync(d)) mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}
const dir = () => stateDir();
/** 쓰다 만 파일이 남지 않게 다른 이름으로 쓰고 바꿔 넣는다 */
function save(name: string, s: string): void {
  const p = join(dir(), name);
  writeFileSync(`${p}.tmp`, s, { mode: 0o600 });
  renameSync(`${p}.tmp`, p);
  if (WHAT[name]) spare(p, s);
}
const spared = new Map<string, number>();
/** 맥이 갑자기 꺼지면 방금 쓴 파일이 빈 채로 남을 수 있다. 잃으면 안 되는 것은 5분에 한 번, 디스크에 닿은 것까지 확인한 사본을 둔다 */
function spare(p: string, s: string): void {
  if (Date.now() - (spared.get(p) ?? 0) < 300_000) return;
  try {
    const f = openSync(`${p}.spare.tmp`, 'w', 0o600);
    try { writeFileSync(f, s); fsyncSync(f); } finally { closeSync(f); }
    renameSync(`${p}.spare.tmp`, `${p}.spare`);
    spared.set(p, Date.now());
  } catch { /* 본 것은 적혔다 */ }
}

/** 화면 맨 위에 보일 탈: 읽지 못해 옆으로 치운 파일과, 적지 못한 파일 */
export const trouble = new Map<string, string>();
const WHAT: Record<string, string> = { 'tabs.json': '열어 두신 세션의 배치와 이름을', 'autos.json': '자동 처리 목록을', 'answered.json': '이미 답하신 물음의 표시를', 'dismissed.json': '치우신 카드의 표시를', 'shown.json': '아직 정하지 않으신 물음의 목록을', 'hands.json': '다른 세션이 띄운 대화의 표시를' };
/** 파일 하나가 깨졌다고 도는 세션을 모두 못 보게 되면 안 된다. 깨진 것은 옆에 두고 빈 것으로 시작한다 */
export function readState<T>(name: string, none: T): T {
  const p = join(dir(), name), load = (file: string): T | null => {
    try { const v = JSON.parse(readFileSync(file, 'utf8')) as T; return v && typeof v === typeof none && Array.isArray(v) === Array.isArray(none) ? v : null; } catch { return null; }
  };
  if (!existsSync(p)) return none;
  const v = load(p);
  if (v) return v;
  const aside = `${name}.broken-${Date.now()}`, old = WHAT[name] ? load(`${p}.spare`) : null;
  renameSync(p, join(dir(), aside));
  if (WHAT[name]) trouble.set(`읽기 ${name}`, `${WHAT[name]} 읽지 못해 ${old ? `${new Date(statSync(`${p}.spare`).mtimeMs).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}에 적어 둔 사본으로 되돌렸습니다. 그 뒤에 바뀐 것은 빠져 있습니다` : '빈 것으로 시작했습니다'}. 읽지 못한 파일은 ${aside} 로 남겨 두었습니다`);
  return old ?? none;
}
export const writeState = (name: string, v: unknown): void => save(name, JSON.stringify(v));
/** 디스크가 차서 못 적어도 하던 일은 계속한다. 못 적었다는 것은 화면에 보인다 */
export function keep(name: string, v: unknown): void {
  try { writeState(name, v); trouble.delete(`적기 ${name}`); } catch (e) { trouble.set(`적기 ${name}`, `${WHAT[name] ?? name} 디스크에 적지 못했습니다. 지금 앱을 끄면 잃습니다 (${(e as Error).message})`); }
}
/** 화면을 여는 열쇠. 서버를 다시 켜도 열어 둔 화면이 끊기지 않게 파일에 둔다 */
export function secret(): string {
  const p = join(dir(), 'token'), now = existsSync(p) ? readFileSync(p, 'utf8') : '';
  // 빈 파일을 열쇠로 쓰면 아무에게나 열린다
  if (/^[0-9a-f]{48}$/.test(now)) return now;
  save('token', randomBytes(24).toString('hex'));
  return readFileSync(p, 'utf8');
}
/** 표를 만드는 열쇠. 화면 열쇠(token)를 새로 내도 돌던 세션의 표는 맞아야 해서 따로 둔다 */
function sealKey(): string {
  const p = join(dir(), 'seal'), read = () => (existsSync(p) ? readFileSync(p, 'utf8') : ''), whole = (k: string) => /^[0-9a-f]{48}$/.test(k);
  const now = read();
  if (whole(now)) return now;
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, randomBytes(24).toString('hex'), { mode: 0o600 });
  // rename 은 덮어써서, 동시에 처음 만든 둘이 서로 다른 열쇠를 쥘 수 있다. link 는 먼저 놓은 것이 남는다. rename 은 깨진 것을 갈 때만 쓴다
  try { linkSync(tmp, p); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    if (!whole(read())) renameSync(tmp, p);
  }
  rmSync(tmp, { force: true });
  return read();
}
/** 그 터미널 안에서 부른 명령임을 보이는 표. 번호만 바꿔 적은 명령이 남의 세션 행세를 하지 못한다 */
export const sealOf = (term: string): string => createHmac('sha256', sealKey()).update(`seal ${term}`).digest('hex').slice(0, 32);
/** 쓰임을 재기 위한 한 줄 기록: 언제, 무엇을, 어느 세션(앞 8자)에. 내용은 남기지 않는다 */
export function log(what: string, sid: string): void {
  try { appendFileSync(join(dir(), 'events.jsonl'), `${JSON.stringify({ t: Date.now(), what, sid: sid.slice(0, 8) })}\n`, { mode: 0o600 }); } catch { /* 디스크가 차도 하던 일은 한다 */ }
}

/** 물음마다 붙이는 표시. 반년이 지나면 잊는다. 한 달을 그대로 둔 세션도 있어, 일찍 잊으면 치우신 물음이 돌아온다 */
class Marks<T extends { t: number }> {
  #file: string;
  #all: Record<string, T> | null = null;
  constructor(file: string) { this.#file = file; }
  #load() { return (this.#all ??= readState<Record<string, T>>(this.#file, {})); }
  get(key: string): T | null { return this.#load()[key] ?? null; }
  set(keys: string[], v: T): void { this.#save({ ...this.#load(), ...Object.fromEntries(keys.map((k) => [k, v])) }); }
  drop(which: (key: string, v: T) => boolean): void { this.#save(Object.fromEntries(Object.entries(this.#load()).filter(([k, v]) => !which(k, v)))); }
  #save(all: Record<string, T>): void {
    const old = (k: string) => Date.now() - (k.startsWith('n|') ? 1 : 180) * 86400_000, kept = Object.fromEntries(Object.entries(all).filter(([k, v]) => v.t > old(k)));
    // 적지 못했으면 표시하지 않은 것이다. 메모리만 바뀌면 보내지도 않은 답이 「보내는 중」으로 묶인다
    writeState(this.#file, kept);
    this.#all = kept;
  }
}
export type Reason = '이미 처리함' | '물음이 아님';
/** 은석님이 치우신 카드와 거기 보인 것들(putKeys). stuck 은 세션이 멈췄다는 것도 보고 치우셨는가다 */
export const put = new Marks<{ why: Reason; t: number; stuck?: boolean }>('dismissed.json');
/** 이미 답을 보낸 물음. 한 물음에 두 번 보내지 않는다. t 는 보내기 시작한 때라, 기록에 그 뒤의 말씀이 있으면 읽은 것이다. 「n|번호」는 화면이 보내기마다 붙인 한 번짜리 번호다 */
export const answered = new Marks<{ how: 'sent' | 'left' | 'unknown'; why: string; t: number }>('answered.json');

// 이 맥에만, 본인만 읽을 수 있게(0600) 남기는 작은 기록들. 보고 전문은 저장하지 않는다. 판정 결과에는 물음 문장이 가린 채로 들어 있다.
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function stateDir(sub = ''): string {
  const d = join(process.env.GYEOLJAE_STATE ?? join(homedir(), '.local', 'state', 'gyeoljae'), sub);
  if (!existsSync(d)) mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}
const dir = () => stateDir();
export function readState<T>(name: string, none: T): T {
  const p = join(dir(), name);
  if (!existsSync(p)) return none;
  return JSON.parse(readFileSync(p, 'utf8')) as T;
}
export function writeState(name: string, v: unknown): void {
  const p = join(dir(), name);
  writeFileSync(`${p}.tmp`, JSON.stringify(v), { mode: 0o600 });
  renameSync(`${p}.tmp`, p);
}
/** 화면을 여는 열쇠. 서버를 다시 켜도 열어 둔 화면이 끊기지 않게 파일에 둔다 */
export function secret(): string {
  const p = join(dir(), 'token');
  if (!existsSync(p)) writeFileSync(p, randomBytes(24).toString('hex'), { mode: 0o600 });
  return readFileSync(p, 'utf8');
}
/** 쓰임을 재기 위한 한 줄 기록: 언제, 무엇을, 어느 세션(앞 8자)에. 내용은 남기지 않는다. */
export const log = (what: string, sid: string) => appendFileSync(join(dir(), 'events.jsonl'), `${JSON.stringify({ t: Date.now(), what, sid: sid.slice(0, 8) })}\n`, { mode: 0o600 });

/** 물음마다 붙이는 표시. 30일 지나면 잊는다 */
class Marks<T extends { t: number }> {
  #file: string;
  #all: Record<string, T> | null = null;
  constructor(file: string) { this.#file = file; }
  #load() { return (this.#all ??= readState<Record<string, T>>(this.#file, {})); }
  get(key: string): T | null { return this.#load()[key] ?? null; }
  set(keys: string[], v: T): void { this.#save({ ...this.#load(), ...Object.fromEntries(keys.map((k) => [k, v])) }); }
  drop(which: (key: string) => boolean): void { this.#save(Object.fromEntries(Object.entries(this.#load()).filter(([k]) => !which(k)))); }
  #save(all: Record<string, T>): void {
    const month = Date.now() - 30 * 86400_000;
    this.#all = Object.fromEntries(Object.entries(all).filter(([, v]) => v.t > month));
    writeState(this.#file, this.#all);
  }
}
export type Reason = '이미 처리함' | '물음이 아님';
/** 은석님이 치우신 카드와 물음 */
export const put = new Marks<{ why: Reason; t: number }>('dismissed.json');
/** 이미 답을 보낸 물음. 한 물음에 두 번 보내지 않는다 */
export const answered = new Marks<{ how: 'sent' | 'left' | 'unknown'; why: string; t: number }>('answered.json');

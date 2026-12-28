// 서버와 잇는 줄 하나. 끊기면 스스로 다시 붙고, 보던 터미널은 지금 화면부터 다시 받는다.
import type { Card } from '../src/cards.ts';
import type { Event } from '../src/host.ts';
import type { View } from '../src/hub.ts';
import type { PhoneView } from '../src/phone.ts';
import { dial } from './key.ts';

export type TermEvent = Exclude<Event, { ev: 'changed' }>;
export type Tell = { do: 'type'; id: string; d: string } | { do: 'size'; id: string; cols: number; rows: number } | { do: 'ack'; id: string; size: number };
/** 터미널 밖의 소식. cards 에는 바뀐 카드만 온다 */
export type News = { ev: 'hello'; build: string } | { ev: 'view'; view: View; more?: boolean } | { ev: 'board'; order: string[]; cards: Card[]; error: string } | { ev: 'phone'; phone: PhoneView };
type Any = TermEvent | News | { ev: 'gone'; id: string };

export class Wire {
  #ws: WebSocket | null = null;
  #subs = new Map<string, (e: TermEvent) => void>();
  #wait = 300;
  #look: object | null = null;
  on: (e: News) => void = () => {};
  /** 붙었는지. 끊긴 동안 친 글자는 버려지므로 화면이 알려야 한다 */
  state: (up: boolean) => void = () => {};

  constructor() { this.#open(); }
  #open(): void {
    const ws = this.#ws = dial();
    ws.onopen = () => {
      this.#wait = 300;
      this.state(true);
      if (this.#look) this.#send(this.#look);
      for (const id of this.#subs.keys()) this.#send({ do: 'watch', id });
    };
    ws.onmessage = (m) => {
      const e = JSON.parse(m.data as string) as Any;
      if (e.ev === 'hello' || e.ev === 'view' || e.ev === 'board' || e.ev === 'phone') return this.on(e);
      // 상주 프로세스와의 줄이 잠깐 끊긴 것이면 다시 이어진다. 터미널이 정말 없어졌으면 목록에 그렇게 나온다
      if (e.ev === 'gone') return void setTimeout(() => { if (this.#subs.has(e.id)) this.#send({ do: 'watch', id: e.id }); }, 1000);
      this.#subs.get(e.id)?.(e);
    };
    ws.onclose = () => { this.state(false); setTimeout(() => this.#open(), this.#wait); this.#wait = Math.min(this.#wait * 2, 3000); };
  }
  /** 줄을 새로 잇는다. 폰이 잠들었다 깨면 죽은 줄도 한참 동안 붙은 것으로 보인다 */
  again(): void { const old = this.#ws; if (old) { old.onclose = old.onmessage = old.onopen = null; old.close(); } this.state(false); this.#open(); }
  /** 아주 끊는다 */
  end(): void { if (this.#ws) { this.#ws.onclose = this.#ws.onmessage = null; this.#ws.close(); } }
  get up(): boolean { return this.#ws?.readyState === WebSocket.OPEN; }
  #send(m: object): void { if (this.up) this.#ws!.send(JSON.stringify(m)); }
  tell(m: Tell): void { this.#send(m); }
  /** 지금 무엇을 보고 있는지. 다시 붙으면 다시 알린다 */
  look(terms: string[], front: boolean): void { this.#look = { do: 'look', terms, front }; this.#send(this.#look); }
  watch(id: string, on: (e: TermEvent) => void): () => void {
    this.#subs.set(id, on);
    this.#send({ do: 'watch', id });
    return () => { if (this.#subs.get(id) !== on) return; this.#subs.delete(id); this.#send({ do: 'unwatch', id }); };
  }
}

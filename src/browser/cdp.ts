// 크롬 개발자 규약(CDP)의 작은 손님. 파이프(상주)와 웹소켓(명령·화면) 둘 다 이것으로 말한다.
export class BrowserError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

export type Cdp = {
  send(method: string, params?: object, sessionId?: string, ms?: number): Promise<any>;
  on(listener: (method: string, params: any, sessionId?: string) => void): void;
  /** 받은 메시지 한 건을 먹인다 */
  feed(text: string): void;
  close(): void;
};

export function cdp(write: (text: string) => void, close: () => void): Cdp {
  let id = 0;
  const pending = new Map<number, { ok(v: any): void; no(e: Error): void }>();
  const listeners: ((method: string, params: any, sessionId?: string) => void)[] = [];
  return {
    send(method, params = {}, sessionId, ms = 30_000) {
      return new Promise((ok, no) => {
        const n = ++id, timer = setTimeout(() => { pending.delete(n); no(new BrowserError('browser_timeout', `Browser did not answer ${method}`)); }, ms);
        pending.set(n, { ok: (v) => { clearTimeout(timer); ok(v); }, no: (e) => { clearTimeout(timer); no(e); } });
        write(JSON.stringify({ id: n, method, params, sessionId }));
      });
    },
    on: (listener) => { listeners.push(listener); },
    feed(text) {
      const m = JSON.parse(text);
      if (m.id === undefined) { for (const l of listeners) l(m.method, m.params, m.sessionId); return; }
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p?.no(new BrowserError('browser_error', `CDP error (${m.error.code}): ${m.error.message}`));
      else p?.ok(m.result);
    },
    // 답을 기다리던 것의 시계가 남으면 명령이 끝나지 않는다
    close() {
      for (const p of pending.values()) p.no(new BrowserError('browser_error', 'Browser connection closed'));
      pending.clear();
      close();
    },
  };
}

export async function connect(url: string): Promise<Cdp> {
  const socket = new WebSocket(url), c = cdp((t) => socket.send(t), () => socket.close());
  socket.addEventListener('message', (e) => c.feed(String(e.data)));
  await new Promise<void>((ok, no) => {
    const timer = setTimeout(() => no(new Error('timeout')), 3000);
    socket.addEventListener('open', () => { clearTimeout(timer); ok(); });
    socket.addEventListener('error', () => { clearTimeout(timer); no(new Error('connect failed')); });
  });
  return c;
}

/** 탭 하나에 붙는다. 돌려주는 함수는 그 탭에만 말한다 */
export async function attach(c: Cdp, targetId: string) {
  const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
  return { sessionId: sessionId as string, send: (method: string, params?: object, ms?: number) => c.send(method, params, sessionId, ms) };
}

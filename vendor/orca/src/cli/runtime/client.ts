// ADE 대체: 런타임 서버 대신 src/computer/provider.ts 가 이 모양으로 답한다.
import type { RuntimeRpcSuccess } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope.ts';

export type RuntimeClient = {
  call<T>(method: string, params: Record<string, unknown>, options?: { timeoutMs?: number }): Promise<RuntimeRpcSuccess<T>>;
};

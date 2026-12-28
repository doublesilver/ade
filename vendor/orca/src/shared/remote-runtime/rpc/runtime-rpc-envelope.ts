// ADE 대체(오르카 원본 아님): CLI 가 읽는 응답 봉투의 타입만 남겼다.
export type RuntimeRpcSuccess<TResult> = { id: string; ok: true; result: TResult; _meta: { runtimeId: string | null } };

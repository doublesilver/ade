// ADE 대체: 기다리기(wait)가 쓰는 것만. 오류를 찍는 일은 src/computer/main.ts 가 한다.
export function cliErrorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

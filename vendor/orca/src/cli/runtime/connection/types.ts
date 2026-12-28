// ADE 대체: 원본에서 오류 클래스만. data 는 nextSteps 를 싣는다.
import { RuntimeClientError as ProviderClientError } from '../../../main/computer/runtime-client-error.ts';

export class RuntimeClientError extends ProviderClientError {
  readonly data: unknown;

  constructor(code: string, message: string, data?: unknown) {
    super(code, message);
    this.data = data;
  }
}

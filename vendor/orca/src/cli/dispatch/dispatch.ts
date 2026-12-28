// ADE 대체: computer 처리기가 받는 것만.
import type { RuntimeClient } from '../runtime/client.ts';

export type CommandHandler = (context: {
  flags: Map<string, string | boolean>;
  client: RuntimeClient;
  cwd: string;
  json: boolean;
}) => Promise<void>;

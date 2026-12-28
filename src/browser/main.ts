// `orca <브라우저 명령>` 의 들머리. bin/orca 가 `node src/browser/main.ts <argv 전부>` 로 부른다. 서버 없이 돈다.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { help, parse, validate } from './args.ts';
import { BrowserError } from './cdp.ts';
import { handlers } from './commands.ts';
import { formatEffects } from './format.ts';
import { ade, ready } from './state.ts';
import { disconnect, owner } from './tabs.ts';

// `| head` 로 받는 쪽이 먼저 닫아도 조용히 끝낸다
process.stdout.on('error', () => {});

/** 정품의 runtimeId 자리. 상태 폴더마다 하나다 */
function runtimeId(): string {
  const file = ade('runtime-id');
  if (!existsSync(file)) try { writeFileSync(file, randomUUID(), { flag: 'wx', mode: 0o600 }); } catch { /* 다른 명령이 먼저 적었다 */ }
  return readFileSync(file, 'utf8') || randomUUID();
}
async function stdin(): Promise<string> {
  if (process.stdin.isTTY) throw new BrowserError('invalid_argument', 'stdin payload requested but stdin is a TTY');
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const parsed = parse(process.argv.slice(2)), asJson = parsed.flags.has('json');
let runtime: string | null = null, id = 'local';
try {
  if (parsed.help) console.log(help(parsed));
  else {
    validate(parsed);
    ready();
    runtime = runtimeId();
    id = randomUUID();
    // 남의 번호를 적은 것이면 크롬을 띄우기 전에 거절한다
    owner();
    const out = await handlers[parsed.path]({ id, flags: parsed.flags, stdin });
    console.log(asJson ? JSON.stringify({ id, ok: true, result: out.result, _meta: { runtimeId: runtime } }, null, 2) : out.text(out.result) + formatEffects(out.result));
    if (out.failed) process.exitCode = 1;
  }
} catch (e) {
  const code = e instanceof BrowserError ? e.code : 'runtime_error', message = e instanceof Error ? e.message : String(e), data = (e as { data?: { nextSteps?: string[] } }).data;
  // 인자 잘못은 정품처럼 아무것도 부르지 않은 것으로 적는다
  if (code === 'invalid_argument') { id = 'local'; runtime = null; }
  if (asJson) console.log(JSON.stringify({ id, ok: false, error: { code, message, ...data ? { data } : {} }, _meta: { runtimeId: runtime } }, null, 2));
  else console.error([message, ...(data?.nextSteps ?? []).map((s) => `Next step: ${s}`)].join('\n'));
  process.exitCode = 1;
} finally {
  disconnect();
}

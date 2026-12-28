import type { ComputerAppQuery } from '../../shared/computer/computer-use-runtime-types.ts'
import type { RuntimeClient } from '../runtime/client.ts'
import { RuntimeClientError } from '../runtime/connection/types.ts'
import { getOptionalStringFlag, getRequiredStringFlag } from '../arguments/flags.ts'
import { getBrowserWorktreeSelector } from '../workspace-selection/workspace-selector.ts'

export type ComputerCliTarget = {
  session?: string
  worktree?: string
  app: ComputerAppQuery
}

export async function getComputerCommandTarget(
  flags: Map<string, string | boolean>,
  cwd: string,
  client: RuntimeClient
): Promise<ComputerCliTarget> {
  const app = getRequiredStringFlag(flags, 'app')
  const session = getOptionalStringFlag(flags, 'session')
  const worktree = getOptionalStringFlag(flags, 'worktree')
  if (session && worktree) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Computer-use targeting accepts either --session or --worktree, not both'
    )
  }
  if (session) {
    return { session, app }
  }
  return {
    app,
    worktree: await getBrowserWorktreeSelector(flags, cwd, client)
  }
}

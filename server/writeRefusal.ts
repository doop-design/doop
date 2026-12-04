import { AsyncLocalStorage } from 'node:async_hooks'

/** An agent's write refused before anything of it was saved, carrying what to tell the agent.
 *  Thrown inside the write, so the operation's write boundary (server/journal.ts) undoes what it
 *  had begun; the MCP tool boundary (server/toolLoads.ts), the component tools
 *  (`runComponentTool`) and the resident's tool call answer with the message. */
export class WriteRefusedError extends Error {
  override name = 'WriteRefusedError'
}

interface WriteGuard {
  stopped: boolean
  reason(): WriteRefusedError
}

const writeGuard = new AsyncLocalStorage<WriteGuard>()

/** Run `work` under a stoppable write guard: once `stop()` is called, any later write from this
 *  call's async tree throws `reason()` at `assertWriteAllowed()` instead of opening a fresh
 *  operation after the original transaction rolled back and closed. */
export function runWithWriteGuard<T>(reason: () => WriteRefusedError, work: (stop: () => void) => T): T {
  const guard: WriteGuard = { stopped: false, reason }
  return writeGuard.run(guard, () =>
    work(() => {
      guard.stopped = true
    }),
  )
}

/** Refuse a write attempted by a call that has already been stopped (e.g. a timed-out integration
 *  tool whose callback kept running after its transaction closed). */
export function assertWriteAllowed(): void {
  const guard = writeGuard.getStore()
  if (guard?.stopped) throw guard.reason()
}

import type { Frame } from '../../shared/types.ts'

/* the last write in line for each frame, settled whichever way it ended */
const last = new WeakMap<Frame, Promise<void>>()

/**
 * Run a write of a frame's HTML after the ones that came before it. A save worked out on a worker takes a while, and
 * a small edit that arrives meanwhile would otherwise land first and then be overwritten by the older document. With
 * nothing ahead the write runs at once, as part of this call. One that fails lets the next go on.
 */
export function inOrder<Result>(frame: Frame, write: () => Result | Promise<Result>): Result | Promise<Result> {
  const ahead = last.get(frame)
  const result = ahead ? ahead.then(write) : write()
  if (!(result instanceof Promise)) return result
  const settled: Promise<void> = result.then(
    () => finished(frame, settled),
    () => finished(frame, settled),
  )
  last.set(frame, settled)
  return result
}

function finished(frame: Frame, settled: Promise<void>) {
  if (last.get(frame) === settled) last.delete(frame)
}

/** Resolves once no write of the frame is in line; undefined when none is now. */
export function writesAhead(frame: Frame): Promise<void> | undefined {
  return last.get(frame)
}

import type { Frame } from '../../shared/types'
import { runFrameFit, useFrameFitting } from './frameAutoFit'
import { recordUpdate } from './history'

type FitAxes = 'width' | 'height' | 'both'

export { useFrameFitting }

/** Measure and resize `frame` on the server, optionally persisting Hug mode and recording undo. */
export function fitFrameTracked(
  frame: Frame,
  axes: FitAxes,
  opts: { setMode?: boolean; silent?: boolean } = {},
): Promise<Frame | null> {
  return runFrameFit(frame, axes, {
    setMode: opts.setMode,
    silent: opts.silent,
    onApplied: opts.silent ? undefined : (before, after) => recordUpdate(frame.id, before, after, true),
  })
}

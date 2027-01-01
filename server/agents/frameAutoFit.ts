import type { Actor } from '../../shared/types.ts'
import * as actions from '../canvas/actions.ts'
import { autoFitFramesThrough } from '../canvas/canvasWrites.ts'
import { store } from '../canvas/store.ts'
import { rendererAvailable } from '../render/screenshot.ts'
import { FIT_HUG_WIDTH_MAX, fitAxesForModes, fitHuggedFrame } from './frameFit.ts'

/** Disabled unless server/wiring.ts opts in, so unit tests never spawn Chromium. */
let enabled = false
const inFlight = new Map<string, Promise<void>>()

export function wireFrameAutoFit(on = true): void {
  enabled = on
  autoFitFramesThrough(on ? queueFrameAutoFit : undefined)
}

/** Fit hugged component mains and settled streams in the background without blocking writes. */
function queueFrameAutoFit(canvasId: string, frameIds: readonly string[], actor: Actor): void {
  if (!enabled || !rendererAvailable()) return
  for (const frameId of new Set(frameIds)) {
    const previous = inFlight.get(frameId)
    const run = (async () => {
      if (previous) await previous.catch(() => {})
      const frame = store.getFrame(frameId)
      if (
        !frame ||
        frame.canvasId !== canvasId ||
        !fitAxesForModes(frame.widthMode, frame.heightMode) ||
        !frame.html.trim() ||
        actions.isFrameMidStream(frameId)
      )
        return
      try {
        await fitHuggedFrame(frame, actor, { growWidthTo: FIT_HUG_WIDTH_MAX })
      } catch (err) {
        console.warn(`[frameAutoFit] failed to fit frame ${frameId}`, err)
      }
    })()
    inFlight.set(frameId, run)
    void run.finally(() => {
      if (inFlight.get(frameId) === run) inFlight.delete(frameId)
    })
  }
}

/** Wait briefly for an in-flight auto-fit before reading or rendering a frame. */
export async function settleFrameAutoFit(frameId: string, timeoutMs = 4000): Promise<void> {
  const pending = inFlight.get(frameId)
  if (!pending) return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    pending.catch(() => {}),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs)
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

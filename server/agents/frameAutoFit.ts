import type { Actor } from '../../shared/types.ts'
import * as actions from '../canvas/actions.ts'
import { autoFitFramesThrough } from '../canvas/canvasWrites.ts'
import { htmlLoaded } from '../canvas/frames/frameHtml.ts'
import { store } from '../canvas/store.ts'
import { rendererAvailable } from '../render/screenshot.ts'
import { FIT_HUG_WIDTH_MAX, fitAxesForModes, fitHuggedFrame } from './frameFit.ts'

/** Disabled unless server/wiring.ts opts in, so unit tests never spawn Chromium. */
let enabled = false
const inFlight = new Map<string, { canvasId: string; run: Promise<void> }>()

export function wireFrameAutoFit(on = true): void {
  enabled = on
  autoFitFramesThrough(on ? queueFrameAutoFit : undefined)
}

/** Fit hugged component mains and settled streams in the background without blocking writes. */
function queueFrameAutoFit(canvasId: string, frameIds: readonly string[], actor: Actor): void {
  const loadedCanvas = store.canvasIfLoaded(canvasId)
  if (!enabled || !rendererAvailable() || !loadedCanvas) return
  for (const frameId of new Set(frameIds)) {
    const previous = inFlight.get(frameId)?.run
    const run = (async () => {
      if (previous) await previous.catch(() => {})
      const frame = store.getFrame(frameId)
      if (
        store.canvasIfLoaded(canvasId) !== loadedCanvas ||
        !frame ||
        frame.canvasId !== canvasId ||
        !htmlLoaded(frame) ||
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
    inFlight.set(frameId, { canvasId, run })
    void run.finally(() => {
      if (inFlight.get(frameId)?.run === run) inFlight.delete(frameId)
    })
  }
}

/** Wait briefly for an in-flight auto-fit before reading or rendering a frame. */
export async function settleFrameAutoFit(frameId: string, timeoutMs = 4000): Promise<void> {
  const pending = inFlight.get(frameId)?.run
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

/** Wait for all in-flight background auto-fits (optionally for one canvas) to finish. */
export async function settleAllFrameAutoFits(canvasId?: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (true) {
    const pending = [...inFlight.values()]
      .filter((entry) => !canvasId || entry.canvasId === canvasId)
      .map((entry) => entry.run.catch(() => {}))
    if (pending.length === 0) return
    const remaining = deadline - Date.now()
    if (remaining <= 0) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let timedOut = false
    await Promise.race([
      Promise.all(pending),
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true
          resolve()
        }, remaining)
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer)
    })
    if (timedOut) return
  }
}

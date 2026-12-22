import { framePageId } from '../shared/pages.ts'
import type { Frame } from '../shared/types.ts'
import { inspectFrame, type FrameInspection, type InspectionProblem } from './screenshot.ts'
import { store } from './store.ts'

/**
 * inspect_frame over many frames, and its `problems_only` answer: a check of a finished canvas wants each frame's
 * layout faults, not ninety copies of the design summary and outline.
 */

/* pages of one call open at once, so a check of many frames leaves the renderer room for everyone else's */
const INSPECTIONS_AT_ONCE = 2

/* How long a call goes on starting frames. A frame that is slow to load takes most of a minute to give up on, and
   the agent's client does not wait for twenty of those: what is not started by then is answered as not inspected. */
const START_WITHIN_MS = 30_000
const OUT_OF_TIME = 'not inspected: the call ran out of time. Inspect this frame again.'

/** An inspection without the design summary and the automatic outline: the problems, and the elements the caller
 *  asked for by selector. */
export function problemsOnly(
  inspection: FrameInspection,
  asked: boolean,
): Pick<FrameInspection, 'document' | 'problems' | 'problemCount'> &
  Partial<Pick<FrameInspection, 'elements' | 'unmatched'>> {
  const { document, elements, unmatched, problems, problemCount } = inspection
  return { document, ...(asked ? { elements, ...(unmatched ? { unmatched } : {}) } : {}), problems, problemCount }
}

export interface FramesInspection {
  /** frames rendered by this call, and how many of them have problems */
  inspected: number
  withProblems: number
  /** problems in all of them; a frame lists at most 30 of its own */
  problemCount: number
  /** only the frames with problems */
  frames: Array<{ id: string; name: string; pageId: string; problemCount: number; problems: InspectionProblem[] }>
  /** frames that could not be rendered, or that the call did not get to */
  failed?: Array<{ id: string; name: string; error: string }>
}

/** Renders each frame and keeps what is wrong with it. One that fails to render is listed, and the rest go on. */
export async function inspectFrames(frames: Frame[]): Promise<FramesInspection> {
  /* snapshots, so a frame edited while the others render is reported as it was when the call began */
  const queue = frames.map((frame) => ({ ...frame }))
  const pageIds = frames.map((frame) => {
    const canvas = store.getCanvas(frame.canvasId)
    return canvas ? framePageId(canvas, frame) : (frame.pageId ?? '')
  })
  const outcomes: Array<FrameInspection | Error> = []
  const startBy = performance.now() + START_WITHIN_MS
  let next = 0
  const work = async () => {
    while (next < queue.length) {
      const index = next++
      outcomes[index] =
        performance.now() > startBy
          ? new Error(OUT_OF_TIME)
          : await inspectFrame(queue[index]!).catch((error: unknown) =>
              error instanceof Error ? error : new Error(String(error)),
            )
    }
  }
  await Promise.all(Array.from({ length: Math.min(INSPECTIONS_AT_ONCE, queue.length) }, work))

  const report: FramesInspection = { inspected: 0, withProblems: 0, problemCount: 0, frames: [] }
  const failed: NonNullable<FramesInspection['failed']> = []
  queue.forEach((frame, index) => {
    const outcome = outcomes[index]!
    if (outcome instanceof Error) return void failed.push({ id: frame.id, name: frame.name, error: outcome.message })
    report.inspected++
    report.problemCount += outcome.problemCount
    if (!outcome.problemCount) return
    report.withProblems++
    report.frames.push({
      id: frame.id,
      name: frame.name,
      pageId: pageIds[index] ?? '',
      problemCount: outcome.problemCount,
      problems: outcome.problems,
    })
  })
  return failed.length ? { ...report, failed } : report
}

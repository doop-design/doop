import { jobOutput } from './frameChange/change.ts'
import type { Lane } from './frameChange/run.ts'
import { isLargeFrame } from './frameChange/size.ts'
import { hasElement } from './frameChange/stampElement.ts'
import { frameSnapshots } from './frameSnapshot.ts'
import type { Frame } from '../shared/types.ts'

/** Is the element with this id in the frame's saved HTML? A worker reads a large frame. */
export async function frameHoldsElement(frame: Frame, id: string, lane: Lane): Promise<boolean> {
  if (!isLargeFrame(frame)) return hasElement(frame.html, id)
  const { canvasId } = frame
  return jobOutput(canvasId, 'holdsElement', { canvasId, document: frameSnapshots()(frame), id }, lane)
}

import { fail } from '../../shared/componentCommands.ts'
import { namesByPlace } from '../../shared/elementIds.ts'
import type { Frame } from '../../shared/types.ts'
import { htmlKey } from '../frameHtml.ts'

/** What stops a change that names an element by its place in the frame from being worked out again once the frame's own
 *  document has changed: another element may be in that place. Moving the frame, or a change to a component it shows,
 *  leaves the place as it is. */
export function onlyInPlace(frame: Frame, element: string | undefined): (() => void) | undefined {
  if (!element || !namesByPlace(element)) return undefined
  const saved = frame.updatedAt
  const html = htmlKey(frame)
  return () => {
    if (frame.updatedAt === saved || htmlKey(frame) === html) return
    fail('The frame changed while this was being worked out, so nothing was changed. Pick the element again.')
  }
}

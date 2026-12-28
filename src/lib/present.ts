import { canvasPages } from '../../shared/pages'
import { flowStartFrame, sectionStartFrame } from '../../shared/prototype'
import type { ClientCanvas } from '../../shared/types'

/** The frame the prototype player opens on: the selected frame or section, else the
 *  page's flow start (its start frame, or its topmost visible one), else
 *  nothing to present. The Play button and ⌘⌥↩ agree through this. */
export function presentStartFrame(
  canvas: ClientCanvas | null,
  selectedId: string | null,
  activePageId: string | null,
  sectionIds: readonly string[] = [],
): string | null {
  if (selectedId) return selectedId
  if (!canvas) return null
  if (sectionIds.length)
    return activePageId ? (sectionStartFrame(canvas, { pageId: activePageId, sectionIds })?.id ?? null) : null
  return flowStartFrame(canvas, activePageId ?? canvasPages(canvas)[0]!.id)?.id ?? null
}

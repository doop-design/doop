import { rotatedBounds } from '../../shared/frameRotation'
import { currentPageCanvas } from './pages'
import { pageSections } from './sectionEdits'
import type { Rect } from './snap'
import { useStore } from './store'

type SnapOptions = {
  frames?: ReadonlySet<string>
  sections?: ReadonlySet<string>
  includeSections?: boolean
}

/** Read stationary geometry live, even when a collaborator moves a target during the drag. */
export function canvasSnapTargets({ frames, sections, includeSections = true }: SnapOptions = {}) {
  const targets: Rect[] = []
  if (includeSections) {
    for (const section of pageSections(useStore.getState()) ?? []) {
      if (!sections?.has(section.id)) targets.push(section)
    }
  }
  for (const frame of currentPageCanvas()?.frames ?? []) {
    if (frame.hidden || frames?.has(frame.id)) continue
    targets.push(frame.rotation ? rotatedBounds(frame, frame.rotation) : frame)
  }
  return targets
}

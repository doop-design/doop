import { nestingOf, type ComponentUsage } from '../shared/componentCommands.ts'
import { isApproved } from '../shared/frameStatuses.ts'
import type { Canvas } from '../shared/types.ts'
import { placedIn } from './storedText.ts'

/**
 * Where a canvas's components are used, for the lists agents and people read: from what each
 * frame places (`component_refs`) and what each component is built from (its definition). No
 * frame is rendered, and none out of memory is read (server/frameOutlines.ts loads what this asks).
 *
 * What a change to one component reaches is counted from the frames as they render instead
 * (server/componentUsage.ts): that change renders them again anyway.
 */
export interface ComponentPlacement extends ComponentUsage {
  /** instances placed on the canvas, in a frame or in the content of another instance */
  instances: number
  /** the frames showing it. One that has it only inside other components places 0 itself */
  frames: ComponentUsage['frames']
  /** the components with it in their own template, by name */
  inside: string[]
}

export const NOT_PLACED: ComponentPlacement = { instances: 0, frames: [], inside: [] }

export function placementsOf(canvas: Canvas): Map<string, ComponentPlacement> {
  const defs = canvas.components ?? []
  const nesting = nestingOf(defs)
  const names = new Map(defs.map((def) => [def.id, def.name]))
  /* the other way round: what an instance of each component brings into a frame */
  const brings = new Map<string, string[]>()
  const placements = new Map<string, ComponentPlacement>()
  for (const { id } of defs) {
    const inside = nesting.directlyAbove(id).flatMap((outer) => names.get(outer) ?? [])
    placements.set(id, { instances: 0, frames: [], inside: inside.sort() })
    for (const outer of nesting.above(id)) brings.set(outer, [...(brings.get(outer) ?? []), id])
  }
  for (const frame of canvas.frames) {
    const placed = placedIn(frame, defs)
    const shown = new Set([...placed.keys()].flatMap((id) => [id, ...(brings.get(id) ?? [])]))
    for (const id of shown) {
      const placement = placements.get(id)
      if (!placement) continue
      const instances = placed.get(id) ?? 0
      placement.instances += instances
      placement.frames.push({ id: frame.id, name: frame.name, instances, approved: isApproved(frame.approval) })
    }
  }
  return placements
}

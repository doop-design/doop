import { type ComponentDef, markRenderRev } from '../shared/components.ts'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import { withCanvasSupplies, type CanvasSupplies } from '../shared/frameCommands.ts'
import { sameSource, storedForm } from '../shared/frameCompose.ts'
import { restingMap } from '../shared/frameLift.ts'
import { packMap, type FrameMap } from '../shared/frameMap.ts'
import { prepareFrameHtml, type FrameWriteStore } from '../shared/framePipeline.ts'
import { WorkBudgetError } from './workBudget.ts'
import { restingHtml } from './frameRest.ts'
import { env } from './env.ts'

export interface RenderInput {
  canvasId: string
  frameId: string
  html: string
  by: string
  defs: ComponentDef[]
  supplies: CanvasSupplies
  /** what `html` is stored as, where the caller has it (server/frameMaps.ts) */
  source?: string
}

/** What a component change made of a frame: a `rerender` leaves what is stored for it as it is. */
export type FinishedRender =
  | { kind: 'unchanged'; icons?: string; map?: undefined }
  | { kind: 'rerender' | 'write'; html: string; icons?: string; map?: FrameMap }

const SLOT_TAGS = new RegExp(`<[^<>]* ${DOOP_ATTR.slot}="([^"]*)"[^<>]*>`, 'g')
const PART_KEY = new RegExp(` ${DOOP_ATTR.part}="([^"]*)"`)

/* every slot of the instances in a document, as `<part key> <name>` */
function slotsIn(html: string): Set<string> {
  const slots = new Set<string>()
  for (const [tag, name] of html.matchAll(SLOT_TAGS)) slots.add(`${PART_KEY.exec(tag)?.[1]} ${name}`)
  return slots
}

/** Both documents compact with the names slots have now. The row may have content under the
 *  earlier name alone, stored before slot content had keys: it is written with the new one. */
function renamesSlot(prior: string, html: string): boolean {
  const now = slotsIn(html)
  return [...slotsIn(prior)].some((slot) => !now.has(slot))
}

/** Identical finishing and comparison for a small frame here and a large one in the worker. */
export function finishRender(
  prepared: string,
  prior: string,
  defs: ComponentDef[],
  supplies: CanvasSupplies,
  priorSource?: string,
): FinishedRender {
  const composed = withCanvasSupplies(prepared, supplies)
  const html = storedForm(composed, defs, env.DOOP_LEAN_FRAME_STORAGE)
  const icons = composed.includes('/icons/iconify/') ? composed : undefined
  if (sameSource(html, prior, defs, env.DOOP_LEAN_FRAME_STORAGE)) return { kind: 'unchanged', icons }
  /* When the comparison runs out of budget, keep the ordinary write. */
  if (env.DOOP_COMPACT_FRAME_STORAGE) {
    try {
      const { source, map } = restingMap(html, defs)
      const same = source === priorSource || (source === restingHtml(prior, defs) && !renamesSlot(prior, html))
      const kind = same ? 'rerender' : 'write'
      return { kind, html, icons, map }
    } catch (error) {
      if (!(error instanceof WorkBudgetError)) console.error('[frames] comparing a frame at rest failed', error)
    }
  }
  return { kind: 'write', html, icons }
}

/** Each worker sees its own writes to a private copy of the definitions. External
 * reads need the live store. Discard the entire speculative pass in that case. */
export function inFrameSnapshot<T>(
  { canvasId, defs, supplies }: RenderInput,
  run: (snapshot: FrameWriteStore, saved: ComponentDef[]) => T,
): T | undefined {
  const saved: ComponentDef[] = []
  const needsStore = new Error('render needs the live store')
  function external(): never {
    throw needsStore
  }
  const snapshot: FrameWriteStore = {
    canvasId,
    components: () => defs,
    frameHtml: external,
    frameHoldsMain: external,
    missingComponent: external,
    iconOrigin: supplies.iconOrigin,
    leanFrames: env.DOOP_LEAN_FRAME_STORAGE,
    compactFrames: env.DOOP_COMPACT_FRAME_STORAGE,
    saveComponent(def) {
      const index = defs.findIndex((other) => other.id === def.id)
      if (index < 0) throw needsStore
      markRenderRev(def, defs[index])
      defs[index] = def
      saved.push(def)
    },
  }
  try {
    return run(snapshot, saved)
  } catch (error) {
    if (error === needsStore) return undefined
    throw error
  }
}

export function renderSnapshot(input: RenderInput) {
  const { frameId, html, by, defs, supplies } = input
  return inFrameSnapshot(input, (snapshot, saved) => {
    const prepared = prepareFrameHtml(snapshot, frameId, html, by, html)
    const { map, ...result } = finishRender(prepared.html, html, defs, supplies, input.source)
    const packed = map && packMap(map, defs)
    return { saved, changed: prepared.changed, result, map: packed && { source: map.source, packed } }
  })
}

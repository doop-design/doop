/** `search_canvas`: where a string appears on a canvas, in one call. */

import { DOOP_ATTR } from '../../shared/doopAttrs.ts'
import { activeComponents } from '../../shared/components.ts'
import { holdsQuery, searchHtml, type CanvasMatch } from '../../shared/canvasSearch.ts'
import { canvasPages, framePageId } from '../../shared/pages.ts'
import type { ComponentDef } from '../../shared/components.ts'
import type { Canvas } from '../../shared/types.ts'
import { placementsOf } from '../canvas/components/componentPlacements.ts'

interface CanvasSearchHit extends CanvasMatch {
  frame_id?: string
  frame_name?: string
  page_id?: string
  page_name?: string
  component_id?: string
  component_name?: string
  /** instances of the component, so a caller can weigh the blast radius */
  instances?: number
}

export interface CanvasSearchResult {
  matches: CanvasSearchHit[]
  /** every match, including those past the limit; a floor when `complete` is false */
  total: number
  /** false when the deadline stopped the walk before every frame was read */
  complete: boolean
  searched: { frames: number; components: number }
  skipped: number
  components_skipped: number
}

/** A 124 MB canvas takes ~15 s to scan: more than a tool call should hold open. */
export const SEARCH_BUDGET_MS = 8_000

/** The matches, with names and the page each frame is on. */
export function searchCanvas(
  canvas: Canvas,
  input: { query: string; matchCase?: boolean; pageId?: string; limit?: number },
): CanvasSearchResult {
  const matchCase = input.matchCase === true
  const limit = input.limit ?? Infinity
  const pageNames = new Map(canvasPages(canvas).map((page) => [page.id, page.name]))
  const components = activeComponents(canvas.components)
  /* counted only if a component template is read: placementsOf walks the frames, and a
     search that stops at its budget should not spend that first */
  let usage: ReturnType<typeof placementsOf> | undefined
  const frames = canvas.frames.filter((frame) => !frame.demo)
  const onPage = input.pageId ? frames.filter((frame) => framePageId(canvas, frame) === input.pageId) : frames

  /* only a main's subtree is skipped, never its frame: create_component can turn
     one element of a screen into a component and the rest still holds text */
  const mains = new Map<string, Set<string>>()
  for (const def of components)
    if (def.mainFrameId) mains.set(def.mainFrameId, (mains.get(def.mainFrameId) ?? new Set<string>()).add(def.id))

  const docs: { html: string; frame?: Canvas['frames'][number]; def?: ComponentDef }[] = [
    ...onPage.map((frame) => ({ html: frame.html, frame })),
    ...components.map((def) => ({ html: def.template, def })),
  ]
  const matches: CanvasSearchHit[] = []
  const deadline = Date.now() + SEARCH_BUDGET_MS
  const keep = (hit: CanvasSearchHit) => {
    if (matches.length < limit) matches.push(hit)
  }
  const room = () => Math.max(0, limit - matches.length)
  let total = 0
  let complete = true
  let done = 0
  for (const [i, doc] of docs.entries()) {
    if (Date.now() > deadline) {
      complete = false
      break
    }
    const main = doc.frame && mains.get(doc.frame.id)
    const found = searchHtml(doc.html, input.query, {
      matchCase,
      limit: room(),
      deadline,
      skip: main
        ? (el) => main.has(el.attrs.find((attr) => attr.name === DOOP_ATTR.component)?.value ?? '')
        : undefined,
    })
    total += found.count
    if (doc.frame) {
      const pageId = framePageId(canvas, doc.frame)
      const page = { page_id: pageId, page_name: pageNames.get(pageId) }
      for (const match of found.matches) keep({ ...match, frame_id: doc.frame.id, frame_name: doc.frame.name, ...page })
    } else if (doc.def) {
      const { id, name, props } = doc.def
      const who = {
        component_id: id,
        component_name: name,
        instances: (usage ??= placementsOf(canvas)).get(id)?.instances ?? 0,
      }
      for (const match of found.matches) keep({ ...match, kind: 'component_default', ...who })
      /* a text prop's default is the template's own content, already searched */
      if (found.complete)
        for (const prop of props)
          if (prop.default && holdsQuery(prop.default, input.query, matchCase)) {
            total += 1
            keep({ kind: 'component_default', field: `props.${prop.name}`, snippet: prop.default, ...who })
          }
    }
    done = i + 1
    if (!found.complete) {
      complete = false
      break
    }
  }
  const skipped = Math.max(0, onPage.length - done)
  const componentsSkipped = Math.max(0, docs.length - Math.max(done, onPage.length))
  return {
    matches,
    total,
    complete,
    searched: { frames: onPage.length - skipped, components: components.length - componentsSkipped },
    skipped,
    components_skipped: componentsSkipped,
  }
}

/** What a stopped search did not reach, naming which part stopped. */
export function edgeNote(found: CanvasSearchResult): string {
  const gap = [
    found.skipped && `only ${found.searched.frames} of ${found.searched.frames + found.skipped} frames were searched`,
    found.components_skipped &&
      `only ${found.searched.components} of ${found.searched.components + found.components_skipped} component templates were searched`,
  ]
    .filter(Boolean)
    .join(' and ')
  return `This canvas is larger than one call can read: ${gap || 'the walk was cut short'}, so the total is a minimum and a match may be in what was not read. Narrow the search with page_id, or search again for the part still missing.`
}

/** The empty-canvas hint, or the note saying which part the deadline cut short. */
export function searchAnswer(found: CanvasSearchResult): CanvasSearchResult & { note?: string } {
  const note = found.complete
    ? found.total === 0
      ? 'Nothing on this canvas holds that text. A component used here may show it from its own main: list_components shows each one.'
      : undefined
    : edgeNote(found)
  return note ? { ...found, note } : found
}

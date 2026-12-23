import { createHash } from 'node:crypto'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import { isDeleted, renderRevOf, type ComponentDef } from '../shared/components.ts'
import { INSTANCE_MARK } from '../shared/frameWake.ts'
import type { Canvas, Frame } from '../shared/types.ts'
import { styleIn } from './authoredCss.ts'
import { instancesIn, keepCounts } from './componentUsage.ts'
import type { StoredHtmlSummary } from './db/schema.ts'
import { readHtmlSummaries, writeHtmlSummaries } from './db/writes/htmlSummary.ts'
import { htmlKey, htmlLoaded, htmlOverview, resident, residentOverview } from './frameHtml.ts'
import { standingMap } from './frameMaps.ts'
import { deferredFrames, pendingFrames, whenCanvasIdle } from './propagation.ts'
import { store } from './store.ts'

/**
 * What a list of a canvas's frames says about each of them (its length, the components it shows,
 * its colors and fonts), so that an agent's get_canvas reads the HTML of no frame it has described
 * before. Worked out from the HTML when that is in memory, and kept on the frame's row with the
 * version it is of and a stamp of the components it shows, since a changed component changes what
 * a frame shows without the frame being written. A summary that no longer matches is not used: that
 * frame's HTML is loaded and it is worked out again. A save of a frame does nothing here.
 */

/** Raise it when the same HTML would be described otherwise: every kept row is then out of date. */
const VERSION = 1
/** A frame that takes more than this to describe (hundreds of colors) is read each time. */
const MAX_STORED_CHARS = 16 * 1024
/** How long describing frames may keep the thread before others get a turn. */
const SLICE_MS = 8

interface FrameOutline {
  length: number
  empty: boolean
  syncMarker?: string
}

interface HtmlSummary {
  outline: FrameOutline
  style?: { colors: string[]; fonts: string[] }
  /** the frame's `updatedAt` they are true of */
  at: number
  /** the HTML they were read from (`htmlKey`); absent on one read from the row */
  key?: symbol
  /** set once they may outlive the HTML: the instances shown, and what those rendered from */
  uses?: ReadonlyMap<string, number>
  components?: string
  /** an instance in it could not be rendered; one day it can, and no stamp would say so */
  lost?: boolean
  /** on the frame's row, or never to be */
  settled?: boolean
}

const known = new WeakMap<Frame, HtmlSummary>()

function summaryOf(frame: Frame): HtmlSummary {
  const summary = known.get(frame)
  /* out of memory: what was last known of it. Without any, reading its HTML throws, as it should */
  if (!htmlLoaded(frame) && summary?.at === frame.updatedAt) return summary
  const key = htmlKey(frame)
  if (summary?.key === key && summary.at === frame.updatedAt) return summary
  const rendered = residentOverview(frame)
  const { length, empty, syncMarker } = rendered ?? htmlOverview(frame.html)
  const fresh: HtmlSummary = {
    outline: { length, empty, ...(syncMarker === undefined ? {} : { syncMarker }) },
    at: frame.updatedAt,
    key,
    /* a frame held as its references has none */
    lost: !rendered && frame.html.includes(DOOP_ATTR.lostUse),
  }
  known.set(frame, fresh)
  return fresh
}

export function frameOutline(frame: Frame): FrameOutline {
  return summaryOf(frame).outline
}

/** The colors and fonts the frame's own CSS names. */
export function frameStyle(frame: Frame): { colors: readonly string[]; fonts: readonly string[] } {
  const summary = summaryOf(frame)
  if (!summary.style) {
    summary.style = styleIn(frame.html)
    summary.settled = false
  }
  return summary.style
}

/* definitions are replaced when they change, never edited in place */
const prints = new WeakMap<ComponentDef, string>()

function printOf(def: ComponentDef): string {
  let print = prints.get(def)
  if (!print) {
    print = createHash('sha256')
      .update(JSON.stringify([def.status ?? 'active', def.template, def.props, def.slots]))
      .digest('base64url')
    prints.set(def, print)
  }
  return print
}

/** Stamps the components a frame shows, nested ones included, as the canvas has them now. */
function stamper(canvas: Canvas) {
  const defs = new Map((canvas.components ?? []).map((def) => [def.id, def]))
  return (ids: Iterable<string>): string => {
    const parts = [...ids].sort().map((id) => {
      const def = defs.get(id)
      return `${id}:${def ? printOf(def) : ''}`
    })
    return parts.length ? createHash('sha256').update(parts.join('\n')).digest('base64url') : ''
  }
}

/** Does the frame show its components as they are now? One in memory that a change did not reach
 *  (over its work budget) shows them as they were, until its page is next read. */
function showsCurrent(canvas: Canvas, frame: Frame): boolean {
  const defs = new Map((canvas.components ?? []).map((def) => [def.id, def]))
  const rendered = standingMap(frame)?.defs ?? resident(frame)?.defs
  if (rendered)
    return rendered.every((def) => {
      const now = defs.get(def.id)
      return now && printOf(now) === printOf(def)
    })
  for (const [, id = '', rev] of frame.html.matchAll(INSTANCE_MARK)) {
    const def = defs.get(id)
    /* nothing follows a deleted component */
    if (def && !isDeleted(def) && renderRevOf(def) !== Number(rev)) return false
  }
  return true
}

function fromRow(row: StoredHtmlSummary): HtmlSummary {
  return {
    outline: {
      length: row.length,
      empty: row.empty ?? false,
      ...(row.syncMarker === undefined ? {} : { syncMarker: row.syncMarker }),
    },
    ...(row.style ? { style: row.style } : {}),
    at: row.at,
    uses: new Map(Object.entries(row.uses)),
    components: row.components,
    settled: true,
  }
}

/** Undefined for a summary a row cannot keep. */
function toRow({ outline, style, at, uses, components, lost }: HtmlSummary): StoredHtmlSummary | undefined {
  if (lost || !uses || components === undefined) return undefined
  const row: StoredHtmlSummary = {
    v: VERSION,
    at,
    components,
    length: outline.length,
    ...(outline.empty ? { empty: true } : {}),
    ...(outline.syncMarker === undefined ? {} : { syncMarker: outline.syncMarker }),
    uses: Object.fromEntries(uses),
    ...(style ? { style } : {}),
  }
  const json = JSON.stringify(row)
  /* jsonb takes neither a NUL nor half a surrogate pair, and one would refuse the whole batch */
  return json.length > MAX_STORED_CHARS || /\\u(?:0000|d[89a-f])/i.test(json) ? undefined : row
}

/** Have the summary of every frame of the canvas in memory, reading the HTML of those alone whose
 *  kept one is missing or out of date. */
export async function loadHtmlSummaries(canvasId: string): Promise<void> {
  /* an actor canvas's frames are as its actor has them after this */
  const canvas = await store.loadPages(canvasId, [])
  if (!canvas) return
  const unread = () => {
    const stamp = stamper(canvas)
    return canvas.frames.filter((frame) => {
      if (htmlLoaded(frame)) return false
      const summary = known.get(frame)
      if (summary?.at !== frame.updatedAt || !summary.uses || summary.components !== stamp(summary.uses.keys()))
        return true
      /* only asked for where no tokens name the palette (server/existingStyle.ts) */
      return !summary.style && !canvas.tokens?.length
    })
  }
  const missing = unread()
  if (missing.length) {
    const rows = await readHtmlSummaries(canvasId)
    for (const frame of missing) {
      const row = rows.get(frame.id)
      if (row?.v === VERSION && !htmlLoaded(frame)) known.set(frame, fromRow(row))
    }
    await store.loadPages(
      canvasId,
      [],
      unread().map((frame) => frame.id),
    )
  }
  for (const frame of canvas.frames) {
    const uses = htmlLoaded(frame) ? undefined : known.get(frame)?.uses
    if (uses) keepCounts(canvas, frame, uses)
  }
}

/** Keep the summaries of the frames in memory on their rows. Once the canvas has no component change
 *  on its way to a frame: until then a frame's HTML is not what its components now render. */
export async function saveHtmlSummaries(canvasId: string): Promise<void> {
  await whenCanvasIdle(canvasId)
  const canvas = store.canvasIfLoaded(canvasId)
  if (!canvas) return
  const described = new Map<string, { summary: HtmlSummary; row: StoredHtmlSummary }>()
  let started = performance.now()
  for (const frame of [...canvas.frames]) {
    if (performance.now() - started > SLICE_MS) {
      await new Promise((resolve) => setImmediate(resolve))
      started = performance.now()
    }
    if (store.canvasIfLoaded(canvasId) !== canvas || pendingFrames(canvasId)) break
    if (!htmlLoaded(frame) || deferredFrames().includes(frame.id)) continue
    const summary = summaryOf(frame)
    /* the tool that ran may not have asked for it, and the next one reads the frame for want of it */
    if (!canvas.tokens?.length) frameStyle(frame)
    if (summary.settled || !showsCurrent(canvas, frame)) continue
    summary.uses = instancesIn(canvas, frame)
    summary.components = stamper(canvas)(summary.uses.keys())
    const row = toRow(summary)
    if (row) described.set(frame.id, { summary, row })
    else summary.settled = true
  }
  const written = await writeHtmlSummaries(new Map([...described].map(([id, { row }]) => [id, row])))
  /* one whose own save is still on its way is left for the next time */
  for (const id of written) described.get(id)!.summary.settled = true
}

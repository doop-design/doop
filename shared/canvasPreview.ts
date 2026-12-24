import { DOOP_ATTR } from './doopAttrs.ts'
import { leftmost, readingOrder, topRow } from './frameOrder.ts'
import type { Canvas, Frame } from './types.ts'

const CANVAS_ELEMENT = new RegExp(`\\b${DOOP_ATTR.canvasElement}=`, 'i')

/** A standalone shape or picture on the canvas, not a frame (src/lib/drawing.ts). Its body tag
 *  says so. Asked of every frame of a canvas after each write to it, so nothing past that tag
 *  is read. */
export function isCanvasElementHtml(html: string): boolean {
  const at = html.search(/<body\b/i)
  return at !== -1 && CANVAS_ELEMENT.test(html.slice(at, html.indexOf('>', at)))
}

/** Wide banners should fit across the card, even when explicitly picked. */
export function isWidePreview(frame: Pick<Frame, 'width' | 'height'>): boolean {
  return frame.width > 3 * frame.height
}

/** Prefer screen-sized artwork over small annotations and long strips. */
export function preferredPreview(frame: Pick<Frame, 'width' | 'height'>): boolean {
  return Math.min(frame.width, frame.height) >= 160 && !isWidePreview(frame) && frame.height <= 3 * frame.width
}

/** The preview `pickPreviewFrame` settled on, or the frames whose HTML it
 *  needs first (it cannot tell yet whether they are standalone shapes). */
export type PreviewPick = { frameId: string | undefined } | { unknown: Frame[] }

/**
 * The frame dashboards show for a canvas: the thumbnail someone picked while
 * that frame is still there, else the first suitable frame in reading
 * order on the first nonempty page, falling back to its first frame. Hidden frames
 * and standalone shapes never stand in; seeded demo frames do only when the
 * canvas has nothing else, so a new account's first canvas still shows one.
 * `standalone` reads a frame's HTML, so call this with the canvas loaded.
 */
export function previewFrameOf(
  canvas: Pick<Canvas, 'pages' | 'frames' | 'thumbnailFrameId'>,
  standalone: (frame: Frame) => boolean,
): string | undefined {
  const pick = pickPreviewFrame(canvas, standalone)
  return 'frameId' in pick ? pick.frameId : undefined
}

/**
 * `previewFrameOf` for a canvas whose frames' HTML is partly in memory:
 * `standalone` answers undefined for a frame whose HTML it does not have. A
 * picked thumbnail needs no HTML; otherwise only the frames of the first page
 * that has a candidate are read, and the pick names them when one is unknown.
 */
export function pickPreviewFrame(
  canvas: Pick<Canvas, 'pages' | 'frames' | 'thumbnailFrameId'>,
  standalone: (frame: Frame) => boolean | undefined,
): PreviewPick {
  const picked = canvas.thumbnailFrameId && canvas.frames.find((frame) => frame.id === canvas.thumbnailFrameId)
  if (picked) return { frameId: picked.id }
  const pageAt = new Map<string, number>()
  canvas.pages?.forEach((page, at) => {
    if (!pageAt.has(page.id)) pageAt.set(page.id, at)
  })
  for (const demos of [false, true]) {
    for (let after = -1; ;) {
      /* the frames of the first page past `after` that has any */
      let page = Infinity
      let onPage: Frame[] = []
      for (const frame of canvas.frames) {
        if (frame.hidden || (frame.demo && !demos)) continue
        const at = (frame.pageId && pageAt.get(frame.pageId)) || 0
        if (at <= after || at > page) continue
        if (at < page) {
          page = at
          onPage = []
        }
        onPage.push(frame)
      }
      if (!onPage.length) break
      const unknown: Frame[] = []
      const shown: Frame[] = []
      for (const frame of onPage) {
        const alone = standalone(frame)
        if (alone === undefined) unknown.push(frame)
        else if (!alone) shown.push(frame)
      }
      if (unknown.length) return { unknown }
      if (shown.length) return { frameId: firstPreferred(shown).id }
      after = page
    }
  }
  return { frameId: undefined }
}

/** The first suitable frame in reading order, else the first of all. Asked after each write to a
 *  canvas, so the frames are only put in order when the top row has no suitable one. */
function firstPreferred(frames: readonly Frame[]): Frame {
  const row = topRow(frames)
  const suitable = row.filter(preferredPreview)
  if (suitable.length) return leftmost(suitable)
  return readingOrder(frames).find(preferredPreview) ?? leftmost(row)
}

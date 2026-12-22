import { bleed } from './bleed'
import type { Rect } from './types'
import { matchesIn, readableTextNodes } from '../../shared/textMatch'

/* ⌘F's matches painted in the frame (the editor's FindBar and FindOverlay): the
   browser's own text highlights (CSS Custom Highlight API), so the design's DOM
   is never touched and nothing of them can be saved or exported. The editor dims
   the canvas around the boxes this answers with. */

const ALL = 'doop-find'
const CURRENT = 'doop-find-current'

let sheet: CSSStyleSheet | null | undefined

function highlightSheet(): CSSStyleSheet | null {
  if (sheet === undefined) {
    try {
      sheet = new CSSStyleSheet()
      sheet.replaceSync(
        `::highlight(${ALL}){background-color:#ffe14d;color:#111}` +
          `::highlight(${CURRENT}){background-color:#ff9f0a;color:#111}`,
      )
    } catch {
      sheet = null
    }
  }
  return sheet
}

function showSheet(on: boolean): void {
  const own = highlightSheet()
  if (!own) return
  const rest = document.adoptedStyleSheets.filter((s) => s !== own)
  document.adoptedStyleSheets = on ? rest.concat(own) : rest
}

/** Highlight every match of `query` (`current`, the n-th, set apart) and answer
 *  their boxes in design px, with the current one's apart; an empty query clears them. */
export function findMarks(
  query: string,
  matchCase: boolean,
  current: number | null,
): { rects: Rect[]; current: Rect | null } {
  const ranges: Range[] = []
  if (query.trim()) {
    for (const node of readableTextNodes(document)) {
      for (const { at, length } of matchesIn(node.data, query, matchCase)) {
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + length)
        ranges.push(range)
      }
    }
  }
  const picked = current === null ? undefined : ranges[current]
  showSheet(ranges.length > 0)
  /* no Highlight API (an older browser): the editor's cut-outs still show the matches */
  if (typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined') {
    const others = ranges.filter((_, i) => i !== current)
    if (others.length) CSS.highlights.set(ALL, new Highlight(...others))
    else CSS.highlights.delete(ALL)
    if (picked) CSS.highlights.set(CURRENT, new Highlight(picked))
    else CSS.highlights.delete(CURRENT)
  }
  const box = (r: DOMRect): Rect => ({ x: r.left - bleed, y: r.top - bleed, width: r.width, height: r.height })
  return {
    rects: ranges.flatMap((range) => [...range.getClientRects()].map(box)),
    current: picked?.getClientRects().length ? box(picked.getBoundingClientRect()) : null,
  }
}

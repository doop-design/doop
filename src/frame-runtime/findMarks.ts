import { bleed, frameHeight, frameWidth } from './bleed'
import { postToEditor } from './channel'
import { protoShown } from './proto'
import type { Rect } from './types'
import { matchesIn, readableText, type FindOptions, type TextPlace } from '../../shared/textMatch'

/* ⌘F's matches painted in the frame (the editor's FindPanel and FindOverlay): the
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

/* The saved design's text, each by its first node, as `readableText` lists it in the
   editor's copy: text a script adds later is not among it, so a match the editor
   names by its place is found here whatever the design's scripts did since. */
let designText: Text[] = []

/** To be called whenever the document is what the editor holds: once the saved HTML
 *  is in it and before its scripts run, and as an edit made in here is sent. */
export function noteDesignText(): void {
  designText = readableText(document).map(([node]) => node!)
}

/** An edit made in here has been sent to be saved; it can move the matches too. */
export function noteEditSent(): void {
  noteDesignText()
  if (searching) postToEditor({ type: 'doop:frame-updated' })
}

/* the range of `length` characters from `at` in text that adjacent nodes share */
function rangeIn(run: Text[], at: number, length: number): Range {
  const range = document.createRange()
  let from = 0
  let started = false
  for (const node of run) {
    const to = from + node.length
    if (!started && at < to) {
      range.setStart(node, at - from)
      started = true
    }
    if (started && at + length <= to) {
      range.setEnd(node, at + length - from)
      break
    }
    from = to
  }
  return range
}

/* The part of the range's box that shows, in design px: cut by every ancestor that
   clips it and by the frame. Null when nothing of it does. */
function visiblePart(range: Range): Rect | null {
  const parent = range.startContainer.parentElement
  if (!parent || getComputedStyle(parent).visibility !== 'visible') return null
  /* a `display: contents` element has no box of its own to show, but its text shows in the box around it */
  let boxed: Element | null = parent
  while (boxed && getComputedStyle(boxed).display === 'contents') boxed = boxed.parentElement
  if (!boxed || !protoShown(boxed)) return null
  let { left, top, right, bottom } = range.getBoundingClientRect()
  /* an absolute or fixed box is clipped only from its containing block up */
  let lifted = ''
  /* body's overflow is the page's own, which the frame's edges stand for */
  for (let el: Element | null = parent; el && el !== document.body; el = el.parentElement) {
    const cs = getComputedStyle(el)
    const contains = [cs.transform, cs.translate, cs.scale, cs.rotate, cs.filter, cs.perspective].some(
      (v) => v !== 'none',
    )
    if (lifted && !contains && !(lifted === 'absolute' && cs.position !== 'static')) continue
    lifted = cs.position === 'absolute' || cs.position === 'fixed' ? cs.position : ''
    if (cs.display === 'inline') continue
    const box = el.getBoundingClientRect()
    if (cs.overflowX !== 'visible') {
      left = Math.max(left, box.left)
      right = Math.min(right, box.right)
    }
    if (cs.overflowY !== 'visible') {
      top = Math.max(top, box.top)
      bottom = Math.min(bottom, box.bottom)
    }
  }
  const x = Math.max(0, left - bleed)
  const y = Math.max(0, top - bleed)
  const width = Math.min(frameWidth(), right - bleed) - x
  const height = Math.min(frameHeight(), bottom - bleed) - y
  /* text for screen readers alone is clipped to a 1px box */
  return width > 1 && height > 1 ? { x, y, width, height } : null
}

/* a resized frame wraps its text anew, so while find is on the editor is told to ask again */
let searching = false
let watching = false

function watchSize(): void {
  if (watching) return
  watching = true
  window.addEventListener('resize', () => {
    if (searching) postToEditor({ type: 'doop:frame-updated' })
  })
}

/** Highlight every match of `query` (the one at `current` set apart) and answer their boxes
 *  in design px, with the visible part of the current one's apart; an empty query clears them. */
export function findMarks(
  query: string,
  options: FindOptions,
  current: TextPlace | null,
): { rects: Rect[]; current: Rect | null } {
  const ranges: Range[] = []
  let picked: Range | undefined
  const currentNode = current ? designText[current.node] : undefined
  searching = !!query.trim()
  if (searching) {
    watchSize()
    for (const run of readableText(document)) {
      for (const { at, length } of matchesIn(run.map((node) => node.data).join(''), query, options)) {
        const range = rangeIn(run, at, length)
        ranges.push(range)
        if (run[0] === currentNode && at === current?.at) picked = range
      }
    }
  }
  showSheet(ranges.length > 0)
  /* no Highlight API (an older browser): the editor's cut-outs still show the matches */
  if (typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined') {
    const others = ranges.filter((range) => range !== picked)
    if (others.length) CSS.highlights.set(ALL, new Highlight(...others))
    else CSS.highlights.delete(ALL)
    if (picked) CSS.highlights.set(CURRENT, new Highlight(picked))
    else CSS.highlights.delete(CURRENT)
  }
  const box = (r: DOMRect): Rect => ({ x: r.left - bleed, y: r.top - bleed, width: r.width, height: r.height })
  return {
    rects: ranges.flatMap((range) => [...range.getClientRects()].map(box)),
    current: picked ? visiblePart(picked) : null,
  }
}

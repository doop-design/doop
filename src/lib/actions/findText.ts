/* Find and replace over frame HTML: the text a person reads, never markup,
   scripts or styles. A match lives inside one text node (as a browser's own
   find does it across a styled run, it is two matches here, which is what a
   replace can change safely). Pure: HTML in, matches or HTML out. */

import { elementPath, readDocument } from '../layers'
import { USE_TAG } from '../../../shared/components'
import { DOOP_ATTR } from '../../../shared/doopAttrs'
import { matchesIn, readableText, type FindOptions, type TextPlace } from '../../../shared/textMatch'

/** One text node of a frame: what a search reads, kept without the document. */
export interface TextRun {
  /** the element whose text it is, as the Layers panel paths it */
  selector: string
  text: string
  /** protected from a direct HTML replacement */
  locked: boolean
}

export interface TextMatch {
  /** where the match is, for the live frame to find it by */
  place: TextPlace
  /** the element whose text holds the match, as the Layers panel paths it */
  selector: string
  /** the text around the match, for the results list */
  before: string
  text: string
  after: string
  /** found but protected from a direct HTML replacement */
  locked: boolean
}

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

/** The document's texts, one node each: the parser itself splits a very long one into nodes side by side. */
function textNodes(doc: Document): Text[] {
  doc.body.normalize()
  return readableText(doc).map(([node]) => node!)
}

// Linked text is searchable. Only the guarded editor can change its assignments.
const protectedText = `[${DOOP_ATTR.locked}], [${DOOP_ATTR.instance}], [${DOOP_ATTR.lostUse}], ${USE_TAG}`
const isLocked = (node: Text) => !!node.parentElement?.closest(protectedText)

/* what a narrow results row shows around a match: a little before it, so the match itself stays in view */
const BEFORE = 16
const AFTER = 40

/** The text before a match, cut at a word where it is long. */
function textBefore(text: string, at: number): string {
  if (at <= BEFORE) return text.slice(0, at).trimStart()
  const cut = text.slice(at - BEFORE, at)
  const word = cut.search(/\s/)
  return `…${word === -1 ? cut : cut.slice(word).trimStart()}`
}

/** Every text a person reads in the frame, in reading order: a match's `place.node` counts them. */
export function textRuns(html: string): TextRun[] {
  if (!html) return []
  return textNodes(readDocument(html)).map((node) => ({
    selector: elementPath(node.parentElement!),
    text: node.data,
    locked: isLocked(node),
  }))
}

/** Every match of `query` in the frame's text, in reading order. */
export function findInRuns(runs: TextRun[], query: string, options: FindOptions = {}): TextMatch[] {
  if (!query.trim()) return []
  return runs.flatMap(({ selector, text, locked }, node) =>
    matchesIn(text, query, options).map(({ at, length }) => ({
      place: { node, at },
      selector,
      before: textBefore(text, at),
      text: text.slice(at, at + length),
      after: text.slice(at + length, at + length + AFTER).trimEnd(),
      locked,
    })),
  )
}

/** The frame's HTML with `query` replaced: every match, or only the
 *  `only`-th (0-based, in the order `findInRuns` lists them). Matches in
 *  protected layers are counted, so the numbering agrees with the search, and
 *  left as they are. Null when nothing was replaced. With `only`, `next` numbers the first match after the new text
 *  as the changed frame is searched: what was put in can hold a match, or make one with the text beside it. */
export function replaceInHtml(
  html: string,
  query: string,
  replacement: string,
  { only, ...options }: FindOptions & { only?: number } = {},
): { html: string; count: number; next?: number } | null {
  if (!query.trim()) return null
  const doc = parse(html)
  let seen = 0
  let count = 0
  let next: number | undefined
  for (const node of textNodes(doc)) {
    const offsets = matchesIn(node.data, query, options)
    if (!offsets.length) continue
    /* right to left, so the earlier offsets still hold after each swap */
    const picked = offsets
      .map(({ at, length }, i) => ({ at, length, n: seen + i }))
      .filter(({ n }) => only === undefined || n === only)
      .reverse()
    seen += offsets.length
    if (isLocked(node)) {
      if (only !== undefined && seen > only) break
      continue
    }
    for (const { at, length } of picked) {
      if (node.data.slice(at, at + length) === replacement) continue
      node.replaceData(at, length, replacement)
      count++
      if (only === undefined) continue
      const upTo = matchesIn(node.data, query, options).filter((m) => m.at < at + replacement.length)
      next = seen - offsets.length + upTo.length
    }
    if (only !== undefined && seen > only) break
  }
  if (!count) return null
  return { html: '<!doctype html>\n' + doc.documentElement.outerHTML, count, ...(next === undefined ? {} : { next }) }
}

/* Find and replace over frame HTML: the text a person reads, never markup,
   scripts or styles. A match lives inside one text node (as a browser's own
   find does it across a styled run, it is two matches here, which is what a
   replace can change safely). Pure: HTML in, matches or HTML out. */

import { elementPath } from '../layers'
import { USE_TAG } from '../../../shared/components'
import { DOOP_ATTR } from '../../../shared/doopAttrs'
import { matchesIn, readableText, type TextPlace } from '../../../shared/textMatch'

export interface FindOptions {
  matchCase?: boolean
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

/* a parsed document never holds two text nodes side by side */
const textNodes = (doc: Document) => readableText(doc).map(([node]) => node!)

// Linked text is searchable. Only the guarded editor can change its assignments.
const protectedText = `[${DOOP_ATTR.locked}], [${DOOP_ATTR.instance}], [${DOOP_ATTR.lostUse}], ${USE_TAG}`
const isLocked = (node: Text) => !!node.parentElement?.closest(protectedText)

const CONTEXT = 24

/** Every match of `query` in the frame's text, in reading order. */
export function findInHtml(html: string, query: string, { matchCase = false }: FindOptions = {}): TextMatch[] {
  if (!query.trim()) return []
  const out: TextMatch[] = []
  for (const [index, node] of textNodes(parse(html)).entries()) {
    const text = node.data
    const parent = node.parentElement
    if (!parent) continue
    for (const { at, length } of matchesIn(text, query, matchCase)) {
      out.push({
        place: { node: index, at },
        selector: elementPath(parent),
        before: text.slice(Math.max(0, at - CONTEXT), at).trimStart(),
        text: text.slice(at, at + length),
        after: text.slice(at + length, at + length + CONTEXT).trimEnd(),
        locked: isLocked(node),
      })
    }
  }
  return out
}

/** The frame's HTML with `query` replaced: every match, or only the
 *  `only`-th (0-based, in the order `findInHtml` lists them). Matches in
 *  protected layers are counted, so the numbering agrees with the search, and
 *  left as they are. Null when nothing was replaced. */
export function replaceInHtml(
  html: string,
  query: string,
  replacement: string,
  { matchCase = false, only }: FindOptions & { only?: number } = {},
): { html: string; count: number } | null {
  if (!query.trim()) return null
  const doc = parse(html)
  let seen = 0
  let count = 0
  for (const node of textNodes(doc)) {
    const offsets = matchesIn(node.data, query, matchCase)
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
    }
    if (only !== undefined && seen > only) break
  }
  if (!count) return null
  return { html: '<!doctype html>\n' + doc.documentElement.outerHTML, count }
}

/* What find matches in a frame's text, shared by the editor's find (src/lib/actions/findText.ts)
   and the frame runtime that highlights the matches (src/frame-runtime/findMarks.ts), so both
   find the same matches in the same text nodes. */

/** elements whose text a person never reads */
const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE', 'TEXTAREA'])

/** A match's place in a document: its text node's index in `readableTextNodes`, and its offset there. */
export interface TextPlace {
  node: number
  at: number
}

/** The document's readable text nodes, blank ones left out, in document order. */
export function readableTextNodes(doc: Document): Text[] {
  const out: Text[] = []
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (!node.nodeValue?.trim()) return NodeFilter.FILTER_REJECT
      for (let el = node.parentElement; el; el = el.parentElement) {
        if (SKIPPED.has(el.tagName)) return NodeFilter.FILTER_REJECT
      }
      return NodeFilter.FILTER_ACCEPT
    },
  })
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n as Text)
  return out
}

/** Every match of `query` in `text`, left to right, never overlapping, as
 *  offsets and lengths in `text` itself. Matched by a case-insensitive
 *  regular expression rather than by lower-casing both sides: lower-casing
 *  can change a string's length (İ becomes i plus a dot), which would shift
 *  every offset after it. */
export function matchesIn(text: string, query: string, matchCase: boolean): { at: number; length: number }[] {
  if (!query) return []
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(escaped, matchCase ? 'gu' : 'giu')
  return [...text.matchAll(pattern)].map((m) => ({ at: m.index, length: m[0].length }))
}

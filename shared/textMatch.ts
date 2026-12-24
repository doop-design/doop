/* What find matches in a frame's text, shared by the editor's find (src/lib/actions/findText.ts)
   and the frame runtime that highlights the matches (src/frame-runtime/findMarks.ts), so both
   find the same matches in the same places. */

/** elements whose text a person never reads */
const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE', 'TEXTAREA'])

/** A match's place in a document: its text's index in `readableText`, and its offset there. */
export interface TextPlace {
  node: number
  at: number
}

/** The document's readable text, blank text left out, in document order. Each entry is the text nodes
 *  that stand side by side: typing can split a node in a live document, where the saved HTML holds one. */
export function readableText(doc: Document): Text[][] {
  const runs: Text[][] = []
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      for (let el = node.parentElement; el; el = el.parentElement) {
        if (SKIPPED.has(el.tagName)) return NodeFilter.FILTER_REJECT
      }
      return NodeFilter.FILTER_ACCEPT
    },
  })
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const last = runs.at(-1)
    if (last && n.previousSibling === last.at(-1)) last.push(n as Text)
    else runs.push([n as Text])
  }
  return runs.filter((run) => run.some((node) => node.data.trim()))
}

export interface FindOptions {
  matchCase?: boolean
  wholeWords?: boolean
}

const WORD = '[\\p{L}\\p{N}_]'
const startsWord = new RegExp(`^${WORD}`, 'u')
const endsWord = new RegExp(`${WORD}$`, 'u')

/** The pattern a query searches with, its characters taken literally. A case-insensitive regular expression rather
 *  than lower-casing both sides: lower-casing can change a string's length (İ becomes i plus a dot), which would
 *  shift every offset after it. Whole words are bounded only where the query itself starts or ends in one. */
export function queryPattern(query: string, { matchCase, wholeWords }: FindOptions, flags = ''): RegExp {
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const before = wholeWords && startsWord.test(query) ? `(?<!${WORD})` : ''
  const after = wholeWords && endsWord.test(query) ? `(?!${WORD})` : ''
  return new RegExp(before + literal + after, `${flags}${matchCase ? '' : 'i'}u`)
}

/** Every match of `query` in `text`, left to right, never overlapping, as offsets and lengths in `text` itself. */
export function matchesIn(text: string, query: string, options: FindOptions): { at: number; length: number }[] {
  if (!query) return []
  return [...text.matchAll(queryPattern(query, options, 'g'))].map((m) => ({ at: m.index, length: m[0].length }))
}

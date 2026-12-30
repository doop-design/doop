import { parse as parse5Html, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { DOOP_ATTR } from './doopAttrs.ts'

type Element = Tree.Element

type MatchKind = 'text' | 'attribute' | 'instance_prop' | 'override' | 'component_default'

export interface CanvasMatch {
  kind: MatchKind
  element?: string
  field?: string
  snippet: string
}

/* `title` never renders its text; a `textarea` does — its value and its placeholder are
   both text people read, so it stays searchable */
const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'title'])
const STYLE_ATTRS = new Set(['style', 'class', 'srcset', 'sizes'])
/** Doop bookkeeping; the two holding authored values (props, overrides) are decoded instead. */
const DOOP_PREFIX = 'data-doop-'
const CONTEXT = 30

/** Matched by regex rather than by lower-casing both sides: lower-casing can
 *  change a string's length (İ becomes i plus a dot) and shift every offset after it. */
const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A non-breaking space reads as a space; one character for one, so offsets stay valid. */
const plainSpace = (value: string) => value.replace(/\u00a0/g, ' ')

export function holdsQuery(value: string, query: string, matchCase: boolean): boolean {
  return offsetsIn(value, query, matchCase).length > 0
}

function offsetsIn(value: string, query: string, matchCase: boolean): number[] {
  const pattern = new RegExp(escapePattern(plainSpace(query)), matchCase ? 'gu' : 'giu')
  return [...plainSpace(value).matchAll(pattern)].map((match) => match.index ?? 0)
}

function snippetOf(value: string, at: number, length: number): string {
  const start = Math.max(0, at - CONTEXT)
  const end = Math.min(value.length, at + length + CONTEXT)
  return `${start > 0 ? '…' : ''}${value.slice(start, at)}«${value.slice(at, at + length)}»${value.slice(at + length, end)}${end < value.length ? '…' : ''}`
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

/** Every string value inside decoded JSON, with its path. A stored override nests
 *  JSON inside an escaped string, so a string that parses is descended into again. */
function jsonStrings(value: unknown, path: string[] = []): [string, string][] {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    const nested = trimmed.startsWith('{') || trimmed.startsWith('[') ? safeParse(value) : undefined
    if (nested && typeof nested === 'object') return jsonStrings(nested, path)
    return [[path.join('.'), value]]
  }
  if (Array.isArray(value)) return value.flatMap((entry: unknown, i) => jsonStrings(entry, [...path, String(i)]))
  if (value && typeof value === 'object')
    return Object.entries(value as Record<string, unknown>).flatMap(([key, entry]) =>
      jsonStrings(entry, [...path, key]),
    )
  return []
}

/** The field a decoded value lives under. In an override, wrappers — `parts`, a part key
 *  and its `attrs` record, a `data-doop-*` holder — are not part of its name. A prop's
 *  own name is kept whole, including `parts` and `attrs`. */
function readablePath(path: string, kind: MatchKind): string {
  if (kind === 'instance_prop') return path
  const segments = path.split('.').filter(Boolean)
  const kept: string[] = []
  for (const [i, segment] of segments.entries()) {
    if (segment === 'parts' && segments.length > 1) continue
    if (segment === 'attrs' && kept.length > 0) kept.pop()
    else if (segment.startsWith(DOOP_PREFIX)) return segments.slice(i + 1).join('.') || kept.join('.')
    else kept.push(segment)
  }
  return kept.join('.')
}

const ESCAPABLE = /[&<>"']/
const UNPLAIN = /[^\x20-\x7e]/
/* Whitespace and every entity spelling of a space, as a gap between two words */
const WORD_GAP = '(?:\\s|&nbsp;|&#0*160;|&#[xX]0*a0;|&#0*32;|&#[xX]0*20;|\\\\u00[aA]0)+'
/* Letters and digits encoded as numeric references still read as the word searched for. */
function encodedChar(ch: string, matchCase: boolean): string {
  const variants = matchCase ? [ch] : [...new Set([ch, ch.toLowerCase(), ch.toUpperCase()])]
  const codes = [...new Set(variants.map((variant) => variant.codePointAt(0)!))]
  const forms = codes.flatMap((code) => {
    const hex = code.toString(16)
    /* under the `i` flag the two spellings are the same branch, and duplicates backtrack
       exponentially on a repeated letter that fails at the end */
    const hexes = matchCase && hex !== hex.toUpperCase() ? [hex, hex.toUpperCase()] : [hex]
    return [`&#0*${code};?`, ...hexes.map((part) => `&#[xX]0*${part};?`)]
  })
  return `(?:${[escapePattern(ch), ...forms].join('|')})`
}

function encodedWord(word: string, matchCase: boolean): string {
  return [...word].map((ch) => encodedChar(ch, matchCase)).join('')
}

/**
 * Whether the raw source could hold `query`: an absent word across 300 frames is
 * ~15 s of parse5 against ~100 ms of scanning. Anything the serializer may have
 * rewritten (an escapable or non-ASCII character, an edge space) answers yes, so
 * it only says no when no reading of the document could match.
 */
function rawMayHold(html: string, query: string, matchCase: boolean): boolean {
  if (ESCAPABLE.test(query) || UNPLAIN.test(query)) return true
  if (query !== query.trim()) return true
  /* a named reference can stand for punctuation; numeric forms are handled per character below */
  if (/[^A-Za-z0-9 ]/.test(query)) return true
  const pattern = new RegExp(
    query
      .split(/ +/)
      .filter(Boolean)
      .map((word) => encodedWord(word, matchCase))
      .join(WORD_GAP),
    matchCase ? 'u' : 'iu',
  )
  return pattern.test(html)
}

const idOf = (el: Element) => el.attrs.find((attr) => attr.name === DOOP_ATTR.id)?.value

function parentId(node: Tree.Node): string | undefined {
  const parent = 'parentNode' in node ? (node.parentNode as Tree.ParentNode | null) : null
  return parent && 'tagName' in parent ? idOf(parent as Element) : undefined
}

/**
 * Matches of `query` in one document: text, readable attribute values, and the
 * prop/override JSON decoded into what it says. `limit` caps the matches built
 * while `count` stays exact; `deadline` stops the walk early, `complete` false.
 */
export function searchHtml(
  html: string,
  query: string,
  options: {
    matchCase?: boolean
    limit?: number
    skip?: (el: Element) => boolean
    deadline?: number
  } = {},
): { matches: CanvasMatch[]; count: number; complete: boolean } {
  const matchCase = options.matchCase === true
  const limit = options.limit ?? Infinity
  if (!rawMayHold(html, query, matchCase)) return { matches: [], count: 0, complete: true }
  const out: CanvasMatch[] = []
  let count = 0
  const push = (match: Omit<CanvasMatch, 'snippet'>, value: string, at: number) => {
    count += 1
    if (out.length < limit) out.push({ ...match, snippet: snippetOf(value, at, query.length) })
  }

  const stack: Tree.Node[] = [...parse5Html(html).childNodes]
  let complete = true
  let visited = 0
  while (stack.length) {
    /* checked every 512 nodes: Date.now() per node would cost more than the walk it bounds */
    if (++visited % 512 === 0 && options.deadline !== undefined && Date.now() > options.deadline) {
      complete = false
      break
    }
    const node = stack.pop()!
    if ('tagName' in node) {
      const el = node as Element
      if (SKIPPED.has(el.tagName)) continue
      if (options.skip?.(el)) continue
      for (const attr of el.attrs) {
        if (attr.name.startsWith(DOOP_PREFIX) || STYLE_ATTRS.has(attr.name)) continue
        for (const at of offsetsIn(attr.value, query, matchCase))
          push({ kind: 'attribute', element: idOf(el), field: attr.name }, attr.value, at)
      }
      const jsonSources: [string, MatchKind][] = [
        [DOOP_ATTR.props, 'instance_prop'],
        [DOOP_ATTR.overrides, 'override'],
      ]
      for (const [name, kind] of jsonSources) {
        const raw = el.attrs.find((attr) => attr.name === name)?.value
        const decoded = raw ? safeParse(raw) : undefined
        if (!decoded || typeof decoded !== 'object') continue
        for (const [path, value] of jsonStrings(decoded))
          for (const at of offsetsIn(value, query, matchCase))
            push({ kind, element: idOf(el), field: readablePath(path, kind) }, value, at)
      }
    } else if ('value' in node && typeof node.value === 'string') {
      for (const at of offsetsIn(node.value, query, matchCase))
        push({ kind: 'text', element: parentId(node) }, node.value, at)
    }
    /* one at a time: `push(...children)` throws past the argument limit on a very wide frame,
       failing the whole search instead of returning an incomplete one */
    if ('childNodes' in node) for (const child of node.childNodes) stack.push(child)
  }
  return { matches: out, count, complete }
}

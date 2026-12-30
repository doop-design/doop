/* The markdown agents write in a chat answer, parsed into blocks and inline
   spans the chat renders as React elements (never as HTML, so nothing an agent
   writes can inject markup). Covers paragraphs, headings, bullet and numbered
   lists, blockquotes, horizontal rules, GFM tables, fenced code, bold, italic,
   strikethrough, inline code, links (http(s), mailto, and safe root-relative
   paths) and autolinks. Anything else stays literal text. */

export type TableAlignment = 'left' | 'center' | 'right'

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'strong'; children: Inline[] }
  | { kind: 'em'; children: Inline[] }
  | { kind: 'del'; children: Inline[] }
  | { kind: 'link'; href: string; children: Inline[] }

export type Block =
  | { kind: 'paragraph'; lines: Inline[][] }
  | { kind: 'heading'; level: number; children: Inline[] }
  | { kind: 'list'; ordered: boolean; start: number; items: Inline[][] }
  | { kind: 'blockquote'; blocks: Block[] }
  | { kind: 'hr' }
  | { kind: 'table'; alignments: TableAlignment[]; headers: Inline[][]; rows: Inline[][][] }
  | { kind: 'code'; text: string }

const FENCE = /^\s*```/
const HEADING = /^(#{1,6})\s+(.*)$/
const HR = /^\s*(?:(-)\s*(?:\1\s*){2,}|(\*)\s*(?:\2\s*){2,}|(_)\s*(?:\3\s*){2,})$/
const QUOTE = /^\s*>\s?(.*)$/
const BULLET = /^\s*[-*+]\s+(.*)$/
const NUMBERED = /^\s*(\d{1,9})[.)]\s+(.*)$/
const TABLE_SEP_CELL = /^:?-{3,}:?$/

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let paragraph: string[] = []

  const closeParagraph = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', lines: paragraph.map(parseInline) })
    paragraph = []
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    /* a fence that never closes (a stray one, or a reply cut short) stays text */
    const close = FENCE.test(line) ? lines.findIndex((l, j) => j > i && FENCE.test(l)) : -1
    if (close > i) {
      closeParagraph()
      blocks.push({ kind: 'code', text: lines.slice(i + 1, close).join('\n') })
      i = close
      continue
    }
    if (!line.trim()) {
      closeParagraph()
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      closeParagraph()
      blocks.push({ kind: 'heading', level: (heading[1] ?? '#').length, children: parseInline(heading[2] ?? '') })
      continue
    }
    if (HR.test(line)) {
      closeParagraph()
      blocks.push({ kind: 'hr' })
      continue
    }
    const quote = QUOTE.exec(line)
    if (quote) {
      closeParagraph()
      const quoted: string[] = [quote[1] ?? '']
      while (i + 1 < lines.length) {
        const nextQuote = QUOTE.exec(lines[i + 1] ?? '')
        if (!nextQuote) break
        quoted.push(nextQuote[1] ?? '')
        i++
      }
      blocks.push({ kind: 'blockquote', blocks: parseMarkdown(quoted.join('\n')) })
      continue
    }
    const nextLine = lines[i + 1]
    if (line.includes('|') && nextLine !== undefined && isTableSeparator(nextLine)) {
      const headerCells = splitTableRow(line)
      const sepCells = splitTableRow(nextLine)
      if (headerCells.length > 0 && sepCells.length === headerCells.length) {
        closeParagraph()
        const alignments: TableAlignment[] = sepCells.map((cell) => {
          const left = cell.startsWith(':')
          const right = cell.endsWith(':')
          if (left && right) return 'center'
          if (right) return 'right'
          return 'left'
        })
        const rows: Inline[][][] = []
        i++
        while (i + 1 < lines.length) {
          const rowLine = lines[i + 1] ?? ''
          if (
            !rowLine.trim() ||
            !rowLine.includes('|') ||
            FENCE.test(rowLine) ||
            HEADING.test(rowLine) ||
            HR.test(rowLine) ||
            QUOTE.test(rowLine) ||
            BULLET.test(rowLine) ||
            NUMBERED.test(rowLine)
          )
            break
          const cells = splitTableRow(rowLine)
          const normalized = Array.from({ length: headerCells.length }, (_, col) => parseInline(cells[col] ?? ''))
          rows.push(normalized)
          i++
        }
        blocks.push({ kind: 'table', alignments, headers: headerCells.map(parseInline), rows })
        continue
      }
    }
    const bullet = BULLET.exec(line)
    const numbered = bullet ? null : NUMBERED.exec(line)
    if (bullet || numbered) {
      closeParagraph()
      const ordered = !bullet
      const item = (bullet?.[1] ?? numbered?.[2] ?? '').trim()
      const last = blocks.at(-1)
      if (last?.kind === 'list' && last.ordered === ordered) last.items.push(parseInline(item))
      else blocks.push({ kind: 'list', ordered, start: Number(numbered?.[1] ?? 1), items: [parseInline(item)] })
      continue
    }
    /* an indented line right under a list item continues it */
    const last = blocks.at(-1)
    if (!paragraph.length && last?.kind === 'list' && /^\s+\S/.test(line) && !blankBefore(lines, i)) {
      const items = last.items
      items[items.length - 1] = [...(items.at(-1) ?? []), { kind: 'text', text: ' ' }, ...parseInline(line.trim())]
      continue
    }
    paragraph.push(line)
  }
  closeParagraph()
  return blocks
}

function blankBefore(lines: string[], i: number): boolean {
  return i > 0 && !(lines[i - 1] ?? '').trim()
}

function isTableSeparator(line: string): boolean {
  if (!line.includes('|')) return false
  const cells = splitTableRow(line)
  return cells.length > 0 && cells.every((cell) => TABLE_SEP_CELL.test(cell))
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|') && !isEscaped(trimmed, trimmed.length - 1)) trimmed = trimmed.slice(0, -1)
  const cells: string[] = []
  let cell = ''
  let i = 0
  while (i < trimmed.length) {
    const ch = trimmed[i]
    if (ch === '`') {
      const end = trimmed.indexOf('`', i + 1)
      if (end > i) {
        cell += trimmed.slice(i, end + 1)
        i = end + 1
        continue
      }
    }
    if (ch === '\\' && trimmed[i + 1] === '|') {
      cell += '|'
      i += 2
      continue
    }
    if (ch === '|') {
      cells.push(cell.trim())
      cell = ''
      i++
      continue
    }
    cell += ch
    i++
  }
  cells.push(cell.trim())
  return cells
}

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0
  for (let k = index - 1; k >= 0 && text[k] === '\\'; k--) backslashes++
  return backslashes % 2 === 1
}

const SAFE_HREF = /^(https?:\/\/|mailto:|\/(?![/\\]))/i
const ANGLE_LINK = /^<(https?:\/\/[^\s<>]+)>/i
const BARE_URL = /^https?:\/\/[^\s<>]+/i

/** Bold, italic, strikethrough, inline code, links and autolinks in one line; unmatched markers stay text. */
export function parseInline(text: string): Inline[] {
  return parseInlineSpans(text, true)
}

function parseInlineSpans(text: string, allowLinks: boolean): Inline[] {
  const out: Inline[] = []
  let plain = ''
  const flush = () => {
    if (plain) out.push({ kind: 'text', text: plain })
    plain = ''
  }

  let i = 0
  while (i < text.length) {
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1)
      if (end > i + 1) {
        flush()
        out.push({ kind: 'code', text: text.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }

    const ch = text[i]
    if (ch === '~' && text[i + 1] === '~') {
      const span = strikeAt(text, i, allowLinks)
      if (span) {
        flush()
        out.push(span.node)
        i = span.end
        continue
      }
    }

    if (ch === '*' || ch === '_') {
      const span = emphasisAt(text, i, allowLinks)
      if (span) {
        flush()
        out.push(span.node)
        i = span.end
        continue
      }
    }

    if (allowLinks && ch === '[') {
      const link = linkAt(text, i)
      if (link) {
        flush()
        out.push(link.node)
        i = link.end
        continue
      }
    }

    if (allowLinks && ch === '<') {
      const match = ANGLE_LINK.exec(text.slice(i))
      if (match?.[1]) {
        flush()
        out.push({ kind: 'link', href: match[1], children: [{ kind: 'text', text: match[1] }] })
        i += match[0].length
        continue
      }
    }

    if (allowLinks && (ch === 'h' || ch === 'H') && !/\w/.test(text[i - 1] ?? '')) {
      const link = bareUrlAt(text, i)
      if (link) {
        flush()
        out.push(link.node)
        i = link.end
        continue
      }
    }

    plain += ch
    i++
  }
  flush()
  return out
}

function strikeAt(text: string, i: number, allowLinks: boolean): Span | null {
  const from = i + 2
  if (!text[from] || /\s/.test(text[from])) return null
  let j = from
  while (j < text.length) {
    if (text[j] === '`') {
      const end = text.indexOf('`', j + 1)
      if (end > j) {
        j = end + 1
        continue
      }
    }
    if (text[j] === '~' && text[j + 1] === '~' && j > from && !/\s/.test(text[j - 1] ?? '')) {
      return { node: { kind: 'del', children: parseInlineSpans(text.slice(from, j), allowLinks) }, end: j + 2 }
    }
    j++
  }
  return null
}

function countChar(text: string, target: string): number {
  let count = 0
  for (let k = 0; k < text.length; k++) if (text[k] === target) count++
  return count
}

function bareUrlAt(text: string, i: number): Span | null {
  const match = BARE_URL.exec(text.slice(i))
  if (!match) return null
  let href = match[0]
  while (href.length > 0) {
    const trimmed = href.replace(/[.,;:!?]+$/, '')
    if (trimmed !== href) {
      href = trimmed
      continue
    }
    if (href.endsWith(')') && countChar(href, ')') > countChar(href, '(')) {
      href = href.slice(0, -1)
      continue
    }
    if (href.endsWith(']') && countChar(href, ']') > countChar(href, '[')) {
      href = href.slice(0, -1)
      continue
    }
    break
  }
  if (!/^https?:\/\/\S/i.test(href)) return null
  return { node: { kind: 'link', href, children: [{ kind: 'text', text: href }] }, end: i + href.length }
}

type Span = { node: Inline; end: number }

/* `***x***` is bold italic, `**x**` bold, `*x*` italic. `_x_` is italic only at
   a word edge, and `__` is never bold, so snake_case and __init__ stay as written. */
function emphasisAt(text: string, i: number, allowLinks: boolean): Span | null {
  const marker = text[i] ?? ''
  let run = 0
  while (text[i + run] === marker && run < 3) run++
  if (marker === '_') run = 1
  if (marker === '_' && /\w/.test(text[i - 1] ?? '')) return null
  for (let size = run; size >= 1; size--) {
    const close = findClose(text, i + size, marker, size)
    if (close < 0) continue
    const after = close + size
    if (marker === '_' && /\w/.test(text[after] ?? '')) continue
    const inner = parseInlineSpans(text.slice(i + size, close), allowLinks)
    const node: Inline =
      size === 3
        ? { kind: 'strong', children: [{ kind: 'em', children: inner }] }
        : { kind: size === 2 ? 'strong' : 'em', children: inner }
    return { node, end: after }
  }
  return null
}

/* The closing run of `size` markers for content starting at `from`: the
   content may not start or end with a space, and a longer run inside it
   (bold inside italics) is skipped as a whole. */
function findClose(text: string, from: number, marker: string, size: number): number {
  if (!text[from] || /\s/.test(text[from])) return -1
  let j = from
  while (j < text.length) {
    if (text[j] === '`') {
      const end = text.indexOf('`', j + 1)
      if (end > j) {
        j = end + 1
        continue
      }
    }
    if (text[j] !== marker) {
      j++
      continue
    }
    let run = 0
    while (text[j + run] === marker) run++
    if (run === size && j > from && !/\s/.test(text[j - 1] ?? '')) return j
    j += run
  }
  return -1
}

/* `[label](href)`, the href allowed balanced parentheses as Wikipedia's use */
function linkAt(text: string, i: number): Span | null {
  const labelEnd = text.indexOf('](', i + 1)
  if (labelEnd <= i + 1 || text.slice(i + 1, labelEnd).includes(']')) return null
  let depth = 0
  let j = labelEnd + 2
  for (; j < text.length; j++) {
    const c = text[j] ?? ''
    if (/\s/.test(c)) return null
    if (c === '(') depth++
    else if (c === ')') {
      if (depth === 0) break
      depth--
    }
  }
  const href = text.slice(labelEnd + 2, j)
  if (j >= text.length || !SAFE_HREF.test(href)) return null
  return { node: { kind: 'link', href, children: parseInlineSpans(text.slice(i + 1, labelEnd), false) }, end: j + 1 }
}

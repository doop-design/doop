import type { CanvasPageInfo } from './types.ts'

/**
 * How a page list shows in the Pages panel, besides the page names: an icon
 * per page, and dividers between pages, which split the list into groups, as
 * Paper's page list does. Neither changes what is on a page.
 *
 * The icons are a fixed set so every client can draw them (the browser maps
 * each name to a glyph in `src/components/pageIcons.tsx`); a page without one
 * shows the plain page glyph. The names are Paper's own (its MCP's
 * `update_pages`), so a page list reads the same in both and an import from
 * Paper can carry them; the glyphs are Lucide's nearest, not Paper's art.
 */
export const PAGE_ICONS = [
  'arrow',
  'padlock',
  'check',
  'cross',
  'info',
  'question',
  'design',
  'vector',
  'images',
  'table',
  'presentation',
  'blueprint',
  'swatches',
  'bar-chart',
  'line-chart',
  'pie-chart',
  'paper',
] as const

export type PageIconName = (typeof PAGE_ICONS)[number]

/** The icon picker's groups, in order; the plain page comes first, apart. */
export const PAGE_ICON_GROUPS: readonly (readonly PageIconName[])[] = [
  ['arrow', 'padlock', 'check', 'cross', 'info', 'question'],
  ['design', 'vector', 'images', 'table', 'presentation', 'blueprint', 'swatches'],
  ['bar-chart', 'line-chart', 'pie-chart'],
  ['paper'],
]

export function isPageIcon(value: unknown): value is PageIconName {
  return typeof value === 'string' && (PAGE_ICONS as readonly string[]).includes(value)
}

/** The page with its icon set, or taken off (null), so a page without one stores nothing. */
export function withPageIcon(page: CanvasPageInfo, icon: PageIconName | null): CanvasPageInfo {
  const { icon: _icon, ...rest } = page
  return icon ? { ...rest, icon } : rest
}

/* ── dividers ──────────────────────────────────────────────────────────────
 * Dividers are rows of their own between pages. A canvas's dividers are its
 * divider slots: one count per gap in the page list, `slots[k]` dividers
 * right above page k and `slots[pages.length]` after the last page, so a list
 * of n pages has n + 1 slots. Rows in one slot are alike, so a divider has no
 * id: its place is its identity.
 *
 * Dividers stay where they are when pages move: a page dragged out from
 * between two dividers leaves them next to each other. So the slots belong to
 * the list's gaps, not to pages (`carryDividerSlots` keeps them across a
 * page-list edit). They are stored on the pages all the same (`dividersAbove`,
 * and `dividersBelow` on the last page), which keeps them in the page list a
 * canvas already saves and copies.
 */

/** The most dividers on a canvas: enough to group a list, few enough that a
 *  client or an agent cannot pad one with thousands. There is no limit per
 *  gap: deleting a page joins the gaps on either side of it, and the list
 *  must stay one that every route takes. */
export const MAX_DIVIDERS = 100

const count = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0)

/** The page list's divider slots, read off its pages. */
export function dividerSlots(pages: readonly CanvasPageInfo[]): number[] {
  const slots = pages.map((page) => count(page.dividersAbove))
  slots.push(count(pages.at(-1)?.dividersBelow))
  return slots
}

/** The pages with `slots` written onto them, every other divider field
 *  dropped. `slots` must have one more entry than there are pages. */
export function withDividerSlots(pages: readonly CanvasPageInfo[], slots: readonly number[]): CanvasPageInfo[] {
  return pages.map((page, index) => {
    const { dividersAbove: _above, dividersBelow: _below, ...rest } = page
    const above = count(slots[index])
    const below = index === pages.length - 1 ? count(slots[pages.length]) : 0
    return { ...rest, ...(above ? { dividersAbove: above } : {}), ...(below ? { dividersBelow: below } : {}) }
  })
}

/** The divider slots after a page-list edit from `before` to `after` (lists
 *  of page ids), as rows of the list would behave. A page that goes takes its
 *  place with it, so the dividers on either side of it end up side by side; a
 *  page that moves goes and comes back. The pages that keep their order (the
 *  longest run of them) stay put, and so do the dividers around them. A page
 *  that comes in lands with no divider of its own: right below the page
 *  before it (a copy stays with its source), or, at the end of the list,
 *  below any dividers there, so it starts the group they open. */
export function carryDividerSlots(
  slots: readonly number[],
  before: readonly string[],
  after: readonly string[],
): number[] {
  const next = before.map((_id, index) => count(slots[index]))
  next.push(count(slots[before.length]))
  const from = new Map(before.map((id, index) => [id, index]))
  const stay = new Set(longestRun(after.flatMap((id) => (from.has(id) ? [from.get(id)!] : []))))
  for (let index = before.length - 1; index >= 0; index--) {
    if (stay.has(index)) continue
    next[index] = next[index]! + next[index + 1]!
    next.splice(index + 1, 1)
  }
  let length = next.length - 1
  after.forEach((id, index) => {
    if (stay.has(from.get(id) ?? -1)) return
    if (index >= length) next.push(0)
    else next.splice(index, 0, 0)
    length++
  })
  return next
}

/** The longest increasing run in `values` (not necessarily adjacent), as values. */
function longestRun(values: readonly number[]): number[] {
  const best: number[][] = []
  for (const value of values) {
    let longest: number[] = []
    for (const run of best) if (run.at(-1)! < value && run.length > longest.length) longest = run
    best.push([...longest, value])
  }
  return best.reduce((a, b) => (b.length > a.length ? b : a), [])
}

/** `slots` with an empty gap opened right below page `index`: where a copy
 *  of that page lands, so it stays with its source, above the dividers that
 *  were below it (the end of the list too). */
export function slotsWithCopyBelow(slots: readonly number[], index: number): number[] {
  const next = [...slots]
  next.splice(index + 1, 0, 0)
  return next
}

/** Divider slots as typed by a client, checked against a list of `pages`
 *  pages. Null when they are not: the wrong length, a count that is not a
 *  whole number, too many in all. */
export function readDividerSlots(input: unknown, pages: number): number[] | null {
  if (!Array.isArray(input) || input.length !== pages + 1) return null
  let total = 0
  for (const value of input) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return null
    total += value
  }
  return total > MAX_DIVIDERS ? null : input.map(Number)
}

/** Whether two slot lists are the same. */
export function sameSlots(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

/** One row of the Pages panel, in order: a page, or a divider in slot `slot`. */
export type PageListRow =
  { kind: 'page'; page: CanvasPageInfo; index: number } | { kind: 'divider'; slot: number; nth: number }

/** The Pages panel's rows: each page with the dividers right above it, then
 *  the dividers after the last page. */
export function pageListRows(pages: readonly CanvasPageInfo[]): PageListRow[] {
  const slots = dividerSlots(pages)
  const rows: PageListRow[] = []
  const dividers = (slot: number) => {
    for (let nth = 0; nth < slots[slot]!; nth++) rows.push({ kind: 'divider', slot, nth })
  }
  pages.forEach((page, index) => {
    dividers(index)
    rows.push({ kind: 'page', page, index })
  })
  dividers(pages.length)
  return rows
}

/** `slots` with one divider added to `slot` (Add divider below a page, Duplicate divider). */
export function addDivider(slots: readonly number[], slot: number): number[] | null {
  if (slots[slot] === undefined) return null
  if (slots.reduce((sum, value) => sum + value, 0) >= MAX_DIVIDERS) return null
  return slots.map((value, index) => (index === slot ? value + 1 : value))
}

/** `slots` with one divider taken out of `slot`. */
export function removeDivider(slots: readonly number[], slot: number): number[] | null {
  if (!slots[slot]) return null
  return slots.map((value, index) => (index === slot ? value - 1 : value))
}

/** `slots` with one divider moved from slot `from` to slot `to`. */
export function moveDivider(slots: readonly number[], from: number, to: number): number[] | null {
  if (from === to) return null
  const taken = removeDivider(slots, from)
  if (!taken || taken[to] === undefined) return null
  return taken.map((value, index) => (index === to ? value + 1 : value))
}

/** The page list and its divider slots that `rows` show, read top to bottom. */
export function listOfRows(rows: readonly PageListRow[]): { pages: CanvasPageInfo[]; slots: number[] } {
  const pages: CanvasPageInfo[] = []
  const slots = [0]
  for (const row of rows) {
    if (row.kind === 'divider') slots[slots.length - 1]!++
    else {
      pages.push(row.page)
      slots.push(0)
    }
  }
  return { pages, slots }
}

/** `rows` with the row at `from` moved into the gap `gap` (0 is above the
 *  first row, `rows.length` below the last), as a drag drops it. */
export function moveRow<T>(rows: readonly T[], from: number, gap: number): T[] {
  const next = [...rows]
  const [row] = next.splice(from, 1)
  if (row === undefined) return [...rows]
  next.splice(gap > from ? gap - 1 : gap, 0, row)
  return next
}

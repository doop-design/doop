import { expect, test } from 'vitest'
import {
  MAX_DIVIDERS,
  PAGE_ICONS,
  PAGE_ICON_GROUPS,
  addDivider,
  carryDividerSlots,
  dividerSlots,
  listOfRows,
  moveDivider,
  moveRow,
  pageListRows,
  readDividerSlots,
  removeDivider,
  withDividerSlots,
  withPageIcon,
} from '../shared/pageLook.ts'
import type { CanvasPageInfo } from '../shared/types.ts'

const page = (id: string, extra: Partial<CanvasPageInfo> = {}): CanvasPageInfo => ({
  id,
  name: id.toUpperCase(),
  ...extra,
})

/** A list drawn as text, `-` for a divider: "a - b c -". */
const drawn = (pages: CanvasPageInfo[]) =>
  pageListRows(pages)
    .map((row) => (row.kind === 'divider' ? '-' : row.page.id))
    .join(' ')

test("the icons are Paper's seventeen, grouped as its picker groups them", () => {
  expect(PAGE_ICONS).toEqual([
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
  ])
  expect(PAGE_ICON_GROUPS.flat()).toEqual([...PAGE_ICONS])
})

test('an icon is set on its page and taken off without a trace', () => {
  const iconed = withPageIcon(page('a', { background: '#ffffff' }), 'table')
  expect(iconed).toEqual({ id: 'a', name: 'A', background: '#ffffff', icon: 'table' })
  expect(withPageIcon(iconed, null)).toEqual({ id: 'a', name: 'A', background: '#ffffff' })
})

test('slots are read off the pages and written back, the trailing ones on the last page', () => {
  const pages = withDividerSlots([page('a'), page('b'), page('c')], [1, 0, 2, 1])
  expect(pages).toEqual([
    { id: 'a', name: 'A', dividersAbove: 1 },
    { id: 'b', name: 'B' },
    { id: 'c', name: 'C', dividersAbove: 2, dividersBelow: 1 },
  ])
  expect(dividerSlots(pages)).toEqual([1, 0, 2, 1])
  expect(drawn(pages)).toBe('- a b - - c -')
  /* a stray count on a page that is no longer last is not a trailing divider */
  expect(dividerSlots([page('a', { dividersBelow: 3 }), page('b')])).toEqual([0, 0, 0])
  expect(withDividerSlots(pages, [0, 0, 0, 0])).toEqual([page('a'), page('b'), page('c')])
})

test('rows read back into the same list', () => {
  const pages = withDividerSlots([page('a'), page('b')], [0, 2, 1])
  expect(listOfRows(pageListRows(pages))).toEqual({ pages, slots: [0, 2, 1] })
})

test('a page dragged out from between two dividers leaves them side by side', () => {
  const pages = withDividerSlots([page('a'), page('locked'), page('b')], [0, 1, 1, 0])
  expect(drawn(pages)).toBe('a - locked - b')
  /* the page list as an agent saves it: locked moved to the end */
  const slots = carryDividerSlots(dividerSlots(pages), ['a', 'locked', 'b'], ['a', 'b', 'locked'])
  expect(drawn(withDividerSlots([page('a'), page('b'), page('locked')], slots))).toBe('a - - b locked')
})

test('pages that keep their order keep their dividers when another page moves past them', () => {
  const slots = carryDividerSlots([0, 1, 0, 1, 0], ['a', 'b', 'c', 'd'], ['d', 'a', 'b', 'c'])
  /* d moved to the top; the divider above it stays in its gap, above the end */
  expect(
    drawn(
      withDividerSlots(
        ['d', 'a', 'b', 'c'].map((id) => page(id)),
        slots,
      ),
    ),
  ).toBe('d a - b c -')
})

test('a deleted page takes its gap, and undoing brings it back under the page before it', () => {
  const before = withDividerSlots([page('a'), page('x'), page('b')], [0, 0, 1, 0])
  const deleted = carryDividerSlots(dividerSlots(before), ['a', 'x', 'b'], ['a', 'b'])
  expect(drawn(withDividerSlots([page('a'), page('b')], deleted))).toBe('a - b')
  const back = carryDividerSlots(deleted, ['a', 'b'], ['a', 'x', 'b'])
  expect(drawn(withDividerSlots([page('a'), page('x'), page('b')], back))).toBe('a x - b')
})

test('a copy lands right below its source; a page added at the end lands below the dividers there', () => {
  const copied = carryDividerSlots([0, 1, 0], ['a', 'b'], ['a', 'a2', 'b'])
  expect(
    drawn(
      withDividerSlots(
        ['a', 'a2', 'b'].map((id) => page(id)),
        copied,
      ),
    ),
  ).toBe('a a2 - b')
  const added = carryDividerSlots([0, 0, 1], ['a', 'b'], ['a', 'b', 'c'])
  expect(
    drawn(
      withDividerSlots(
        ['a', 'b', 'c'].map((id) => page(id)),
        added,
      ),
    ),
  ).toBe('a b - c')
})

test('a rename or no change keeps every divider where it is', () => {
  expect(carryDividerSlots([1, 0, 2], ['a', 'b'], ['a', 'b'])).toEqual([1, 0, 2])
})

test('dragging a row drops it into the gap it was let go in', () => {
  expect(moveRow(['a', 'b', 'c', 'd'], 0, 3)).toEqual(['b', 'c', 'a', 'd'])
  expect(moveRow(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c'])
  expect(moveRow(['a', 'b', 'c'], 1, 3)).toEqual(['a', 'c', 'b'])
  const pages = withDividerSlots([page('a'), page('b'), page('c')], [0, 1, 0, 0])
  /* rows: a - b c; the divider goes to the very end, then to the very top */
  const atEnd = listOfRows(moveRow(pageListRows(pages), 1, 4))
  expect(atEnd.slots).toEqual([0, 0, 0, 1])
  expect(listOfRows(moveRow(pageListRows(pages), 1, 0)).slots).toEqual([1, 0, 0, 0])
  /* page c dropped between a and the divider */
  const moved = listOfRows(moveRow(pageListRows(pages), 3, 1))
  expect(moved.pages.map((p) => p.id)).toEqual(['a', 'c', 'b'])
  expect(moved.slots).toEqual([0, 0, 1, 0])
})

test('dividers are added, removed and moved within their limits', () => {
  expect(addDivider([0, 0, 0], 1)).toEqual([0, 1, 0])
  expect(addDivider([0, 1, 0], 1)).toEqual([0, 2, 0])
  expect(addDivider([MAX_DIVIDERS - 1, 1], 0)).toBeNull()
  expect(addDivider([0, 0], 5)).toBeNull()
  expect(removeDivider([0, 2, 0], 1)).toEqual([0, 1, 0])
  expect(removeDivider([0, 0, 0], 1)).toBeNull()
  expect(moveDivider([0, 1, 0], 1, 2)).toEqual([0, 0, 1])
  expect(moveDivider([0, 1, 0], 1, 1)).toBeNull()
})

test('slots from a client are checked against the list', () => {
  expect(readDividerSlots([0, 1, 0], 2)).toEqual([0, 1, 0])
  expect(readDividerSlots([0, 1], 2)).toBeNull()
  expect(readDividerSlots([0, 1.5, 0], 2)).toBeNull()
  expect(readDividerSlots([0, -1, 0], 2)).toBeNull()
  expect(
    readDividerSlots(
      Array.from({ length: 20 }, () => 8),
      19,
    ),
  ).toBeNull()
  expect(readDividerSlots('0,1,0', 2)).toBeNull()
})

test('deleting a page between two runs of dividers leaves one run every route still takes', () => {
  const slots = carryDividerSlots([0, 8, 8, 0], ['a', 'x', 'b'], ['a', 'b'])
  expect(slots).toEqual([0, 16, 0])
  expect(readDividerSlots(slots, 2)).toEqual([0, 16, 0])
  expect(removeDivider(slots, 1)).toEqual([0, 15, 0])
  expect(readDividerSlots(removeDivider(slots, 1), 2)).toEqual([0, 15, 0])
  expect(moveDivider(slots, 1, 0)).toEqual([1, 15, 0])
})

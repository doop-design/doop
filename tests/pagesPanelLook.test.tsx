// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Canvas, CanvasPageInfo } from '../shared/types'
import { dividerSlots, withDividerSlots, type PageIconName } from '../shared/pageLook'

/* each applies its change like the real edit does, before its save */
const setPageIcon = vi.fn((_canvas: Canvas, pageId: string, icon: PageIconName | null) => {
  useStore.getState().setPageIconLocal(pageId, icon)
  return Promise.resolve()
})
const setPageDividers = vi.fn((_canvas: Canvas, edit: (slots: number[]) => number[] | null) => {
  const next = edit(dividerSlots(useStore.getState().canvas!.pages!))
  if (next) useStore.getState().setPageDividersLocal(next)
  return Promise.resolve()
})
const savePages = vi.fn((_canvas: Canvas, next: CanvasPageInfo[], _select?: string, dividers?: number[]) => {
  useStore.getState().setPages(dividers ? withDividerSlots(next, dividers) : next, 'c')
  return Promise.resolve()
})
vi.mock('../src/lib/pageEdits', () => ({
  savePages: (...args: Parameters<typeof savePages>) => savePages(...args),
  duplicatePage: () => Promise.resolve(),
  moveFramesToPage: () => Promise.resolve(),
  setPageIcon: (...args: Parameters<typeof setPageIcon>) => setPageIcon(...args),
  setPageDividers: (...args: Parameters<typeof setPageDividers>) => setPageDividers(...args),
}))
vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))

const { useStore } = await import('../src/lib/store')
const { PagesPanel } = await import('../src/components/PagesPanel')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

/* rows: readme rules - spec old */
const canvas: Canvas = {
  id: 'c',
  name: 'Spec',
  pages: [
    { id: 'readme', name: 'Read me', icon: 'arrow' },
    { id: 'rules', name: 'Rules', icon: 'check' },
    { id: 'spec', name: 'Capability spec', icon: 'table', dividersAbove: 1 },
    { id: 'old', name: 'Old drafts' },
  ],
  frames: [],
  createdAt: 0,
  updatedAt: 0,
}

beforeEach(() => {
  vi.clearAllMocks()
  useStore.getState().setCanvas(structuredClone(canvas))
  useStore.getState().setActivePage('readme')
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root.render(<PagesPanel canvasId="c" />))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  document.body.innerHTML = ''
})

const row = (id: string) => container.querySelector<HTMLElement>(`[data-page-id="${id}"]`)!
const dividers = () => [...container.querySelectorAll<HTMLElement>('[data-slot="page-divider"]')]
/* the list as text, `-` for a divider */
const drawn = () =>
  [...container.querySelectorAll<HTMLElement>('[data-row]')]
    .map((el) => (el.dataset.slot === 'page-divider' ? '-' : el.dataset.pageId))
    .join(' ')
/* each row leads with its glyph: Lucide names it in a class */
const glyphOf = (id: string) =>
  [...row(id).querySelector('svg')!.classList].find((c) => c.startsWith('lucide-') && c !== 'lucide-icon')

function openMenu(el: HTMLElement) {
  act(() => {
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }))
  })
}
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
const menuItem = (label: string) => menuItems().find((el) => el.textContent?.trim() === label)

/* the submenu opens a moment after a mouse comes onto its row (Radix waits 100ms) */
async function openIconPicker() {
  act(() => {
    menuItem('Page icon')!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }))
  })
  await vi.waitFor(() => expect(document.querySelector('[data-page-icon="arrow"]')).not.toBeNull())
}

/** Drag `from` and let go on the top (or bottom) half of `onto`. */
function drag(from: HTMLElement, onto: HTMLElement, half: 'top' | 'bottom') {
  const at = document.elementFromPoint
  /* happy-dom lays nothing out: every box is 0 tall at 0, so the pointer's y picks the half */
  document.elementFromPoint = () => onto
  const y = half === 'top' ? -1 : 1
  act(() => {
    from.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 0, clientY: 0 }),
    )
  })
  act(() => {
    window.dispatchEvent(
      new PointerEvent('pointermove', { pointerId: 1, clientX: 0, clientY: y * 20, cancelable: true }),
    )
  })
  act(() => {
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 0, clientY: y, cancelable: true }))
  })
  act(() => {
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 0, clientY: y }))
  })
  document.elementFromPoint = at
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

it('draws each page with its icon, and dividers as rows of their own', () => {
  expect(glyphOf('readme')).toBe('lucide-arrow-big-right')
  expect(glyphOf('spec')).toBe('lucide-table')
  expect(glyphOf('old')).toBe('lucide-file')
  expect(drawn()).toBe('readme rules - spec old')
  expect(dividers()[0]!.getAttribute('role')).toBe('separator')
})

it("adds a divider right below a page from the page's menu, the last page included", async () => {
  openMenu(row('readme'))
  expect(menuItems().map((el) => el.textContent?.trim())).toEqual([
    'Copy link to page',
    'Rename',
    'Duplicate page',
    'Add divider',
    'Page icon',
    'Delete page',
  ])
  act(() => menuItem('Add divider')!.click())
  await settle()
  expect(drawn()).toBe('readme - rules - spec old')
  openMenu(row('old'))
  act(() => menuItem('Add divider')!.click())
  await settle()
  expect(drawn()).toBe('readme - rules - spec old -')
  expect(setPageDividers).toHaveBeenCalledTimes(2)
})

it('duplicates and deletes a divider from its own menu', async () => {
  openMenu(dividers()[0]!)
  expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Duplicate divider', 'Delete divider'])
  act(() => menuItem('Duplicate divider')!.click())
  await settle()
  expect(drawn()).toBe('readme rules - - spec old')
  openMenu(dividers()[1]!)
  act(() => menuItem('Delete divider')!.click())
  await settle()
  openMenu(dividers()[0]!)
  act(() => menuItem('Delete divider')!.click())
  await settle()
  expect(drawn()).toBe('readme rules spec old')
})

it('drags a divider anywhere, the top of the list too, without touching the pages', async () => {
  drag(dividers()[0]!, row('readme'), 'top')
  await settle()
  expect(drawn()).toBe('- readme rules spec old')
  expect(savePages).not.toHaveBeenCalled()
  drag(dividers()[0]!, row('old'), 'bottom')
  await settle()
  expect(drawn()).toBe('readme rules spec old -')
})

it('drags a page between two dividers, saving the order and the dividers together', async () => {
  openMenu(row('spec'))
  act(() => menuItem('Add divider')!.click())
  await settle()
  expect(drawn()).toBe('readme rules - spec - old')
  /* readme, grabbed by its name, dropped on the second divider's top edge: between the two */
  drag(row('readme').querySelector('button')!, dividers()[1]!, 'top')
  await settle()
  expect(savePages).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: 'c' }),
    [
      expect.objectContaining({ id: 'rules' }),
      expect.objectContaining({ id: 'spec' }),
      expect.objectContaining({ id: 'readme' }),
      expect.objectContaining({ id: 'old' }),
    ],
    undefined,
    [0, 1, 0, 1, 0],
  )
  expect(drawn()).toBe('rules - spec readme - old')
})

it("sets a page icon from Paper's grouped list, Page first and checked when the page has none", async () => {
  openMenu(row('old'))
  await openIconPicker()
  const picker = [...document.querySelectorAll<HTMLElement>('[data-page-icon]')]
  expect(picker.map((el) => el.textContent?.trim())).toEqual([
    'Page',
    'Arrow',
    'Padlock',
    'Check',
    'Cross',
    'Info',
    'Question',
    'Design',
    'Vector',
    'Images',
    'Table',
    'Presentation',
    'Blueprint',
    'Swatches',
    'Bar chart',
    'Line chart',
    'Pie chart',
    'Junk',
  ])
  const checked = () => picker.filter((el) => el.querySelector('.lucide-check')).map((el) => el.dataset.pageIcon)
  expect(checked()).toEqual(['none'])
  act(() => document.querySelector<HTMLElement>('[data-page-icon="swatches"]')!.click())
  expect(setPageIcon).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c' }), 'old', 'swatches')
  expect(glyphOf('old')).toBe('lucide-swatch-book')

  openMenu(row('old'))
  await openIconPicker()
  const again = [...document.querySelectorAll<HTMLElement>('[data-page-icon]')]
  expect(again.filter((el) => el.querySelector('.lucide-check')).map((el) => el.dataset.pageIcon)).toEqual(['swatches'])
  act(() => document.querySelector<HTMLElement>('[data-page-icon="none"]')!.click())
  expect(setPageIcon).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c' }), 'old', null)
  expect(glyphOf('old')).toBe('lucide-file')
})

it('gives a viewer the icons and dividers to read but nothing to change', () => {
  act(() => useStore.getState().setCanvas({ ...structuredClone(canvas), role: 'view' }))
  openMenu(row('old'))
  expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Copy link to page'])
  act(() => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  openMenu(dividers()[0]!)
  expect(menuItem('Delete divider')).toBeUndefined()
  expect(drawn()).toBe('readme rules - spec old')
})

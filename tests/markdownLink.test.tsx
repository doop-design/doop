// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ClientCanvas } from '../shared/types.ts'
import { Markdown } from '../src/components/Markdown'
import { useStore } from '../src/lib/store'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const canvas: ClientCanvas = {
  id: 'c1',
  name: 'Test Canvas',
  ownerId: 'u1',
  role: 'edit',
  createdAt: 0,
  updatedAt: 0,
  pages: [
    { id: 'p1', name: 'Page 1' },
    { id: 'p2', name: 'Page 2' },
  ],
  frames: [
    {
      id: 'f1',
      canvasId: 'c1',
      name: 'Frame 1',
      pageId: 'p1',
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      html: '<div><p data-doop-id="abc123">hi</p></div>',
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'u1',
    },
    {
      id: 'f2',
      canvasId: 'c1',
      name: 'Frame 2',
      pageId: 'p2',
      x: 800,
      y: 200,
      width: 400,
      height: 300,
      html: '<div><p data-doop-id="def456">there</p></div>',
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'u1',
    },
  ],
  components: [],
  tokens: [],
  guidelines: [],
}

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  useStore.setState({
    canvas,
    activePageId: 'p1',
    selectedId: null,
    selectedIds: [],
    selectedElement: null,
    flyTo: null,
  })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

it('flies to and selects linked frames and elements, including across pages', () => {
  const initial = useStore.getState()
  const calls: string[] = []
  const origFly = initial.requestFlyTo
  const origSelect = initial.select
  const origPick = initial.pickElement
  useStore.setState({
    requestFlyTo: (id) => {
      calls.push(`fly:${id}`)
      origFly(id)
    },
    select: (id, opts) => {
      calls.push(`select:${id}`)
      origSelect(id, opts)
    },
    pickElement: (el) => {
      calls.push(`pick:${el?.frameId}:${el?.selector}`)
      origPick(el)
    },
  })

  act(() => root.render(<Markdown source="[Target](/c/c1?frame=f2&element=def456)" />))
  const link = container.querySelector('a')!
  act(() => {
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
  })

  expect(calls).toEqual(['fly:f2', 'select:f2', 'pick:f2:[data-doop-id="def456"]'])
  const after = useStore.getState()
  expect(after.activePageId).toBe('p2')
  expect(after.flyTo).toMatchObject({ frameId: 'f2' })
  expect(after.selectedId).toBe('f2')
  expect(after.selectedElement).toEqual({ frameId: 'f2', selector: '[data-doop-id="def456"]' })
})

it('flies to and selects an off-screen frame on the current page', () => {
  const initial = useStore.getState()
  const calls: string[] = []
  const origFly = initial.requestFlyTo
  const origSelect = initial.select
  useStore.setState({
    requestFlyTo: (id) => {
      calls.push(`fly:${id}`)
      origFly(id)
    },
    select: (id, opts) => {
      calls.push(`select:${id}`)
      origSelect(id, opts)
    },
  })

  act(() => root.render(<Markdown source="[Current](/c/c1?frame=f1)" />))
  const link = container.querySelector('a')!
  act(() => {
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
  })

  expect(calls).toEqual(['fly:f1', 'select:f1'])
  expect(useStore.getState().flyTo).toMatchObject({ frameId: 'f1' })
  expect(useStore.getState().selectedId).toBe('f1')
})

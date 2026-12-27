// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { translateSection } from '../shared/sectionGeometry'
import type { CanvasSection, Frame } from '../shared/types'
import { api, ApiError } from '../src/lib/api'
import { editorSession, openEditorSession } from '../src/lib/editorSession'
import { settleSaves } from '../src/lib/editorMutation'
import { undo } from '../src/lib/history'
import { savePages } from '../src/lib/pageEdits'
import {
  beginSectionPreview,
  editSections,
  pageSections,
  rejoinWithSections,
  withPendingSections,
} from '../src/lib/sectionEdits'
import { contentsOf, wrapInSection } from '../src/lib/sections'
import { useStore } from '../src/lib/store'

const SHOP = { id: 'outer', name: 'Shop', x: 0, y: 0, width: 800, height: 600 }
const CART = { ...SHOP, id: 'inner', name: 'Cart', width: 300, height: 300 }
const SCREEN: Frame = {
  id: 'f',
  name: 'Cart',
  canvasId: 'c',
  x: 20,
  y: 60,
  width: 100,
  height: 200,
  html: '',
  createdAt: 1,
  updatedAt: 1,
  updatedBy: 'Tester',
}
const PAGE = { id: 'p', name: 'App', sections: [SHOP] }
const live = useStore.getState

function load(sections: CanvasSection[], frames = [SCREEN]) {
  live().setCanvas({ id: 'c', name: 'Mobile', pages: [{ ...PAGE, sections }], frames, createdAt: 1, updatedAt: 1 })
}
beforeEach(() => {
  openEditorSession('c')
  load([SHOP])
})
afterEach(() => {
  vi.restoreAllMocks()
})

it('moves nested sections and hidden screens, leaving locked, partially enclosed and rotated-out screens behind', () => {
  load(
    [SHOP, CART],
    [
      SCREEN,
      { ...SCREEN, id: 'hidden', hidden: true },
      { ...SCREEN, id: 'locked', locked: true },
      { ...SCREEN, id: 'partial', x: -1 },
      { ...SCREEN, id: 'turned', rotation: 90 },
    ],
  )
  const move = translateSection(contentsOf(SHOP), 100, 40)
  expect(move.changes.map(({ after }) => after?.id)).toEqual(['outer', 'inner'])
  expect(move.frames.map((m) => m.id)).toEqual(['f', 'hidden'])
})

it('undoes a new wrapper and its expanded ancestors together without moving frames', async () => {
  load([SHOP, CART])
  const save = vi.spyOn(api, 'setSections').mockResolvedValue([])
  wrapInSection([SCREEN.id])
  await settleSaves(editorSession())
  expect(save).toHaveBeenCalledTimes(1)
  const [shop, cart, wrapper] = pageSections(live())!
  expect(contentsOf(wrapper!).parent).toBe(cart)
  expect(contentsOf(cart!).parent).toBe(shop)
  expect(contentsOf(wrapper!).frames).toEqual([SCREEN])
  await undo()
  expect(pageSections(live())).toEqual([SHOP, CART])
  expect(live().canvas?.frames).toEqual([SCREEN])
})

it('keeps the smallest enclosing section and its paint-order tie break across undo', async () => {
  const other = { ...CART, id: 'other', x: 10 }
  const sections = [CART, other, { ...SHOP, x: 15 }]
  load(sections)
  expect(contentsOf(CART).frames).toEqual([])
  expect(contentsOf(other).frames).toEqual([SCREEN])
  expect(contentsOf(sections[2]!).frames).toEqual([])
  vi.spyOn(api, 'setSections').mockResolvedValue([])
  editSections([{ before: CART, after: null }])
  await undo()
  expect(contentsOf(other).frames).toEqual([SCREEN])
})

function nudge() {
  const section = pageSections(live())![0]!
  const move = translateSection(contentsOf(section), 10, 0)
  editSections(move.changes, move.frames)
}

it('reapplies rapid nudges over an earlier page broadcast without losing a peer’s rename', async () => {
  vi.spyOn(api, 'setSections').mockResolvedValue([])
  nudge()
  nudge()
  live().upsertFrame({ ...SCREEN, name: 'Basket', updatedAt: 2 })
  live().setPages(withPendingSections([{ ...PAGE, name: 'Checkout', sections: [{ ...SHOP, x: 10 }] }]))
  await settleSaves(editorSession())
  expect(live().canvas?.pages?.[0]).toMatchObject({ name: 'Checkout', sections: [{ x: 20 }] })
  expect(live().canvas?.frames[0]).toMatchObject({ x: 40, name: 'Basket' })
})

it('keeps a second drag over a late echo and cancels only the preview on reconnect', async () => {
  vi.spyOn(api, 'setSections').mockResolvedValue([])
  const initial = live().canvas!
  nudge()
  const draft = beginSectionPreview('p', () => draft.clear())
  draft.move(translateSection(contentsOf(pageSections(live())![0]!), 20, 0))
  live().upsertFrameMeta({ ...SCREEN, x: 30 })
  expect(live().canvas?.frames[0]?.x).toBe(50)
  live().adoptActorFrames([{ ...SCREEN, html: '<p>New</p>', updatedAt: 2 }])
  expect(live().canvas?.frames[0]).toMatchObject({ x: 50, html: '<p>New</p>' })
  live().setCanvas(rejoinWithSections(initial))
  await settleSaves(editorSession())
  expect(pageSections(live())?.[0]?.x).toBe(10)
  expect(live().canvas?.frames[0]?.x).toBe(30)
})

it('unwinds a rejected drag and its dependent nudge without reverting a peer’s frame move', async () => {
  vi.spyOn(api, 'setSections').mockRejectedValue(new ApiError(409, 'conflict'))
  nudge()
  nudge()
  live().patchFrameLocal(SCREEN.id, { x: 70 })
  await settleSaves(editorSession())
  expect(editorSession().history.undo).toEqual([])
  expect(pageSections(live())).toEqual([SHOP])
  expect(live().canvas?.frames[0]?.x).toBe(70)
})

it('keeps a newer section broadcast when the page rename response arrives last', async () => {
  const renamed = { ...PAGE, name: 'Checkout' }
  vi.spyOn(api, 'setPages').mockResolvedValue([renamed])
  const saving = savePages(live().canvas!, [renamed])
  live().setPages([{ ...renamed, sections: [CART] }])
  await saving
  expect(pageSections(live())).toEqual([CART])
})

it('cancels a second drag when its starting position is rejected and restores the server version', async () => {
  const peer = { ...SHOP, name: 'Updated' }
  vi.spyOn(api, 'setSections').mockRejectedValue(new ApiError(409, JSON.stringify({ sections: [peer] })))
  nudge()
  const draft = beginSectionPreview('p', () => draft.clear())
  draft.move(translateSection(contentsOf(pageSections(live())![0]!), 20, 0))
  await settleSaves(editorSession())
  expect(pageSections(live())).toEqual([peer])
  expect(live().canvas?.frames[0]?.x).toBe(SCREEN.x)
})

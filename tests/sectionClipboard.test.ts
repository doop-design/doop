// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Frame } from '../shared/types'
import { api, ApiError } from '../src/lib/api'
import { settleSaves } from '../src/lib/editorMutation'
import { editorSession, openEditorSession } from '../src/lib/editorSession'
import { copyFrames } from '../src/lib/frameClipboard'
import { redo, undo } from '../src/lib/history'
import { copySections, duplicateSections, hasSectionClip, pasteSections } from '../src/lib/sectionClipboard'
import { pageSections } from '../src/lib/sectionEdits'
import { contentsOf } from '../src/lib/sections'
import { useStore } from '../src/lib/store'

vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))

const state = useStore.getState
const outer = { id: 'shop', name: 'Shop', x: 0, y: 0, width: 500, height: 400, color: '#fcba03', borderRadius: 22 }
const inner = { ...outer, id: 'cart', name: 'Cart', x: 25, y: 40, width: 200, height: 300, padding: 17 }
const screen: Frame = {
  id: 'one',
  name: 'First',
  canvasId: 'c',
  x: 60,
  y: 80,
  width: 120,
  height: 170,
  createdAt: 1,
  updatedAt: 1,
  updatedBy: 'Tester',
  html: '<button data-doop-on="click" data-doop-action="navigate:two">Next</button>',
}
const second = { ...screen, id: 'two', name: 'Second', x: 290, html: '', hidden: true, locked: true, rotation: 20 }
const other = { ...screen, id: 'other', x: 590, html: '' }

beforeEach(() => {
  openEditorSession('c')
  state().setCanvas({
    id: 'c',
    name: 'Shop',
    createdAt: 0,
    updatedAt: 0,
    pages: [
      { id: 'p', name: 'Home', sections: [outer, inner] },
      { id: 'q', name: 'Archive' },
    ],
    frames: [screen, second, other],
  })
  state().selectSections([outer.id, inner.id])
  let serial = 0
  vi.spyOn(api, 'createFrame').mockImplementation(async (canvasId, input) => ({
    ...screen,
    ...input,
    canvasId,
    id: 'new' + ++serial,
  }))
  vi.spyOn(api, 'updateFrame').mockImplementation(async (id, patch) => {
    const made = vi.mocked(api.createFrame).mock.calls[Number(id.slice(3)) - 1]![1]
    return { ...screen, ...made, ...patch, id, updatedAt: 2 }
  })
  vi.spyOn(api, 'deleteFrame').mockResolvedValue({ ok: true })
  vi.spyOn(api, 'setSections').mockResolvedValue([])
})
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  state().setCanvas(null)
})

it('duplicates an ancestor and selected child just once, skips occupied space and relinks on redo', async () => {
  duplicateSections()
  await settleSaves(editorSession())
  const sections = pageSections(state())!
  expect(sections).toHaveLength(4)
  const copy = sections[2]!
  expect(copy.id).not.toBe(outer.id)
  expect(copy).toMatchObject({ color: outer.color, borderRadius: 22, y: outer.y })
  expect(copy.x).toBeGreaterThan(other.x + other.width)
  expect(state().selectedSectionIds).toEqual([copy.id])
  const branch = contentsOf(copy)
  expect(branch.children).toMatchObject([{ x: copy.x + 25, y: 40, padding: 17 }])
  expect(branch.frames).toMatchObject([
    { x: copy.x + 60, y: 80, html: expect.stringContaining('navigate:new2') },
    { x: copy.x + 290, hidden: true, locked: true, rotation: 20 },
  ])
  await undo()
  expect(pageSections(state())).toEqual([outer, inner])
  expect(state().canvas?.frames).toEqual([screen, second, other])
  await redo()
  expect(state().selectedSectionIds).toEqual([copy.id])
  expect(contentsOf(copy).frames).toMatchObject([{ html: expect.stringContaining('navigate:new4') }, { id: 'new4' }])
})

it('keeps separate selected roots and their spacing through rapid repeated paste', async () => {
  const shelf = { ...inner, id: 'shelf', name: 'Shelf', x: 600 }
  state().setSectionsLocal('p', [outer, inner, shelf])
  state().selectSections([outer.id, shelf.id])
  copySections(new DataTransfer())
  state().setActivePage('q')
  pasteSections({ x: 10, y: 40 })
  pasteSections({ x: 10, y: 40 })
  await settleSaves(editorSession())
  const sections = pageSections(state())!
  expect(sections).toHaveLength(6)
  expect(sections[2]!.x - sections[0]!.x).toBe(600)
  expect(sections[3]!.x).toBeGreaterThan(sections[2]!.x + shelf.width)
  await undo()
  expect(pageSections(state())).toEqual(sections.slice(0, 3))
  await redo()
  expect(state().selectedSectionIds).toEqual([sections[3]!.id, sections[5]!.id])
})

it('leaves a peer’s renamed copy and its screens intact when undoing a stale step', async () => {
  duplicateSections()
  await settleSaves(editorSession())
  const edited = pageSections(state())!.map((section, i) => (i === 2 ? { ...section, name: 'Renamed' } : section))
  state().setSectionsLocal('p', edited)
  await undo()
  expect(api.deleteFrame).not.toHaveBeenCalled()
  expect(pageSections(state())).toEqual(edited)
  expect(editorSession().history.undo).toEqual([])
})

it('rolls back recreated screens if the section write fails on redo, then retries as one step', async () => {
  duplicateSections()
  await settleSaves(editorSession())
  await undo()
  vi.mocked(api.setSections).mockRejectedValueOnce(new Error('Offline'))
  await redo()
  expect(api.deleteFrame).toHaveBeenCalledWith('new3', 2)
  expect(api.deleteFrame).toHaveBeenCalledWith('new4', 1)
  expect(pageSections(state())).toEqual([outer, inner])
  await redo()
  const copy = pageSections(state())![2]!
  expect(state().selectedSectionIds).toEqual([copy.id])
  expect(contentsOf(copy).frames).toMatchObject([{ html: expect.stringContaining('navigate:new6') }, { id: 'new6' }])
})

it('pastes a snapshot on another page and lets an ordinary copy replace the section clipboard', async () => {
  state().patchFrameLocal(screen.id, {
    html:
      screen.html + '<a data-doop-action="section:p/cart">Cart</a><a data-doop-action="section:p/elsewhere">More</a>',
  })
  const data = new DataTransfer()
  expect(copySections(data)).toBe(true)
  state().patchFrameLocal(screen.id, { html: 'Changed since' })
  state().setActivePage('q')
  pasteSections({ x: 80, y: 100 })
  await settleSaves(editorSession())
  const sections = pageSections(state())!
  expect(sections).toMatchObject([
    { x: 80, y: 100 },
    { x: 105, y: 140 },
  ])
  expect(contentsOf(sections[0]!).frames).toMatchObject([
    { pageId: 'q', x: 140, html: expect.stringContaining('navigate:new2') },
    { pageId: 'q', x: 370 },
  ])
  const copied = () => contentsOf(sections[0]!).frames[0]!.html
  expect(copied()).toContain(`section:q/${sections[1]!.id}`)
  expect(copied()).toContain('section:p/elsewhere')
  await undo()
  await redo()
  expect(copied()).toContain(`section:q/${sections[1]!.id}`)
  copyFrames([screen])
  expect(hasSectionClip()).toBe(false)
})

it('removes successful copies when a sibling fails, leaving the source and history untouched', async () => {
  vi.mocked(api.createFrame).mockRejectedValueOnce(new Error('Offline'))
  duplicateSections({ x: 650, y: 90 })
  await settleSaves(editorSession())
  expect(api.deleteFrame).toHaveBeenCalledExactlyOnceWith('new1', 1)
  expect(api.setSections).not.toHaveBeenCalled()
  expect(editorSession().history.undo).toEqual([])
  expect(pageSections(state())).toEqual([outer, inner])
})

it('cleans up after a section conflict and leaves only the copies that could not be removed undoable', async () => {
  vi.mocked(api.setSections).mockRejectedValueOnce(new ApiError(409, 'conflict'))
  vi.mocked(api.deleteFrame).mockRejectedValueOnce(new Error('Offline'))
  duplicateSections()
  await settleSaves(editorSession())
  expect(pageSections(state())).toEqual([outer, inner])
  expect(api.deleteFrame).toHaveBeenCalledTimes(2)
  await undo()
  expect(api.deleteFrame).toHaveBeenLastCalledWith('new1')
  expect(editorSession().history.undo).toEqual([])
})

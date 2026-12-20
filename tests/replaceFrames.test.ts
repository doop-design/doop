// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Canvas, Frame } from '../shared/types'

vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))
vi.mock('../src/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/api')>()),
  api: { createFrame: vi.fn(), updateFrame: vi.fn(), deleteFrame: vi.fn(), getCanvas: vi.fn() },
}))
const { api } = await import('../src/lib/api')
const { useStore } = await import('../src/lib/store')
const { clearHistory, undo, redo, recordUpdate } = await import('../src/lib/history')
const { copyFrames, duplicateFrames, pasteFrameCentered, pasteFramesOver, replaceFramesWithClip } =
  await import('../src/lib/frameClipboard')

const frame = (id: string, x: number): Frame => ({
  id,
  canvasId: 'c',
  pageId: 'p',
  name: id,
  x,
  y: 0,
  width: 100,
  height: 100,
  html: `<p>${id}</p>`,
  createdAt: 0,
  updatedAt: 0,
  updatedBy: 'Me',
})
let db: Map<string, Frame>
let failCreates = 0

beforeEach(() => {
  vi.resetAllMocks()
  clearHistory()
  localStorage.clear()
  failCreates = 0
  db = new Map(['copied', 'a', 'b'].map((id, i) => [id, frame(id, i * 200)]))
  useStore
    .getState()
    .setCanvas({ id: 'c', name: 'T', frames: [...db.values()], pages: [{ id: 'p', name: 'P' }] } as Canvas)
  let n = 0
  vi.mocked(api.createFrame).mockImplementation(async (canvasId, input) => {
    if (failCreates > 0) {
      failCreates--
      throw new Error('create failed')
    }
    const made = { ...frame(`new-${++n}`, 0), ...input, canvasId } as Frame
    db.set(made.id, made)
    return made
  })
  vi.mocked(api.updateFrame).mockImplementation(async (id, patch, expected) => {
    const current = db.get(id)!
    if (expected !== undefined && expected !== current.updatedAt) throw new Error('version mismatch')
    const saved = { ...current, ...patch, updatedAt: current.updatedAt + 1 }
    db.set(id, saved)
    return saved
  })
  vi.mocked(api.deleteFrame).mockImplementation(async (id) => {
    db.delete(id)
  })
})

const { createDragCopies } = await import('../src/components/frame/frameDuplicate')
const { settleSaves } = await import('../src/lib/editorMutation')
const { editorSession } = await import('../src/lib/editorSession')

function flow() {
  return [
    { ...frame('start', 0), html: '<a data-doop-action="navigate:end"></a><i data-doop-action="overlay:outside"></i>' },
    { ...frame('end', 150), html: '<b data-doop-action="overlay:start"></b>' },
  ]
}

function expectFlow(start: string, end: string) {
  expect(db.get(start)?.html).toBe(
    `<a data-doop-action="navigate:${end}"></a><i data-doop-action="overlay:outside"></i>`,
  )
  expect(db.get(end)?.html).toBe(`<b data-doop-action="overlay:${start}"></b>`)
}

describe('prototype links between frame copies', () => {
  it.each(['paste', 'paste over', 'duplicate', 'drag'])(
    'keeps the links within the group on %s and redo',
    async (action) => {
      const frames = flow()
      if (action === 'drag') {
        const group = frames.map(({ id, x, y, width, height }) => ({ id, orig: { x, y, width, height } }))
        createDragCopies(frames, group, vi.fn()).commit(frames)
      } else if (action === 'duplicate') duplicateFrames(frames)
      else {
        copyFrames(frames)
        if (action === 'paste') pasteFrameCentered('c')
        else pasteFramesOver('c', [db.get('a')!])
      }
      await settleSaves(editorSession())
      expectFlow('new-1', 'new-2')
      await undo()
      expect(db.has('new-1')).toBe(false)
      await redo()
      expect(vi.mocked(api.createFrame).mock.calls[2]?.[1].html).toContain('navigate:new-2')
      expectFlow('new-3', 'new-4')
      await undo()
      await redo()
      expectFlow('new-5', 'new-6')
    },
  )

  it('keeps a later HTML edit linked to the recreated copies when both steps are replayed', async () => {
    duplicateFrames(flow())
    await settleSaves(editorSession())
    const first = db.get('new-1')!
    const next = { html: first.html + '<p>Revised</p>' }
    const edited = await api.updateFrame(first.id, next)
    useStore.getState().upsertFrame(edited)
    recordUpdate(first.id, { html: first.html }, next)
    await undo()
    await undo()
    await redo()
    expectFlow('new-3', 'new-4')
    await redo()
    expect(db.get('new-3')?.html).toContain('Revised')
    expect(db.get('new-3')?.html).toContain('navigate:new-4')
    await undo()
    expectFlow('new-3', 'new-4')
  })

  it('saves a self-link before an immediate undo and relinks it on redo', async () => {
    duplicateFrames([{ ...frame('self', 0), html: '<a data-doop-action="swap-overlay:self"></a>' }])
    await undo()
    expect(db.has('new-1')).toBe(false)
    await redo()
    expect(db.get('new-2')?.html).toContain('swap-overlay:new-2')
  })

  it('gives each replaced target an independent copy of the flow', async () => {
    copyFrames(flow())
    replaceFramesWithClip('c', [db.get('a')!, db.get('b')!])
    await vi.waitFor(() => expect(db.has('a') || db.has('b')).toBe(false))
    expectFlow('new-1', 'new-2')
    expectFlow('new-3', 'new-4')
    await undo()
    await redo()
    expectFlow('new-7', 'new-8')
    expectFlow('new-9', 'new-10')
  })

  it('keeps the target if saving a replacement link fails', async () => {
    vi.mocked(api.updateFrame).mockRejectedValueOnce(new Error('save failed'))
    copyFrames(flow())
    replaceFramesWithClip('c', [db.get('a')!])
    await settleSaves(editorSession())
    expect([...db.keys()]).toEqual(['copied', 'a', 'b'])
  })

  it('remaps surviving targets by source ID when a create fails', async () => {
    failCreates = 1
    duplicateFrames([frame('outside', 0), ...flow()])
    await settleSaves(editorSession())
    expectFlow('new-1', 'new-2')
  })
})

describe('paste to replace', () => {
  it('replaces each frame and undoes as one step', async () => {
    copyFrames([db.get('copied')!])
    replaceFramesWithClip('c', [db.get('a')!, db.get('b')!])
    await vi.waitFor(() => expect(db.has('a') || db.has('b')).toBe(false))
    expect([...db.keys()].sort()).toEqual(['copied', 'new-1', 'new-2'])
    await undo()
    expect(db.has('new-1') || db.has('new-2')).toBe(false)
    expect([...db.values()].map((f) => f.name).sort()).toEqual(['a', 'b', 'copied'])
  })

  it('keeps a frame whose replacement failed', async () => {
    copyFrames([db.get('copied')!])
    failCreates = 1
    replaceFramesWithClip('c', [db.get('a')!])
    await new Promise((r) => setTimeout(r, 10))
    expect(db.has('a')).toBe(true)
    expect([...db.keys()].filter((id) => id.startsWith('new'))).toEqual([])
  })

  it('never removes the replacement when the original cannot come back', async () => {
    copyFrames([db.get('copied')!])
    replaceFramesWithClip('c', [db.get('a')!])
    await vi.waitFor(() => expect(db.has('a')).toBe(false))
    failCreates = 1
    await undo()
    expect(db.has('new-1')).toBe(true)
  })

  it('keeps every replacement, retryable, when one of several originals cannot come back', async () => {
    copyFrames([db.get('copied')!])
    replaceFramesWithClip('c', [db.get('a')!, db.get('b')!])
    await vi.waitFor(() => expect(db.has('a') || db.has('b')).toBe(false))
    failCreates = 1
    await undo()
    expect(db.has('new-1') && db.has('new-2')).toBe(true)
    await undo()
    expect([...db.values()].map((f) => f.name).sort()).toEqual(['a', 'b', 'copied'])
  })

  it('keeps a frame a teammate edited while its replacements were made', async () => {
    copyFrames([db.get('copied')!])
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const create = vi.mocked(api.createFrame).getMockImplementation()!
    vi.mocked(api.createFrame).mockImplementation(async (...args) => {
      await gate
      return create(...args)
    })
    replaceFramesWithClip('c', [db.get('a')!])
    useStore.getState().upsertFrame({ ...db.get('a')!, html: '<p>edited</p>', updatedAt: 5 })
    release()
    await vi.waitFor(() => expect(api.deleteFrame).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    /* the replacement went; the edited original was never touched */
    expect(vi.mocked(api.deleteFrame).mock.calls.map(([id]) => id)).toEqual(['new-1'])
    expect(db.has('a')).toBe(true)
  })

  it("keeps a copy it could not clean up after a teammate's edit in the undo step", async () => {
    copyFrames([db.get('copied')!])
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const create = vi.mocked(api.createFrame).getMockImplementation()!
    vi.mocked(api.createFrame).mockImplementation(async (...args) => {
      await gate
      return create(...args)
    })
    let refuse = true
    vi.mocked(api.deleteFrame).mockImplementation(async (id) => {
      if (refuse) throw new Error('offline')
      db.delete(id)
    })
    replaceFramesWithClip('c', [db.get('a')!])
    useStore.getState().upsertFrame({ ...db.get('a')!, html: '<p>edited</p>', updatedAt: 5 })
    release()
    await vi.waitFor(() => expect(useStore.getState().selectedIds).toEqual(['new-1']))
    expect(db.has('new-1') && db.has('a')).toBe(true)
    refuse = false
    await undo()
    expect(db.has('new-1')).toBe(false)
    expect(db.has('a')).toBe(true)
  })

  it('deletes each target only as it was checked, and undoes nothing the server refused', async () => {
    copyFrames([db.get('copied')!])
    vi.mocked(api.deleteFrame).mockImplementation(async (id) => {
      if (id === 'a') throw new Error('frame changed')
      db.delete(id)
    })
    replaceFramesWithClip('c', [db.get('a')!])
    await vi.waitFor(() => expect(api.deleteFrame).toHaveBeenCalledWith('a', 0))
    await new Promise((r) => setTimeout(r, 0))
    await undo()
    /* the refused original stayed, so undo brings no second copy of it */
    expect(api.createFrame).toHaveBeenCalledTimes(1)
    expect(db.has('new-1')).toBe(false)
    expect(db.has('a')).toBe(true)
  })

  it('takes the replacements back when the canvas changed before they landed', async () => {
    copyFrames([db.get('copied')!])
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const create = vi.mocked(api.createFrame).getMockImplementation()!
    vi.mocked(api.createFrame).mockImplementation(async (...args) => {
      await gate
      return create(...args)
    })
    replaceFramesWithClip('c', [db.get('a')!])
    clearHistory()
    release()
    await new Promise((r) => setTimeout(r, 10))
    expect(db.has('a')).toBe(true)
    expect([...db.keys()].filter((id) => id.startsWith('new'))).toEqual([])
    await undo()
    expect(db.has('a')).toBe(true)
  })
})

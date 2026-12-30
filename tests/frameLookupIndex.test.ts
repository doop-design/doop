import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../server/db/persist.ts', async () => (await import('./support/persistStandIn.ts')).persistStandIn())

const { store } = await import('../server/canvas/store.ts')
const { transaction } = await import('../server/db/writes/journal.ts')
const { canvasPages } = await import('../shared/pages.ts')

let canvasId: string

beforeEach(() => {
  canvasId = store.createCanvas('lookup', 'owner').id
})

const refuse = (work: () => void) =>
  expect(() =>
    transaction(() => {
      work()
      throw new Error('refused')
    }),
  ).toThrow('refused')

describe('frame lookup by id', () => {
  it('returns the same frame object after creates, copies and page copies', async () => {
    const frames = Array.from({ length: 50 }, (_, i) => store.createFrame(canvasId, { name: `f${i}` }, 'Ada')!)
    for (const frame of frames) expect(store.getFrame(frame.id)).toBe(frame)

    const copy = await store.duplicateCanvas(canvasId, 'Ada', 'Ada')
    expect(copy).toBeDefined()
    for (const frame of copy!.frames) expect(store.getFrame(frame.id)).toBe(frame)
    expect(store.getFrame(frames[0]!.id)).toBe(frames[0])

    const page = canvasPages(store.getCanvas(canvasId)!)[0]!
    const pageCopy = await store.duplicatePage(canvasId, page.id, 'Ada')
    expect(pageCopy).toBeDefined()
    expect(pageCopy!.frames.length).toBe(frames.length)
    for (const frame of pageCopy!.frames) expect(store.getFrame(frame.id)).toBe(frame)
  })

  it('forgets a deleted frame and brings it back with the same identity on rollback', () => {
    const kept = store.createFrame(canvasId, { name: 'kept' }, 'Ada')!
    const gone = store.createFrame(canvasId, { name: 'gone' }, 'Ada')!
    store.deleteFrame(gone.id)
    expect(store.getFrame(gone.id)).toBeUndefined()
    expect(store.getFrame(kept.id)).toBe(kept)

    refuse(() => {
      store.deleteFrame(kept.id)
      expect(store.getFrame(kept.id)).toBeUndefined()
    })
    expect(store.getFrame(kept.id)).toBe(kept)
  })

  it('forgets every frame of a deleted canvas and restores them on rollback', () => {
    const frame = store.createFrame(canvasId, { name: 'held' }, 'Ada')!
    refuse(() => {
      store.deleteCanvas(canvasId)
      expect(store.getFrame(frame.id)).toBeUndefined()
    })
    expect(store.getFrame(frame.id)).toBe(frame)
  })
})

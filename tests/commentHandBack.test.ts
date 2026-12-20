import { beforeAll, expect, it, vi } from 'vitest'
import type { ElementComment } from '../shared/types.ts'

/* A request handed back to the person must stay handed back across a
   restart: the database row, not just memory, drops the agent flag. */
vi.mock('../server/db/index.ts', async () => {
  const { migratedPglite } = await import('./support/pgliteSnapshot.ts')
  const { drizzle } = await import('drizzle-orm/pglite')
  const schema = await import('../server/db/schema.ts')
  return { db: drizzle(await migratedPglite(), { schema }) }
})

const persist = await import('../server/db/persist.ts')
const actions = await import('../server/actions.ts')
const { store } = await import('../server/store.ts')
const { DEFAULT_ROLE_ID, roleName } = await import('../shared/agents.ts')

const AGENT = roleName(DEFAULT_ROLE_ID)
const CANVAS = 'canvas-1'

beforeAll(async () => {
  actions.wire(
    () => {},
    () => {},
  )
})

it('keeps a handed-back request out of the agent queue after a reload', async () => {
  const request: ElementComment = {
    id: 'q1',
    canvasId: CANVAS,
    pageId: 'p1',
    x: 10,
    y: 10,
    snippet: '',
    from: 'alice',
    fromUserId: 'alice',
    text: `@${DEFAULT_ROLE_ID} make it pop`,
    at: 1,
    forAgent: true,
    targetAgent: AGENT,
    claimedBy: AGENT,
    claimedAt: 2,
  }
  await persist.saveCommentNow(request)
  actions.hydrateLogs({
    tasks: new Map(),
    feedback: new Map(),
    decisions: new Map(),
    proposals: new Map(),
  })
  /* opened first, as its entry point would: it has no row, so it is no canvas */
  await store.open(CANVAS)
  actions.setComments(CANVAS, [request])
  expect(actions.handBackComment('q1', AGENT)?.forAgent).toBeUndefined()
  await persist.saveCommentNow((await actions.comment('q1'))!)

  const comments = await persist.readComments(CANVAS)
  const reloaded = comments.find((c) => c.id === 'q1')
  expect(reloaded?.forAgent).toBeUndefined()
  expect(reloaded?.claimedBy).toBeUndefined()
  actions.setComments(CANVAS, comments)
  expect(actions.takeAgentCommentsFor(CANVAS, AGENT, 'alice')).toEqual([])
})

it('reads a canvas’s comments for a caller that never loaded them', async () => {
  vi.spyOn(store, 'getCanvas').mockReturnValue({ id: 'canvas-2', name: 'Cold', createdAt: 0, updatedAt: 0, frames: [] })
  const note: ElementComment = {
    id: 'n1',
    canvasId: 'canvas-2',
    pageId: 'p1',
    x: 1,
    y: 1,
    snippet: '',
    from: 'bo',
    text: 'Hi',
    at: 1,
  }
  await persist.saveCommentNow(note)
  expect((await actions.comments('canvas-2')).map((c) => c.id)).toEqual(['n1'])
  expect((await actions.comment('n1'))?.text).toBe('Hi')
})

it('loads full open threads alongside recent resolved ones and pages older threads without splitting replies', async () => {
  const canvasId = 'reviews'
  const note = { canvasId, from: 'Ada', snippet: '', text: 'Review', frameId: 'hero' }
  await persist.saveCommentNow({ ...note, id: 'first', at: 1 })
  await persist.saveCommentNow({ ...note, id: 'answered', at: 2, parentId: 'first', resolvedAt: 5 })
  for (let at = 3; at <= 104; at++) {
    await persist.saveCommentNow({ ...note, id: 'r' + at, at, resolvedAt: 200 })
  }
  await persist.saveCommentNow({ ...note, id: 'late', parentId: 'r3', at: 110, resolvedAt: 200 })
  const loaded = await persist.readComments(canvasId)
  const first = actions.liveCommentPage(loaded)
  expect(first.comments.map((c) => c.id)).toEqual(expect.arrayContaining(['first', 'answered']))
  expect(first.nextCursor).toBe('r5')
  expect(first.comments).toHaveLength(102)
  const rest = await actions.readCommentPage(canvasId, { cursor: first.nextCursor, resolved: true })
  expect(rest.comments.map((c) => c.id)).toEqual(['late', 'r4', 'r3'])
  expect(rest.nextCursor).toBeUndefined()
  await persist.saveCommentNow({ ...note, canvasId: 'another', id: 'other-canvas', at: 107 })
  const open = await actions.readCommentPage(canvasId, { resolved: false, limit: 1 })
  expect(open.comments.map((c) => c.id)).toEqual(['first'])
  expect((await actions.readCommentPage(canvasId, { frameId: 'other' })).comments).toEqual([])
  expect((await actions.readCommentPage(canvasId, { cursor: 'other-canvas' })).comments).toEqual([])
})

it('looks up a paged reply and treats the archived root as already resolved', async () => {
  const canvasId = 'archive'
  const canvas = { id: canvasId, name: 'Archive', createdAt: 0, updatedAt: 0, frames: [] }
  const open = vi.spyOn(store, 'open').mockResolvedValue(canvas)
  const note = { canvasId, from: 'Ada', snippet: '', text: 'Review', frameId: 'hero', resolvedAt: 8 }
  const archived = { ...note, id: 'archived', at: 1 }
  const reply = { ...note, id: 'archived-reply', at: 3, parentId: archived.id }
  await persist.saveCommentNow(archived)
  await persist.saveCommentNow(reply)
  actions.setComments(canvasId, [{ ...note, id: 'recent', at: 2 }])
  const found = await actions.comment(reply.id)
  open.mockRestore()
  expect(found).toMatchObject(reply)
  expect(await actions.openThread(reply.id)).toBeUndefined()
  expect(await actions.resolveComment(archived.id, 'Other')).toMatchObject(archived)
  expect(actions.commentThread(archived).map((c) => c.id)).toEqual([archived.id, reply.id])
})

it('reads the current resolution after a background comment write exhausted its retries', async () => {
  const queue = await import('../server/db/writes/rowQueue.ts')
  const lifecycle = await import('../server/db/writes/lifecycle.ts')
  const schema = await import('../server/db/schema.ts')
  const canvasId = 'lost-review'
  const note = { id: 'lost', canvasId, from: 'Ada', text: 'Latest', snippet: '', at: 1 }
  await persist.saveCommentNow(note)
  actions.setComments(canvasId, [{ ...note, resolvedAt: 2 }])
  const delay = vi.spyOn(lifecycle, 'pause').mockResolvedValue(undefined)
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    queue.queueRowWrite(schema.comments, note.id, canvasId, async () => {
      throw new Error('outage')
    })
    expect((await actions.readCommentPage(canvasId, { resolved: false })).comments).toEqual([])
    expect((await actions.readCommentPage(canvasId, { resolved: true })).comments).toMatchObject([
      { id: 'lost', resolvedAt: 2 },
    ])
  } finally {
    delay.mockRestore()
    errors.mockRestore()
  }
})

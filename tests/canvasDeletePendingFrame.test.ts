import { beforeAll, expect, it, vi } from 'vitest'
import type { drizzle as pgliteDrizzle } from 'drizzle-orm/pglite'
import { eq } from 'drizzle-orm'
import type { Frame } from '../shared/types.ts'
import { db } from '../server/db/index.ts'
import * as t from '../server/db/schema.ts'

/* A frame saved moments before its canvas is deleted is waiting on its debounce. Deleting the
   canvas must drop that write as deleting the frame does: the timer holds the frame itself, not
   the store's copy, so it would otherwise insert the row of a canvas that is gone (frames have
   no foreign key to their canvas), keeping the deleted canvas's HTML in the database for good. */
vi.mock('../server/db/index.ts', async () => {
  const { PGlite } = await import('@electric-sql/pglite')
  const { drizzle } = await import('drizzle-orm/pglite')
  const schema = await import('../server/db/schema.ts')
  return { db: drizzle(new PGlite(), { schema }) }
})

const persist = await import('../server/db/persist.ts')

beforeAll(async () => {
  const { migrate } = await import('drizzle-orm/pglite/migrator')
  await migrate(db as unknown as ReturnType<typeof pgliteDrizzle>, { migrationsFolder: 'server/db/migrations' })
})

const frame: Frame = {
  id: 'frame-of-deleted',
  canvasId: 'canvas-deleted',
  name: 'Hero',
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  html: '<p>private</p>',
  createdAt: 1,
  updatedAt: 1,
  updatedBy: 'Ana',
}

it('drops the debounced write of a frame whose canvas is deleted', async () => {
  persist.saveFrame(frame)
  expect(persist.frameWritePending(frame.id)).toBe(true)
  persist.deleteCanvas(frame.canvasId, [frame.id])
  expect(persist.frameWritePending(frame.id)).toBe(false)
  expect(persist.pendingWrites().frames).toBe(0)
  /* past the debounce, when the write would have run */
  await new Promise((resolve) => setTimeout(resolve, 600))
  await persist.settleWrites(() => undefined)
  expect(await db.select().from(t.frames).where(eq(t.frames.canvasId, frame.canvasId))).toEqual([])
})

it('uses monotonic generations so a stale in-flight write cannot clear a newer dirty save', async () => {
  const f: Frame = { ...frame, id: 'monotonic-frame', canvasId: 'monotonic-canvas', html: '<p>v1</p>' }
  let releaseFirst!: () => void
  const origInsert = db.insert.bind(db)
  let calls = 0
  const insertSpy = vi.spyOn(db, 'insert').mockImplementation(((table: unknown) => {
    const query = origInsert(table as never)
    if (table !== t.frames) return query
    calls++
    if (calls !== 1) return query
    const origValues = query.values.bind(query)
    return {
      values: (...args: unknown[]) => {
        const builder = origValues(...(args as Parameters<typeof origValues>))
        const origConflict = builder.onConflictDoUpdate.bind(builder)
        return {
          onConflictDoUpdate: (...cArgs: unknown[]) => {
            const p = origConflict(...(cArgs as Parameters<typeof origConflict>))
            return new Promise((resolve, reject) => {
              releaseFirst = () => void p.then(resolve, reject)
            })
          },
        }
      },
    }
  }) as unknown as typeof db.insert)
  try {
    /* Write 1 starts and blocks in flight */
    persist.saveFrame(f, true)
    await vi.waitFor(() => expect(calls).toBe(1))
    /* Write 2 runs immediately and finishes, clearing dirtyFrames */
    f.html = '<p>v2</p>'
    await persist.saveFrameNow(f)
    expect(persist.frameWritePending(f.id)).toBe(false)
    /* Save 3 marks the frame dirty again on a debounce timer */
    f.html = '<p>v3</p>'
    persist.saveFrame(f)
    let resolved = false
    const waiting = persist.frameStored(f.id).then(() => {
      resolved = true
    })
    /* Stale Write 1 now finishes: its old generation must NOT clear Save 3 or resolve frameStored */
    releaseFirst()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(persist.frameWritePending(f.id)).toBe(true)
    expect(resolved).toBe(false)
    /* Flushing Save 3 resolves frameStored */
    await persist.settleWrites((id) => (id === f.id ? f : undefined))
    await waiting
    expect(resolved).toBe(true)
    expect(persist.frameWritePending(f.id)).toBe(false)
  } finally {
    insertSpy.mockRestore()
  }
})

it('retries a failed background frame write with backoff so frameStored resolves once the DB recovers', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const f: Frame = { ...frame, id: 'retry-frame', canvasId: 'retry-canvas', html: '<p>retry</p>' }
  const origInsert = db.insert.bind(db)
  let failOnce = true
  const insertSpy = vi.spyOn(db, 'insert').mockImplementation(((table: unknown) => {
    if (table === t.frames && failOnce) {
      failOnce = false
      throw new Error('transient db outage')
    }
    return origInsert(table as never)
  }) as unknown as typeof db.insert)
  try {
    persist.saveFrame(f, true)
    const stored = persist.frameStored(f.id)
    /* still dirty right after the transient failure, with a retry timer scheduled */
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(persist.frameWritePending(f.id)).toBe(true)
    /* the 1s backoff timer retries automatically even without retryFrameWrite / eviction */
    await stored
    expect(persist.frameWritePending(f.id)).toBe(false)
    const rows = await db.select().from(t.frames).where(eq(t.frames.id, f.id))
    expect(rows[0]?.html).toBe('<p>retry</p>')
  } finally {
    insertSpy.mockRestore()
    vi.restoreAllMocks()
  }
})

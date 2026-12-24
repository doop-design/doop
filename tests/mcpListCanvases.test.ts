import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it, vi } from 'vitest'
import * as persist from '../server/db/persist.ts'
import { transaction } from '../server/journal.ts'
import { buildMcpServer } from '../server/mcp.ts'
import { store } from '../server/store.ts'

vi.mock('../server/db/index.ts', async () => {
  const { migratedPglite } = await import('./support/pgliteSnapshot.ts')
  const { drizzle } = await import('drizzle-orm/pglite')
  const schema = await import('../server/db/schema.ts')
  return { db: drizzle(await migratedPglite(), { schema }) }
})

it.each([
  { owner: 'keep', evict: false, clear: false, expected: [1, 1] },
  { owner: 'evict', evict: true, clear: false, expected: [1, 1] },
  { owner: 'clear', evict: false, clear: true, expected: [1, 0] },
  { owner: 'both', evict: true, clear: true, expected: [1, 0] },
])('list_canvases counts guides across a cold read ($owner)', async ({ owner, evict, clear, expected }) => {
  const { warm, cold, empty } = transaction(() => {
    const warm = store.createCanvas('Warm', owner).id
    const cold = store.createCanvas('Cold', owner).id
    const empty = store.createCanvas('Empty', owner).id
    for (const id of [warm, cold]) store.setGuideline(id, 'brand', 'Round corners', owner)
    return { warm, cold, empty }
  })
  await persist.settleWrites((id) => store.getFrame(id))
  const dropIdle = () => store.evictIdle(1_000, Date.now() + 2_000)
  dropIdle()
  await store.open(warm)

  const server = buildMcpServer('Owner', owner)
  const client = new Client({ name: 'list-test', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  await client.connect(a)

  /* Change what is in memory after the query has read the rows but before the list gets its answer. */
  const read = persist.guidelineCounts
  const batch = vi.spyOn(persist, 'guidelineCounts').mockImplementationOnce(async (ids) => {
    const counts = await read(ids)
    expect(counts.get(cold)).toBe(1)
    if (evict) dropIdle()
    if (clear) {
      const result = await client.callTool({
        name: 'set_guidelines',
        arguments: { canvas_id: cold, name: 'brand', markdown: '', agent_name: 'Tester' },
      })
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy()
    }
    return counts
  })
  try {
    const result = await client.callTool({ name: 'list_canvases', arguments: {} })
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy()
    expect(batch.mock.calls.map(([ids]) => [...ids].sort())).toEqual([[cold, empty].sort()])
    expect(!!store.canvasIfLoaded(warm)).toBe(!evict)
    expect(!!store.canvasIfLoaded(cold)).toBe(clear)
    expect(store.canvasIfLoaded(empty)).toBeUndefined()

    await persist.settleWrites((id) => store.getFrame(id))
    const stored = await Promise.all([warm, cold].map((id) => persist.readCanvas(id)))
    expect(stored.map((canvas) => canvas?.guidelines?.length ?? 0)).toEqual(expected)
    const [first] = result.content as { text: string }[]
    const rows = JSON.parse(first!.text) as { id: string; guidelinesCount: number }[]
    expect([warm, cold].map((id) => rows.find((row) => row.id === id)?.guidelinesCount)).toEqual(expected)
    expect(rows.find((row) => row.id === empty)?.guidelinesCount).toBe(0)
  } finally {
    batch.mockRestore()
    await client.close()
    await server.close()
  }
})

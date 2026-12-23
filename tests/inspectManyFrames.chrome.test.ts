import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as actions from '../server/actions.ts'
import { buildMcpServer } from '../server/mcp.ts'
import { MAX_INSPECTED_FRAMES } from '../server/renderLimits.ts'
import { findBrowserPath } from '../server/screenshot.ts'
import { store } from '../server/store.ts'

/* access reads from the server's memory: there is no database here */
vi.mock('../server/accessReads.ts', () => import('./memoryAccess.ts'))
vi.mock('../server/db/persist.ts', () => ({
  /* a canvas or a frame that is not in memory has no row either */
  readCanvas: async () => undefined,
  frameCanvasId: async () => undefined,
  readTasks: async () => ({ tasks: [], feedback: [] }),
  saveCanvas: () => {},
  refreshAssetRefs: () => {},
  saveFrame: () => {},
  saveFrameNow: async () => {},
  saveActivity: () => {},
  saveFrameVersion: () => {},
  saveComponent: () => {},
}))

/** inspect_frame over many frames (a list, a page, a canvas) and its `problems_only` answer, as MCP agents call it. */

const page = (body: string) => `<!doctype html><html><body style="margin:0;font:16px sans-serif">${body}</body></html>`
const CLEAN = page('<p class="line" style="margin:0">One clean line</p>')
const FAULTY = page(
  '<p class="wide" style="position:absolute;left:300px;top:10px;width:200px;margin:0">Runs off the side</p>',
)

const owner = actions.resolveActor({ name: 'Owner', kind: 'user' })
const client = new Client({ name: 'inspect-many-test', version: '1.0.0' })

type Answer = { isError?: boolean; content: { text: string }[] }

const inspect = async (args: Record<string, unknown>) =>
  (await client.callTool({ name: 'inspect_frame', arguments: args })) as Answer
const report = async (args: Record<string, unknown>) => {
  const answer = await inspect(args)
  expect(answer.isError).toBeFalsy()
  return JSON.parse(answer.content[0]!.text) as Record<string, unknown>
}
const refusal = async (args: Record<string, unknown>) => {
  const answer = await inspect(args)
  expect(answer.isError).toBe(true)
  return answer.content[0]!.text
}

function canvasOf(name: string, frames: Array<{ name: string; html: string; pageId?: string }>, pages: string[] = []) {
  const canvas = store.createCanvas(name, 'owner')
  const added = pages.map((pageName) => actions.createCanvasPage(canvas.id, pageName, owner)!.page.id)
  const made = frames.map(({ pageId, ...frame }) =>
    actions.createFrame(
      canvas.id,
      { ...frame, width: 400, height: 300, ...(pageId ? { pageId: added[Number(pageId)] } : {}) },
      owner,
    )!,
  )
  return { canvas, pages: added, frames: made }
}

describe.skipIf(!findBrowserPath())('inspect_frame over many frames', () => {
  let shop: ReturnType<typeof canvasOf>

  beforeAll(async () => {
    shop = canvasOf(
      'Shop',
      [
        { name: 'Home', html: CLEAN },
        { name: 'Cart', html: FAULTY },
        { name: 'Pay', html: CLEAN, pageId: '0' },
        { name: 'Done', html: FAULTY, pageId: '0' },
      ],
      ['Checkout'],
    )
    const [a, b] = InMemoryTransport.createLinkedPair()
    await buildMcpServer('Owner', 'owner').connect(b)
    await client.connect(a)
  })

  afterAll(() => client.close())

  it('answers only the listed frames that have problems, with totals', async () => {
    const [home, cart, pay] = shop.frames
    const result = await report({ frame_ids: [home!.id, cart!.id, pay!.id, 'no-such-frame'] })
    expect(result).toEqual({
      inspected: 3,
      withProblems: 1,
      problemCount: 1,
      frames: [
        {
          id: cart!.id,
          name: 'Cart',
          pageId: cart!.pageId,
          problemCount: 1,
          problems: [expect.objectContaining({ type: 'off-frame', text: 'Runs off the side' })],
        },
      ],
      missing: ['no-such-frame'],
    })
  }, 60_000)

  it('deduplicates frame IDs and reports inaccessible frames like missing IDs', async () => {
    const other = store.createCanvas('Private', 'another-owner')
    other.linkAccess = 'none'
    const hidden = actions.createFrame(other.id, { name: 'Hidden', width: 400, height: 300, html: FAULTY }, owner)!
    const home = shop.frames[0]!.id
    expect(await report({ frame_ids: [hidden.id, home, home] })).toEqual({
      inspected: 1,
      withProblems: 0,
      problemCount: 0,
      frames: [],
      missing: [hidden.id],
    })
    expect(await refusal({ canvas_id: other.id })).toContain('no canvas with id')
  }, 60_000)

  it('announces feedback once per editable canvas even when the first frame is view-only', async () => {
    const shared = store.createCanvas('Shared', 'another-owner')
    shared.linkAccess = 'view'
    const sample = actions.createFrame(shared.id, { name: 'Sample', width: 400, height: 300, html: CLEAN }, owner)!
    const other = canvasOf('Other', [{ name: 'Start', html: CLEAN }])
    const requests = [shared.id, shop.canvas.id, other.canvas.id].map((canvasId) => ({
      id: `request-${canvasId}`,
      taskId: 'task',
      canvasId,
      agentName: 'Claude',
      from: 'Owner',
      text: 'Change the headline',
      at: 1,
    }))
    actions.hydrateLogs({ feedback: new Map(requests.map((item) => [item.canvasId, [item]])) })

    const answer = await inspect({
      frame_ids: [sample.id, shop.frames[0]!.id, other.frames[0]!.id, shop.frames[2]!.id],
      agent_name: 'Claude',
    })
    expect(answer.isError).toBeFalsy()
    expect(JSON.parse(answer.content[0]!.text)).toMatchObject({ inspected: 4 })
    expect(answer.content.slice(1).map((block) => block.text)).toEqual([
      expect.stringContaining(`Canvas ${shop.canvas.id} — HUMAN FEEDBACK`),
      expect.stringContaining(`Canvas ${other.canvas.id} — HUMAN FEEDBACK`),
    ])
    for (const request of requests) expect(request).not.toHaveProperty('deliveredAt')
  }, 60_000)

  it('checks a whole canvas, or one page of it', async () => {
    const [, cart, , done] = shop.frames
    const whole = await report({ canvas_id: shop.canvas.id })
    expect(whole).toMatchObject({ inspected: 4, withProblems: 2, problemCount: 2, total: 4 })
    expect((whole.frames as { id: string }[]).map((frame) => frame.id)).toEqual([cart!.id, done!.id])
    expect(whole).not.toHaveProperty('next_after')

    const scope = { canvas_id: shop.canvas.id, page_id: shop.pages[0] }
    const checkout = await report(scope)
    expect(checkout).toMatchObject({ inspected: 2, withProblems: 1, total: 2 })
    expect(checkout.frames).toEqual([expect.objectContaining({ id: done!.id, pageId: shop.pages[0] })])
    expect(await refusal({ ...scope, after: cart!.id })).toContain('start again without after')
    expect(await report({ ...scope, after: done!.id })).toEqual({
      inspected: 0,
      withProblems: 0,
      problemCount: 0,
      frames: [],
      total: 2,
    })
  }, 60_000)

  it('renders a capped number of frames a call, and goes on from where it stopped', async () => {
    const big = canvasOf(
      'Big',
      Array.from({ length: MAX_INSPECTED_FRAMES + 2 }, (_, i) => ({
        name: `Screen ${i + 1}`,
        html: i === MAX_INSPECTED_FRAMES ? FAULTY : CLEAN,
      })),
    )
    const first = await report({ canvas_id: big.canvas.id })
    expect(first).toEqual({
      inspected: MAX_INSPECTED_FRAMES,
      withProblems: 0,
      problemCount: 0,
      frames: [],
      total: MAX_INSPECTED_FRAMES + 2,
      remaining: 2,
      next_after: big.frames[MAX_INSPECTED_FRAMES - 1]!.id,
    })
    const rest = await report({ canvas_id: big.canvas.id, after: first.next_after })
    expect(rest).toMatchObject({ inspected: 2, withProblems: 1, total: MAX_INSPECTED_FRAMES + 2 })
    expect(rest.frames).toEqual([expect.objectContaining({ name: `Screen ${MAX_INSPECTED_FRAMES + 1}` })])
    expect(rest).not.toHaveProperty('next_after')
  }, 120_000)

  it('says in its parameters how many frames a call renders', async () => {
    const { tools } = await client.listTools()
    const schema = tools.find((tool) => tool.name === 'inspect_frame')!.inputSchema as {
      required?: string[]
      properties: Record<string, { description?: string; maxItems?: number }>
    }
    expect(MAX_INSPECTED_FRAMES).toBe(20)
    expect(schema.properties.frame_ids).toMatchObject({
      maxItems: 20,
      description: expect.stringContaining('at most 20'),
    })
    expect(schema.properties.canvas_id!.description).toContain('20 frames a call')
    expect(schema.required ?? []).toEqual([])
  })

  it('leaves the design summary and the outline out of one frame’s answer when asked', async () => {
    const [, cart] = shop.frames
    const short = await report({ frame_id: cart!.id, problems_only: true })
    expect(Object.keys(short).sort()).toEqual(
      ['document', 'problems', 'problemCount', ...Object.keys(actions.frameStatusView(cart!))].sort(),
    )
    expect(short).toMatchObject({ problemCount: 1, problems: [{ type: 'off-frame' }] })

    const asked = await report({ frame_id: cart!.id, problems_only: true, selectors: ['.wide', '.none'] })
    expect(asked).not.toHaveProperty('design')
    expect(asked).toMatchObject({
      elements: [{ matched: '.wide', text: 'Runs off the side' }],
      unmatched: [{ selector: '.none', reason: 'no visible match' }],
    })

    const full = await report({ frame_id: cart!.id })
    expect(full).toMatchObject({ design: expect.any(Object), elements: expect.any(Array), problemCount: 1 })
    expect(short.problems).toEqual(full.problems)
    const batch = await report({ frame_ids: [cart!.id, cart!.id] })
    expect(batch).toMatchObject({ inspected: 1, frames: [{ id: cart!.id, problems: full.problems }] })
  }, 60_000)

  it('refuses a call that names nothing, or names it twice', async () => {
    const [home, cart] = shop.frames
    expect(await refusal({})).toContain('name what to inspect')
    expect(await refusal({ page_id: shop.pages[0] })).toContain('name what to inspect')
    expect(await refusal({ frame_id: home!.id, frame_ids: [cart!.id] })).toContain('not both')
    expect(await refusal({ frame_ids: [cart!.id], selectors: ['.wide'] })).toContain('pass them with frame_id')
    expect(await refusal({ frame_ids: [cart!.id], after: home!.id })).toContain('only to canvas_id')
    expect(await refusal({ frame_id: home!.id, page_id: shop.pages[0] })).toContain('only to canvas_id')
    expect(await refusal({ frame_ids: ['no-such-frame'] })).toContain('no frame with id no-such-frame')
    expect(await refusal({ canvas_id: 'no-such-canvas' })).toContain('no canvas with id no-such-canvas')
    expect(await refusal({ canvas_id: shop.canvas.id, page_id: 'no-such-page' })).toContain('No page no-such-page')
    expect(await refusal({ canvas_id: shop.canvas.id, after: 'no-such-frame' })).toContain('start again without after')
  }, 60_000)
})

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it, vi } from 'vitest'
import { findBrowserPath, inspectFrame } from '../server/screenshot.ts'
import { store } from '../server/store.ts'
import type { Frame } from '../shared/types.ts'

/* access reads from the server's memory: there is no database here */
vi.mock('../server/accessReads.ts', () => import('./memoryAccess.ts'))
vi.mock('../server/db/persist.ts', () => ({
  readTasks: async () => ({ tasks: [], feedback: [] }),
  saveCanvas: () => {},
  refreshAssetRefs: () => {},
  saveFrame: () => {},
  saveFrameNow: async () => {},
  saveActivity: () => {},
  saveFrameVersion: () => {},
  saveComponent: () => {},
}))

/** inspect_frame: the rendered frame as data, with the layout faults a reviewer would flag. */

/* the frames' canvas in memory, as the entry point that renders them opens it */
store.init([{ id: 'inspect-canvas', name: 'Inspect', createdAt: 0, updatedAt: 0, frames: [] }])

const frame = (body: string, size = { width: 400, height: 300 }): Frame => ({
  id: 'inspected',
  canvasId: 'inspect-canvas',
  name: 'Screen',
  html: `<!doctype html><html><body style="margin:0;font:16px sans-serif">${body}</body></html>`,
  x: 0,
  y: 0,
  ...size,
  createdAt: 0,
  updatedAt: 0,
  updatedBy: 'alice',
})

const FAULTY = frame(`
  <p class="wide" style="position:absolute;left:300px;top:10px;width:200px;margin:0">Runs off the side</p>
  <div class="pill" style="position:absolute;left:10px;top:60px;width:80px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">A label far too long for its pill</div>
  <h2 class="title" style="position:absolute;left:10px;top:120px;margin:0;font-size:24px">Arrivals</h2>
  <span class="badge" style="position:absolute;left:30px;top:125px">12:40</span>
`)

const CLEAN = frame(`
  <div class="card" style="position:absolute;left:20px;top:20px;width:200px;height:160px;border-radius:16px;overflow:hidden">
    <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" style="display:block;width:300px;height:220px;background:#ccc">
  </div>
  <p class="caption" style="position:absolute;left:20px;top:200px;margin:0">One clean line</p>
`)

describe.skipIf(!findBrowserPath())('inspectFrame', () => {
  it('reports the full width of a queue pushed past an overflow-hidden body', async () => {
    const screen = frame(
      `<style>body { width:1200px; height:800px; overflow:hidden }</style>
       <div style="display:flex">
         <aside style="flex:none;width:228px">Library</aside>
         <main style="flex:1;white-space:nowrap"><span style="display:inline-block;width:400px">Now</span><span style="display:inline-block;width:331px">Playing</span></main>
         <aside id="queue" style="flex:none;width:300px;box-sizing:border-box;padding:20px"><div>Up next</div></aside>
       </div>`,
      { width: 1200, height: 800 },
    )
    expect((await inspectFrame(screen)).problems).toContainEqual(
      expect.objectContaining({ type: 'off-frame', selector: '#queue', detail: '59px past the right edge' }),
    )
  }, 30_000)

  it('reports text past the edge, cut off by its box, and overlapping', async () => {
    const { problems, problemCount } = await inspectFrame(FAULTY)
    const byType = (type: string) => problems.filter((p) => p.type === type)
    expect(byType('off-frame')).toEqual([
      expect.objectContaining({ text: 'Runs off the side', detail: expect.stringContaining('past the right edge') }),
    ])
    expect(byType('clipped')).toEqual([
      expect.objectContaining({ selector: expect.stringContaining('div'), detail: 'text cut off with an ellipsis' }),
    ])
    expect(byType('overlap')).toEqual([
      expect.objectContaining({ text: 'Arrivals', detail: expect.stringContaining('"12:40"') }),
    ])
    expect(problemCount).toBe(3)
  }, 30_000)

  it('leaves a clean frame alone, an image a rounded card crops included', async () => {
    expect((await inspectFrame(CLEAN)).problems).toEqual([])
  }, 30_000)

  it('respects intentional crops inside a hidden root', async () => {
    const screen = frame(`
      <style>html, body { overflow:hidden; width:400px; height:300px }</style>
      <div style="position:absolute;left:370px;width:80px;height:80px;background:orange;border-radius:50%"></div>
      <div style="width:390px;height:60px;border-radius:12px;overflow:hidden">
        <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" style="width:520px;height:120px">
      </div>
      <div style="overflow:hidden">
        <div style="overflow:auto;height:80px"><p style="width:550px">Scrollable row</p></div>
        <div style="overflow:scroll;height:80px"><div style="height:600px">Scrollable column</div></div>
      </div>
    `)
    expect((await inspectFrame(screen)).problems).toEqual([])
  }, 30_000)

  it('reports on the asked-for selectors in place of the outline', async () => {
    const result = await inspectFrame(FAULTY, { selectors: ['.badge', '.missing', 'p[', 'h2, .pill'] })
    expect(result.elements.map((e) => [e.matched, e.text])).toEqual([
      ['.badge', '12:40'],
      ['h2, .pill', 'A label far too long for its pill'],
      ['h2, .pill', 'Arrivals'],
    ])
    expect(result.unmatched).toEqual([
      { selector: '.missing', reason: 'no visible match' },
      { selector: 'p[', reason: 'invalid selector' },
    ])
  }, 30_000)

  it('reports text its own fixed height cuts off', async () => {
    const clamped = frame(
      '<p class="clamp" style="position:absolute;left:10px;top:10px;width:120px;height:20px;margin:0;line-height:20px;overflow:hidden">Three lines of wrapped text that its twenty pixel box cuts down to one</p>',
    )
    expect((await inspectFrame(clamped)).problems).toEqual([
      expect.objectContaining({ type: 'clipped', detail: 'text cut off by the box (overflow)' }),
    ])
  }, 30_000)

  it('returns every match of every asked-for selector, past the outline’s 64', async () => {
    const rows = ['a', 'b', 'c', 'd']
      .map((group) =>
        Array.from(
          { length: 20 },
          (_, i) => `<span class="${group}" style="display:inline-block;width:4px;height:4px">${i}</span>`,
        ).join(''),
      )
      .join('')
    const result = await inspectFrame(frame(rows), { selectors: ['.a', '.b', '.c', '.d'] })
    expect(result.elements).toHaveLength(80)
    expect(result.unmatched ?? []).toEqual([])
  }, 30_000)

  it('adds only measured layout faults to the same cached screenshot', async () => {
    const actions = await import('../server/actions.ts')
    const { buildMcpServer } = await import('../server/mcp.ts')
    const canvas = store.createCanvas('screenshots', 'owner')
    const owner = actions.resolveActor({ name: 'Owner', kind: 'user' })
    const html = frame(`
      <style>body { overflow:hidden; width:400px; height:300px }</style>
      <aside id="queue" style="position:absolute;left:359px;width:100px">Queue</aside>
      <div id="crop" style="width:60px;overflow:hidden"><div style="width:85px">Label</div></div>
      <span style="position:absolute;top:80px">One</span><span style="position:absolute;top:80px">Two</span>
    `).html
    const made = actions.createFrame(canvas.id, { name: 'Screen', html, width: 400, height: 300 }, owner)!
    const client = new Client({ name: 'layout-test', version: '1.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await buildMcpServer('Owner', 'owner').connect(b)
    await client.connect(a)
    const shot = () => client.callTool({ name: 'get_frame_screenshot', arguments: { frame_id: made.id, scale: 2 } })
    try {
      const first = await shot()
      expect(first.content).toMatchObject([
        { type: 'image', mimeType: 'image/jpeg' },
        {
          type: 'text',
          text: expect.stringContaining('\nLAYOUT: #queue 59px past the right edge\n#crop clipped 25px right'),
        },
      ])
      expect(JSON.stringify(first.content)).not.toContain('overlap')
      expect((await shot()).content).toEqual(first.content)
    } finally {
      await client.close()
    }
  }, 30_000)

  it('finds a single clipped card among many clean overflow-hidden cards', async () => {
    const cleanCards = Array.from(
      { length: 80 },
      (_, i) => `<div class="card" style="width:120px;height:24px;overflow:hidden"><span>Card ${i}</span></div>`,
    ).join('')
    const clippedCard =
      '<div id="last-card" style="width:40px;height:24px;overflow:hidden"><div style="width:90px">Overflowing title</div></div>'
    const result = await inspectFrame(
      frame(`<div style="display:flex;flex-wrap:wrap;gap:4px">${cleanCards}${clippedCard}</div>`),
    )
    expect(result.problems.filter((p) => p.type === 'clipped')).toEqual([
      expect.objectContaining({ selector: '#last-card', type: 'clipped' }),
    ])
  }, 30_000)

  it('is an MCP tool', async () => {
    const actions = await import('../server/actions.ts')
    const { buildMcpServer } = await import('../server/mcp.ts')
    const canvas = store.createCanvas('inspect', 'owner')
    const owner = actions.resolveActor({ name: 'Owner', kind: 'user' })
    const made = actions.createFrame(canvas.id, { name: 'Screen', html: FAULTY.html, width: 400, height: 300 }, owner)!
    const client = new Client({ name: 'inspect-test', version: '1.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await buildMcpServer('Owner', 'owner').connect(b)
    await client.connect(a)
    const result = (await client.callTool({
      name: 'inspect_frame',
      arguments: { frame_id: made.id, selectors: ['.badge'] },
    })) as { isError?: boolean; content: { text: string }[] }
    await client.close()
    expect(result.isError).toBeFalsy()
    const body = JSON.parse(result.content[0]!.text) as { problemCount: number; elements: { text: string }[] }
    expect(body.problemCount).toBe(3)
    expect(body.elements.map((e) => e.text)).toEqual(['12:40'])
  }, 30_000)
})

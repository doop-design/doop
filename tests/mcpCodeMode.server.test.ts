import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { findBrowserPath } from '../server/screenshot.ts'
import { Client, startServer, type Server } from './harness.ts'

/**
 * MCP code mode against the REAL server (see ./harness.ts): run_code over the HTTP /mcp
 * endpoint with an agent key, on a PGlite database, under DOOP_WRITE_BOUNDARY=throw. Frame
 * writes made inside a script must land, survive a restart, keep the connection's access,
 * hand screenshots back, and stop when the client goes away.
 */

let server: Server
let owner: Client
let canvasId: string
let key: string

type McpContent = { type: string; text?: string; data?: string; mimeType?: string }

async function mcp(name: string, args: Record<string, unknown>, signal?: AbortSignal) {
  const res = await fetch(`${server.base}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    signal,
  })
  expect(res.status).toBe(200)
  const body = (await res.json()) as { result: { isError?: boolean; content: McpContent[] } }
  return body.result
}

async function runCode(code: string) {
  const result = await mcp('run_code', { code, canvas_id: canvasId, agent_name: 'Scripter' })
  const [summary, ...rest] = result.content
  return { result, summary: JSON.parse(summary!.text!) as Record<string, unknown>, rest }
}

beforeAll(async () => {
  server = await startServer()
  owner = await new Client(server).signUp('code-mode@test.dev', 'Code Owner')
  canvasId = (await (await owner.post('/api/canvases', { name: 'Scripted' })).json()).id
  key = (await (await owner.post('/api/agent-keys', { name: 'code agent' })).json()).secret
}, 70_000)

afterAll(() => server?.stop())

describe('run_code on a real server', () => {
  it('creates, edits and reads frames in one call, and the writes survive a restart', async () => {
    const { result, summary, rest } = await runCode(`
      const made = []
      for (const name of ['One', 'Two', 'Three']) {
        const { frame } = await tools.create_frame({ name, html: '<body><h1>' + name + '</h1></body>', width: 320, height: 200 })
        made.push(frame.id)
      }
      await tools.edit_frame_html({ frame_id: made[1], old_str: '<h1>Two</h1>', new_str: '<h1>Second</h1>' })
      const second = await tools.get_frame({ frame_id: made[1] })
      return { made, html: second.html }`)
    expect(result.isError).toBeFalsy()
    expect(summary.ok).toBe(true)
    expect(summary.calls).toBe(5)
    const { made, html } = summary.result as { made: string[]; html: string }
    expect(made).toHaveLength(3)
    expect(html).toContain('<h1>Second</h1>')
    /* the review nudge create_frame adds after its data reaches the agent once, not three times */
    expect(rest.filter((block) => block.text?.includes('get_frame_screenshot')).length).toBeLessThanOrEqual(1)

    await server.settleWrites()
    const dataDir = server.dataDir
    await server.stop({ keepData: true })
    server = await startServer({}, dataDir)
    const frame = await mcp('get_frame', { frame_id: made[1], agent_name: 'Scripter' })
    expect(frame.isError).toBeFalsy()
    expect(frame.content[0]!.text).toContain('<h1>Second</h1>')
  }, 90_000)

  it('keeps the connection’s access: another account’s canvas is refused inside a script', async () => {
    const stranger = await new Client(server).signUp('stranger@test.dev', 'Stranger')
    const theirs = (await (await stranger.post('/api/canvases', { name: 'Private' })).json()).id
    const { summary } = await runCode(`
      try {
        await tools.create_frame({ canvas_id: '${theirs}', name: 'Intruder', html: '<body></body>' })
        return 'written'
      } catch (error) {
        return error.message
      }`)
    expect(summary.result).toContain('no canvas with id')
    const canvas = await (await stranger.get(`/api/canvases/${theirs}`)).json()
    expect(canvas.frames).toHaveLength(0)
  })

  it.skipIf(!findBrowserPath())(
    'stops the script when the client goes away',
    async () => {
      const shot = await runCode(`return (await tools.create_frame({ name: 'Slow', html: '<body></body>' })).frame.id`)
      const frameId = shot.summary.result as string
      const controller = new AbortController()
      /* the script says it started, waits on slow screenshots, then would write: that write must not happen */
      const request = mcp(
        'run_code',
        {
          canvas_id: canvasId,
          agent_name: 'Scripter',
          code: `await tools.update_canvas({ name: 'Started' })
                 for (let i = 0; i < 2; i++) await tools.get_frame_screenshot({ frame_id: '${frameId}', delay_ms: 1000 })
                 await tools.update_canvas({ name: 'Finished' })`,
        },
        controller.signal,
      ).catch((error: unknown) => error)
      const name = async () => (await (await owner.get(`/api/canvases/${canvasId}`)).json()).name as string
      const deadline = Date.now() + 20_000
      while ((await name()) !== 'Started' && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100))
      expect(await name()).toBe('Started')
      controller.abort()
      await request
      /* longer than the screenshots left would take */
      const until = Date.now() + 15_000
      while ((await name()) === 'Started' && Date.now() < until) await new Promise((r) => setTimeout(r, 250))
      expect(await name()).toBe('Started')
    },
    60_000,
  )

  it.skipIf(!findBrowserPath())(
    'hands the screenshots a script takes back to the agent',
    async () => {
      const { result, summary } = await runCode(`
        const { frame } = await tools.create_frame({ name: 'Shot', html: '<body style="background:#00f"></body>', width: 200, height: 100 })
        const shot = await tools.get_frame_screenshot({ frame_id: frame.id })
        return { id: frame.id, keys: Object.keys(shot) }`)
      expect(summary.ok).toBe(true)
      const images = result.content.filter((block) => block.type === 'image')
      expect(images).toHaveLength(1)
      expect(images[0]!.mimeType).toBe('image/png')
      expect(images[0]!.data!.length).toBeGreaterThan(100)
    },
    90_000,
  )
})

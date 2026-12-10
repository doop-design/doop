import { afterAll, beforeAll, expect, it } from 'vitest'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Canvas, CanvasPageInfo } from '../shared/types'
import { Client, startServer, type Server } from './harness.ts'

let server: Server
let owner: Client
let stranger: Client
let agent: McpClient

beforeAll(async () => {
  server = await startServer()
  owner = await new Client(server).signUp('page-look@test.dev', 'Page Owner')
  stranger = await new Client(server).signUp('page-look-stranger@test.dev', 'Stranger')
  const { secret } = await (await owner.post('/api/agent-keys', { name: 'Organizer' })).json()
  agent = new McpClient({ name: 'page-look-test', version: '1.0.0' })
  await agent.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', server.base), {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    }),
  )
}, 60_000)

afterAll(async () => {
  await agent?.close()
  await server?.stop()
})

async function twoPages() {
  const canvas: Canvas = await (await owner.post('/api/canvases', { name: 'Grouped' })).json()
  const read: Canvas = await (await owner.req(`/api/canvases/${canvas.id}`)).json()
  const first = read.pages?.length ? read.pages : [{ id: `${canvas.id}:page1`, name: 'Page 1' }]
  const pages = [
    { id: first[0]!.id, name: 'Read me' },
    { id: 'spec', name: 'Spec' },
  ]
  const res = await owner.req(`/api/canvases/${canvas.id}/pages`, {
    method: 'PUT',
    body: JSON.stringify({ pages, expectedPages: first }),
  })
  expect(res.status).toBe(200)
  return { canvas, pages }
}

const setIcon = (client: Client, canvasId: string, pageId: string, body: unknown) =>
  client.req(`/api/canvases/${canvasId}/pages/${encodeURIComponent(pageId)}/icon`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
const setDividers = (client: Client, canvasId: string, body: unknown) =>
  client.req(`/api/canvases/${canvasId}/page-dividers`, { method: 'PUT', body: JSON.stringify(body) })

it('sets, keeps and clears a page icon over the API', async () => {
  const { canvas, pages } = await twoPages()
  const set = await setIcon(owner, canvas.id, 'spec', { icon: 'table' })
  expect(set.status).toBe(200)
  expect(((await set.json()) as CanvasPageInfo[])[1]).toEqual({ id: 'spec', name: 'Spec', icon: 'table' })

  /* a rename through the page list keeps the icon */
  const renamed = await owner.req(`/api/canvases/${canvas.id}/pages`, {
    method: 'PUT',
    body: JSON.stringify({ pages: [pages[0], { id: 'spec', name: 'Capability spec' }], expectedPages: pages }),
  })
  expect(((await renamed.json()) as CanvasPageInfo[])[1]).toEqual({
    id: 'spec',
    name: 'Capability spec',
    icon: 'table',
  })

  const cleared = await setIcon(owner, canvas.id, 'spec', { icon: null })
  expect(((await cleared.json()) as CanvasPageInfo[])[1]).toEqual({ id: 'spec', name: 'Capability spec' })
  const read: Canvas = await (await owner.req(`/api/canvases/${canvas.id}`)).json()
  expect(read.pages?.[1]).toEqual({ id: 'spec', name: 'Capability spec' })
})

it('lays dividers out against the page list, keeps them in their gaps, and refuses a stale list', async () => {
  const { canvas, pages } = await twoPages()
  const ids = pages.map((page) => page.id)
  /* rows: read me - spec - */
  const set = await setDividers(owner, canvas.id, { pageIds: ids, slots: [0, 1, 1] })
  expect(set.status).toBe(200)
  expect((await set.json()) as CanvasPageInfo[]).toEqual([
    { id: ids[0], name: 'Read me' },
    { id: 'spec', name: 'Spec', dividersAbove: 1, dividersBelow: 1 },
  ])
  /* a page added at the end lands below the trailing divider, starting its group */
  const added = await owner.req(`/api/canvases/${canvas.id}/pages`, {
    method: 'PUT',
    body: JSON.stringify({ pages: [...pages, { id: 'archive', name: 'Archive' }], expectedPages: pages }),
  })
  const list = (await added.json()) as CanvasPageInfo[]
  expect(list.map((page) => [page.id, page.dividersAbove ?? 0])).toEqual([
    [ids[0], 0],
    ['spec', 1],
    ['archive', 1],
  ])
  /* laid against the two-page list: refused with the list as it is */
  const stale = await setDividers(owner, canvas.id, { pageIds: ids, slots: [0, 0, 0] })
  expect(stale.status).toBe(409)
  expect(((await stale.json()) as { pages: CanvasPageInfo[] }).pages).toHaveLength(3)
  const next = [...ids, 'archive']
  expect((await setDividers(owner, canvas.id, { pageIds: next, slots: [0, 0] })).status).toBe(400)
  expect((await setDividers(owner, canvas.id, { pageIds: next, slots: [0, 101, 0, 0] })).status).toBe(400)
  expect(
    (await setDividers(stranger, canvas.id, { pageIds: next, slots: [0, 0, 0, 0] })).status,
  ).toBeGreaterThanOrEqual(403)
  /* a page-list save may lay its dividers out itself, but only for its own list */
  const bad = await owner.req(`/api/canvases/${canvas.id}/pages`, {
    method: 'PUT',
    body: JSON.stringify({ pages: list, expectedPages: list, dividers: [0, 1] }),
  })
  expect(bad.status).toBe(400)
})

it('refuses an unknown icon, a missing page and someone without edit access', async () => {
  const { canvas } = await twoPages()
  expect((await setIcon(owner, canvas.id, 'spec', { icon: 'star' })).status).toBe(400)
  expect((await setIcon(owner, canvas.id, 'spec', {})).status).toBe(400)
  expect((await setIcon(owner, canvas.id, 'missing', { icon: 'arrow' })).status).toBe(404)
  expect((await setIcon(stranger, canvas.id, 'spec', { icon: 'arrow' })).status).toBeGreaterThanOrEqual(403)
})

it('lets an agent set a page icon and dividers over MCP and reads them back in get_canvas', async () => {
  const { canvas } = await twoPages()
  const result = await agent.callTool({
    name: 'set_page_look',
    arguments: { canvas_id: canvas.id, page_id: 'spec', icon: 'swatches', dividers_above: 1, agent_name: 'Claude' },
  })
  expect(result.isError).toBeFalsy()
  const overview = await agent.callTool({
    name: 'get_canvas',
    arguments: { canvas_id: canvas.id, agent_name: 'Claude' },
  })
  const text = (overview.content as { type: string; text: string }[]).map((c) => c.text).join('')
  expect(text).toMatch(/"icon": ?"swatches"/)
  expect(text).toMatch(/"dividersAbove": ?1/)

  const ending = await agent.callTool({
    name: 'set_page_look',
    arguments: { canvas_id: canvas.id, page_id: 'spec', dividers_below: 1, agent_name: 'Claude' },
  })
  expect(ending.isError).toBeFalsy()
  expect(JSON.stringify(ending.content)).toMatch(/dividersBelow/)

  const refused = await agent.callTool({
    name: 'set_page_look',
    arguments: { canvas_id: canvas.id, page_id: 'spec', agent_name: 'Claude' },
  })
  expect(refused.isError).toBe(true)
})

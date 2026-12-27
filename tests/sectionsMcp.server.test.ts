import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { Client, sharedServer, startServer, type Server } from './harness.ts'
import { until } from './support/until.ts'

const actors = !!process.env.DURABLE_ACTORS_CONTROL_PLANE_URL
let server: Server
let owner: Client
let editor: McpClient
let reader: McpClient

async function connect(user: Client) {
  const { secret } = await (await user.post('/api/agent-keys', { name: 'Design' })).json()
  const client = new McpClient({ name: 'sections', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', server.base), {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    }),
  )
  return client
}

beforeAll(async () => {
  server = actors ? await startServer({ CANVAS_ACTORS_SIGNUP_CAP: '1' }) : await sharedServer()
  owner = await new Client(server).signUp('mcp-sections-owner@test.dev', 'Owner')
  editor = await connect(owner)
  reader = await connect(await new Client(server).signUp('mcp-sections-viewer@test.dev', 'Viewer'))
}, 60_000)

afterAll(async () => {
  await editor?.close()
  await reader?.close()
  await server?.stop()
})

async function setup() {
  const { id, pages, frameStore } = await (await owner.post('/api/canvases', { name: 'Sections' })).json()
  if (actors) expect(frameStore).toBe('actor')
  const base = `/api/canvases/${id}`
  const call = async (name: string, args: object = {}, client = editor) => {
    const result = await client.callTool({ name, arguments: { canvas_id: id, agent_name: 'Designer', ...args } })
    const [{ text }] = result.content as [{ text: string }]
    if (result.isError) throw new Error(text)
    return JSON.parse(text)
  }
  const frame = async (x: number) =>
    (
      await owner.post(`${base}/frames`, {
        x,
        y: 160,
        width: 160,
        height: 240,
        html: '<p>Keep this screen</p>',
      })
    ).json()
  return { id, base, pageId: pages[0].id, call, frame }
}

it('wraps a flow, moves nested screens from cold storage, aligns and fits them, then removes just the section', async () => {
  const { id, base, pageId, call, frame } = await setup()
  const first = await frame(100)
  const second = await frame(360)
  const frame_ids = [first.id, second.id]
  const style = { color: '#c0ffee', fillOpacity: 40, stroke: '#333333', strokeWidth: 2, borderRadius: 16, padding: 20 }
  const { section } = await call('create_section', { name: 'Sign in', frame_ids, ...style })
  expect(section).toMatchObject({ pageId, frame_ids, x: 80, y: 140, width: 460, height: 280, ...style })
  const { section: child } = await call('create_section', { name: 'Start', x: 90, y: 150, width: 180, height: 260 })
  expect(child.parent_section_id).toBe(section.id)
  const update = (args: object) => call('update_section', { section_id: section.id, ...args })
  await server.settleWrites()
  await until(() => server.dropIdle(id))
  expect((await update({ x: 700, y: 300 })).section).toMatchObject({
    frame_ids,
    parent_section_id: null,
    child_section_ids: [child.id],
    section_ids: [child.id],
    borderRadius: 16,
  })
  if (actors) {
    await server.settleWrites()
    await until(() => server.dropIdle(id))
    await server.sql(`update canvases set pages = pages #- '{0,sections}' #- '{0,sectionRevision}' where id = '${id}'`)
    const recovered = (await call('list_sections', { pageId })).sections
    expect(recovered).toMatchObject([{ id: section.id, x: 700, y: 300, frame_ids }, { id: child.id }])
  }
  await update({ borderRadius: 0 })
  await update({ align: 'left' })
  const { section: fitted } = await update({ fit_to_content: true, padding: 40, stroke: null, name: 'Access' })
  expect(fitted).toMatchObject({
    x: 660,
    y: 270,
    width: 510,
    height: 340,
    name: 'Access',
    padding: 40,
    borderRadius: 0,
  })
  expect(fitted).not.toHaveProperty('stroke')
  await call('delete_section', { section_id: section.id })
  expect((await call('list_sections', { pageId })).sections).toMatchObject([
    { id: child.id, parent_section_id: null, child_section_ids: [], frame_ids: [first.id] },
  ])
  await server.settleWrites()
  await until(() => server.dropIdle(id))
  const saved = await (await owner.get(base)).json()
  expect(saved.pages[0].sections).toMatchObject([{ id: child.id, x: 700, y: 310 }])
  expect(saved.frames).toMatchObject([
    { id: first.id, x: 710, y: 320, updatedBy: 'Designer', html: expect.stringContaining('Keep this screen') },
    { id: second.id, x: 970, y: 320, updatedBy: 'Designer' },
  ])
})

it('grows the parent while fitting and restyling a nested section in one agent edit', async () => {
  const { call, frame, pageId } = await setup()
  const screen = await frame(100)
  const { section: parent } = await call('create_section', { name: 'Access', frame_ids: [screen.id], padding: 20 })
  const { section: child } = await call('create_section', { name: 'Start', frame_ids: [screen.id], padding: 20 })
  expect(child.parent_section_id).toBe(parent.id)
  const style = { name: 'Sign in', padding: 40, stroke: '#123456' }
  const { section } = await call('update_section', { section_id: child.id, fit_to_content: true, ...style })
  expect(section).toMatchObject({
    ...style,
    parent_section_id: parent.id,
    frame_ids: [screen.id],
    x: 60,
    y: 120,
    width: 240,
    height: 320,
  })
  expect((await call('list_sections', { pageId })).sections).toMatchObject([
    { id: parent.id, x: 40, y: 100, width: 280, height: 360, child_section_ids: [child.id] },
    section,
  ])
})

it('moves a duplicated flow independently of its original canvas after reload', async () => {
  const { base, call, frame } = await setup()
  const screen = await frame(100)
  const { section } = await call('create_section', { name: 'Flow', frame_ids: [screen.id] })
  for (const x of [120, 220, 320]) await call('update_section', { section_id: section.id, x })
  await server.settleWrites()
  const copy = await (await owner.post(base + '/duplicate', {})).json()
  if (actors) expect(copy.frameStore).toBe('actor')
  await call('update_section', { canvas_id: copy.id, section_id: section.id, x: 520 })
  await server.settleWrites()
  await until(() => server.dropIdle(copy.id))
  const saved = await (await owner.get('/api/canvases/' + copy.id)).json()
  expect(saved.pages[0].sections).toMatchObject([{ id: section.id, x: 520 }])
  expect(saved.frames).toMatchObject([{ x: 600 }])
  expect((await call('list_sections')).sections).toMatchObject([{ id: section.id, x: 320 }])
})

it('keeps copied sections isolated by page and enforces view-only access', async () => {
  const { base, pageId, call, frame } = await setup()
  const original = await frame(100)
  const { section } = await call('create_section', { name: 'Flow', frame_ids: [original.id] })
  const { page } = await (await owner.post(`${base}/pages/${pageId}/duplicate`)).json()
  const edit = { section_id: section.id, name: 'Changed' }
  await expect(call('update_section', edit)).rejects.toThrow('pageId')
  await call('update_section', { ...edit, pageId: page.id })
  await owner.patch(base, { linkAccess: 'view' })
  const { sections } = await call('list_sections', {}, reader)
  expect(sections).toMatchObject([
    { pageId, name: 'Flow' },
    { pageId: page.id, name: 'Changed' },
  ])
  const frame_ids = [original.id, sections[1].frame_ids[0]]
  await expect(call('create_section', { name: 'Both', frame_ids })).rejects.toThrow('same page')
  await expect(call('create_section', { name: 'Extra', frame_ids: [original.id] }, reader)).rejects.toThrow(
    'can only view',
  )
  await expect(call('update_section', { ...edit, pageId }, reader)).rejects.toThrow('can only view')
  await expect(call('delete_section', { section_id: section.id, pageId }, reader)).rejects.toThrow('can only view')
})

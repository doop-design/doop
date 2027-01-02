import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import sharp from 'sharp'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { buildClaudeMcpServer } from '../server/agents/mcp.ts'
import { FRAME_PREVIEW_URI } from '../server/agents/chatgptApp.ts'
import { findTypistsThrough, typistIn } from '../server/canvas/frames/frameInUse.ts'
import { memoryStreams } from '../server/canvas/actions/playback.ts'
import { store } from '../server/canvas/store.ts'
import * as previews from '../server/render/previews.ts'
import * as workspaces from '../server/workspaces/workspaces.ts'

vi.mock('../server/workspaces/accessReads.ts', () => import('./memoryAccess.ts'))
vi.mock('../server/workspaces/customAgents.ts', () => import('./support/shippedAgents.ts'))
vi.mock('../server/db/persist.ts', async () => (await import('./support/persistStandIn.ts')).persistStandIn())

const OWNER_ID = 'claude-owner'
const DESIGN = {
  name: 'Welcome',
  width: 390,
  height: 844,
  html: '<main><h1>North Pier</h1><button>Join</button></main>',
}

let client: Client
let server: ReturnType<typeof buildClaudeMcpServer>

beforeEach(async () => {
  vi.spyOn(workspaces, 'personalCanvasHome').mockResolvedValue(null)
  server = buildClaudeMcpServer('Test Owner', OWNER_ID, 'claude-code')
  client = new Client({ name: 'claude-code', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  await client.connect(a)
})

afterEach(async () => {
  await client.close()
  await server.close()
  vi.restoreAllMocks()
  store.canvases.clear()
})

const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args })

function body(result: Awaited<ReturnType<typeof call>>) {
  const [first] = z
    .tuple([z.object({ type: z.literal('text'), text: z.string() })])
    .rest(z.unknown())
    .parse(result.content)
  expect(result.isError, first.text).toBeFalsy()
  const data: unknown = JSON.parse(first.text)
  if (result.structuredContent) expect(data).toEqual(result.structuredContent)
  return data
}

async function makeDesign() {
  const { id: canvas_id } = z
    .object({ id: z.string() })
    .parse(body(await call('create_canvas', { name: 'North Pier' })))
  const created = await call('create_frame', { canvas_id, ...DESIGN })
  const { frames } = z.object({ frames: z.array(z.object({ id: z.string() })) }).parse(body(created))
  const frame_id = frames[0]!.id
  const { version } = z.object({ version: z.string() }).parse(body(await call('get_frame', { frame_id })))
  return { canvas_id, frame_id, version }
}

it('advertises only the design tools with the right annotations and previews', async () => {
  const { tools } = await client.listTools()
  expect(tools.map((t) => t.name).sort()).toEqual([
    'create_canvas',
    'create_frame',
    'edit_frame_html',
    'get_canvas',
    'get_frame',
    'get_frame_screenshot',
    'list_canvases',
  ])
  for (const tool of tools) {
    expect(tool.annotations).toMatchObject({
      readOnlyHint: /^(list|get)_/.test(tool.name),
      destructiveHint: tool.name === 'edit_frame_html',
      openWorldHint: false,
    })
    if (['get_canvas', 'get_frame_screenshot', 'create_frame', 'edit_frame_html'].includes(tool.name))
      expect(tool._meta?.ui).toMatchObject({ resourceUri: FRAME_PREVIEW_URI })
  }
  expect(client.getInstructions()).not.toMatch(/get_guide|report_issue|feedback|take_repo_cards/)
})

it('keeps the design intact and explains when the original needs the Doop editor', async () => {
  const { canvas_id, frame_id, version } = await makeDesign()
  const escaped = await call('create_frame', {
    canvas_id,
    ...DESIGN,
    html: '<style>li::before{content:"\\2713"}</style><li>Join</li>',
  })
  expect(escaped.isError).toBe(true)
  expect(JSON.stringify(escaped.content)).toMatch(/escape|backslash/i)
  const existing = store.getFrame(frame_id)!
  const original = '<img src="/a/logo"><p>Join</p>'
  existing.html = original
  const result = await call('edit_frame_html', { frame_id, version, old_str: 'Join', new_str: 'Subscribe' })
  expect(result.isError).toBe(true)
  expect(JSON.stringify(result.content)).toContain('Edit it in Doop')
  expect(existing.html).toBe(original)
})

it('recommends only supported alternatives for embedded data on both writes', async () => {
  const { canvas_id, frame_id, version } = await makeDesign()
  const block = 'a'.repeat(5000)
  const original = store.getFrame(frame_id)!.html
  const created = await call('create_frame', { ...DESIGN, canvas_id, html: `<p>${block}</p>` })
  const edited = await call('edit_frame_html', { frame_id, version, old_str: 'Join', new_str: block })
  for (const result of [created, edited]) {
    expect(result.isError).toBe(true)
    const message = JSON.stringify(result.content)
    expect(message).toContain('inline SVG')
    expect(message).not.toMatch(/upload_asset|generate_image|<script/)
  }
  expect(store.getCanvas(canvas_id)!.frames).toHaveLength(1)
  expect(store.getFrame(frame_id)!.html).toBe(original)
})

it('labels reduced previews and returns readable details at the original scale', async () => {
  const { frame_id } = await makeDesign()
  const image = await sharp({
    create: {
      width: DESIGN.width,
      height: DESIGN.height,
      channels: 3,
      background: 'black',
      noise: { type: 'gaussian', mean: 128, sigma: 70 },
    },
  })
    .jpeg()
    .toBuffer()
  expect(image.length).toBeGreaterThan(150_000)
  vi.spyOn(previews, 'frameScreenshot').mockResolvedValue(image)
  const shot = await call('get_frame_screenshot', { frame_id })
  expect(shot.structuredContent).toBeUndefined()
  expect(body(shot)).toMatchObject({
    preview_note: expect.stringMatching(/linked.*reduced/i),
    frames: [{ id: frame_id, image_url: expect.stringContaining('&card&selfContained') }],
  })
  expect(JSON.stringify(shot).length).toBeLessThan(150_000)
  const region = { left: 70, top: 700, width: 320, height: 144 }
  const detail = await call('get_frame_screenshot', { frame_id, region })
  expect(body(detail)).toMatchObject({ inline_region: region })
  const [, jpeg] = z
    .tuple([z.unknown(), z.object({ type: z.literal('image'), data: z.string() })])
    .parse(detail.content)
  expect(await sharp(Buffer.from(jpeg.data, 'base64')).metadata()).toMatchObject({
    format: 'jpeg',
    width: 320,
    height: 144,
  })
  expect((await call('get_frame_screenshot', { frame_id, region: { ...region, top: 701 } })).isError).toBe(true)
})

it('respects personal-canvas policy and read-only grants', async () => {
  const { canvas_id, frame_id, version } = await makeDesign()
  vi.mocked(workspaces.personalCanvasHome).mockResolvedValue({ workspaceId: 'team' })
  expect((await call('create_canvas', { name: 'No personal canvases' })).isError).toBe(true)
  const canvas = store.getCanvas(canvas_id)!
  canvas.ownerId = 'another-owner'
  canvas.memberIds = [OWNER_ID]
  canvas.memberRoles = { [OWNER_ID]: 'view' }
  expect(body(await call('get_canvas', { canvas_id }))).toMatchObject({ frames: [{ id: frame_id }] })
  expect((await call('create_frame', { canvas_id, ...DESIGN })).isError).toBe(true)
  expect((await call('edit_frame_html', { frame_id, version, old_str: 'Join', new_str: 'Edit' })).isError).toBe(true)
  expect(canvas.frames).toHaveLength(1)
  expect(store.getFrame(frame_id)?.html).toContain('Join')
  canvas.memberIds = []
  delete canvas.linkAccess
  const render = vi.spyOn(previews, 'frameScreenshot')
  expect((await call('get_frame_screenshot', { frame_id })).isError).toBe(true)
  expect(render).not.toHaveBeenCalled()
})

it('rejects unsupported options, active content, and ambiguous or stale edits without mutation', async () => {
  const { canvas_id, frame_id, version } = await makeDesign()
  expect((await call('create_canvas', { name: 'Shared', workspace_id: 'something' })).isError).toBe(true)
  for (const html of [
    '<script>1</script>',
    '&lt;script&gt;1&lt;/script&gt;',
    '<img src="/a/example">',
    '<style>p { background:url(/bad) }</style>',
    '<section data-doop-component="main">Shared</section>',
  ]) {
    expect((await call('create_frame', { ...DESIGN, canvas_id, html })).isError).toBe(true)
  }
  for (const [old_str, new_str] of [
    ['Join twice', 'New'],
    ['button', 'abc'],
    ['Join', '<script>1</script>'],
  ]) {
    expect((await call('edit_frame_html', { frame_id, version, old_str, new_str })).isError).toBe(true)
  }
  expect(store.getCanvas(canvas_id)?.frames).toHaveLength(1)
  expect(store.getFrame(frame_id)?.html).toContain('Join')
})

it('refuses edits while a collaborator types and rejects a stale match that moved to another element', async () => {
  const { frame_id, version } = await makeDesign()
  const edit = { frame_id, version, old_str: 'Join', new_str: 'Subscribe' }
  const prior = typistIn
  findTypistsThrough(() => 'Alex')
  try {
    const typing = await call('edit_frame_html', edit)
    expect(typing.isError).toBe(true)
    expect(JSON.stringify(typing.content)).toContain('typing')
    expect(store.getFrame(frame_id)?.html).toContain('Join')
  } finally {
    findTypistsThrough(prior)
  }
  const update = await call('edit_frame_html', {
    ...edit,
    new_str: 'Explore</button><footer>Join</footer><button>Next',
  })
  body(update)
  const stale = await call('edit_frame_html', edit)
  expect(stale.isError).toBe(true)
  expect(JSON.stringify(stale.content)).toContain('get_frame')
  expect(store.getFrame(frame_id)?.html).toContain('<footer>Join</footer>')
})

it('keeps supplementary characters whole between get_frame pages', async () => {
  const { canvas_id } = await makeDesign()
  const html = '<p>' + 'a '.repeat(9998) + '🎉' + 'b '.repeat(2500) + '</p>'
  const result = body(await call('create_frame', { ...DESIGN, canvas_id, html }))
  const { frames } = z.object({ frames: z.array(z.object({ id: z.string() })) }).parse(result)
  const frame_id = frames[0]!.id
  const read = async (offset: number) =>
    z
      .object({ html: z.string(), next_offset: z.number().nullable() })
      .parse(body(await call('get_frame', { frame_id, offset })))
  const first = await read(0)
  const second = await read(first.next_offset!)
  expect(first.html.isWellFormed()).toBe(true)
  expect(second.html.isWellFormed()).toBe(true)
  expect(first.html + second.html).toBe(html)
  expect(second.next_offset).toBeNull()
  expect((await call('get_frame', { frame_id, offset: 20000 })).isError).toBe(true)
})

it('leaves an unfinished design alone even if the streaming agent is also called Claude', async () => {
  const { frame_id, version } = await makeDesign()
  memoryStreams.keepStream(frame_id, {
    actor: { name: 'Claude', kind: 'agent', color: '#123456' },
    base: DESIGN.html,
    lastActivity: Date.now(),
    escaped: false,
    issues: [],
    renames: [],
    tail: '',
  })
  try {
    const edit = { frame_id, version, old_str: 'Join', new_str: 'Subscribe' }
    const result = await call('edit_frame_html', edit)
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('streaming')
    expect(store.getFrame(frame_id)?.html).toContain('Join')
    memoryStreams.keepStream(frame_id, { ...memoryStreams.stream(frame_id)!, lastActivity: Date.now() - 60_000 })
    body(await call('edit_frame_html', edit))
    expect(memoryStreams.stream(frame_id)).toBeUndefined()
    expect(store.getFrame(frame_id)?.html).toContain('Subscribe')
  } finally {
    memoryStreams.dropStream(frame_id)
  }
})

it('returns a safe recovery link on rendering failure', async () => {
  const { canvas_id, frame_id } = await makeDesign()
  vi.spyOn(previews, 'frameScreenshot').mockRejectedValue(new Error('synthetic /internal/renderer'))
  const result = await call('get_frame_screenshot', { frame_id })
  expect(result.isError).toBe(true)
  const error = JSON.stringify(result.content)
  expect(error).toContain('/c/' + canvas_id + '?frame=' + frame_id)
  expect(error).not.toContain('/internal/renderer')
})

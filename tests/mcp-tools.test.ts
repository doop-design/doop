import { stubEnv, unstubAllEnvs } from './envStub.ts'
import { activityOf, saveActivity } from './support/activityLog.ts'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it, vi } from 'vitest'
import { buildMcpServer } from '../server/mcp.ts'
import { FRAME_PREVIEW_URI } from '../server/chatgptApp.ts'
import { IMAGE_PROVIDER_NOTE } from '../server/imageGen.ts'
import { RESIDENT_TOOLS } from '../server/resident.ts'
import { MAX_DECISION_CHARS } from '../shared/designDecisions.ts'
import packageJson from '../package.json' with { type: 'json' }

/* access reads from the server's memory: there is no database here */
vi.mock('../server/accessReads.ts', () => import('./memoryAccess.ts'))
vi.mock('../server/db/persist.ts', () => ({
  deleteLibraryComponent: () => {},
  readTasks: async () => ({ tasks: [], feedback: [] }),
  refreshAssetRefs: () => {},
  saveCanvas: () => {},
  saveComponent: () => {},
  saveFeedback: () => {},
  saveFrame: () => {},
  saveFrameVersion: () => {},
  saveLibraryComponent: () => {},
  saveTask: () => {},
  saveToken: () => {},
  saveActivity: (...args: Parameters<typeof saveActivity>) => saveActivity(...args),
}))

interface ToolInputSchema {
  properties?: Record<string, unknown>
  required?: string[]
}

describe('MCP server info', () => {
  it('reports the running release as its version', async () => {
    const server = buildMcpServer('Test Owner', 'test-owner-id')
    const client = new Client({ name: 'doop-version-test', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()

    await server.connect(serverTransport)
    await client.connect(clientTransport)

    try {
      expect(client.getServerVersion()).toEqual({ name: 'doop-canvas', version: packageJson.version })
    } finally {
      await client.close()
    }
  })
})

describe('MCP website tool contract', () => {
  it('separates read-only website viewing from editable webpage imports', async () => {
    const server = buildMcpServer('Test Owner', 'test-owner-id')
    const client = new Client({ name: 'doop-tool-contract-test', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()

    await server.connect(serverTransport)
    await client.connect(clientTransport)

    try {
      const { tools } = await client.listTools()
      const view = tools.find((tool) => tool.name === 'view_website')
      const importWebpage = tools.find((tool) => tool.name === 'import_webpage')

      expect(view).toBeDefined()
      expect(importWebpage).toBeDefined()
      expect(view!.annotations?.readOnlyHint).toBe(true)
      expect(importWebpage!.annotations?.readOnlyHint).toBe(false)

      const viewSchema = view!.inputSchema as ToolInputSchema
      expect(viewSchema.properties).not.toHaveProperty('save_reference')
      expect(viewSchema.properties).not.toHaveProperty('canvas_id')
      expect(new Set(viewSchema.required)).toEqual(new Set(['url', 'agent_name']))

      const importSchema = importWebpage!.inputSchema as ToolInputSchema
      expect(importSchema.properties).toEqual(
        expect.objectContaining({
          url: expect.any(Object),
          canvas_id: expect.any(Object),
          agent_name: expect.any(Object),
        }),
      )
      expect(new Set(importSchema.required)).toEqual(new Set(['url', 'canvas_id', 'agent_name']))

      expect(client.getInstructions()).toContain('call import_webpage FIRST')
      expect(client.getInstructions()).toContain('view_website is only for read-only inspection')
    } finally {
      await client.close()
      await server.close()
    }
  })
})

describe('MCP generate_image tool contract', () => {
  it('scopes a generation to a canvas and lets the agent choose aspect and quality', async () => {
    const server = buildMcpServer('Test Owner', 'test-owner-id')
    const client = new Client({ name: 'doop-tool-contract-test', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()

    await server.connect(serverTransport)
    await client.connect(clientTransport)

    try {
      const { tools } = await client.listTools()
      const generate = tools.find((tool) => tool.name === 'generate_image')
      expect(generate).toBeDefined()
      const schema = generate!.inputSchema as ToolInputSchema
      expect(schema.properties).toEqual(
        expect.objectContaining({
          prompt: expect.any(Object),
          aspect: expect.any(Object),
          quality: expect.any(Object),
          canvas_id: expect.any(Object),
          agent_name: expect.any(Object),
        }),
      )
      expect(new Set(schema.required)).toEqual(new Set(['prompt', 'canvas_id', 'agent_name']))
      expect(client.getInstructions()).toContain('generate_image')
      expect(generate!.description).toMatch(/quota|charges/)
      expect(generate!.description).not.toMatch(/Gemini|OpenAI|ChatGPT|API key/i)

      /* an unknown canvas must be refused before anything is spent */
      const result = await client.callTool({
        name: 'generate_image',
        arguments: { prompt: 'a red circle', canvas_id: 'nope', agent_name: 'Test' },
      })
      expect(result.isError).toBe(true)
    } finally {
      await client.close()
      await server.close()
    }
  })

  it('returns setup instructions when no account or server key can generate images', async ({ onTestFinished }) => {
    const canvas = { id: 'no-image-provider', ownerId: 'test-owner-id', name: 'Test', frames: [] }
    const { client, close } = await pagesClient(canvas, 'ChatGPT')
    onTestFinished(close)
    const accounts = vi.spyOn(await import('../server/modelAccounts.ts'), 'getAccounts').mockResolvedValue([])
    onTestFinished(() => accounts.mockRestore())
    onTestFinished(unstubAllEnvs)
    for (const key of ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'ARK_API_KEY']) stubEnv(key, undefined)

    const result = await client.callTool({
      name: 'generate_image',
      arguments: { prompt: 'a red circle', canvas_id: canvas.id, agent_name: 'Test' },
    })
    expect(result).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('Settings → Doop Agent') }],
    })
  })
})

describe('save_decision length limit', () => {
  /* agents reported "save_decision rejects decision >500 characters but its
     schema omits maxLength": the schema has to carry the limit the server enforces */
  it('states the server limit in the MCP schema', async () => {
    const server = buildMcpServer('Test Owner', 'test-owner-id')
    const client = new Client({ name: 'doop-tool-contract-test', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    await client.connect(clientTransport)
    try {
      const tool = (await client.listTools()).tools.find((entry) => entry.name === 'save_decision')!
      const decision = (tool.inputSchema.properties as Record<string, { maxLength?: number; description?: string }>)
        .decision!
      expect(decision.maxLength).toBe(MAX_DECISION_CHARS)
      expect(decision.description).toContain(`at most ${MAX_DECISION_CHARS} characters`)
      expect(tool.description).toContain(`at most ${MAX_DECISION_CHARS} characters`)
    } finally {
      await client.close()
      await server.close()
    }
  })

  it('states the server limit in the resident agent schema', () => {
    const tool = RESIDENT_TOOLS.find((entry) => entry.name === 'save_decision')!
    const decision = (tool.input_schema.properties as Record<string, { maxLength?: number; description?: string }>)
      .decision!
    expect(decision.maxLength).toBe(MAX_DECISION_CHARS)
    expect(decision.description).toContain(`at most ${MAX_DECISION_CHARS} characters`)
  })

  it('tells the resident agent its generate_image needs an image provider', () => {
    const tool = RESIDENT_TOOLS.find((entry) => entry.name === 'generate_image')!
    expect(tool.description).toContain(IMAGE_PROVIDER_NOTE)
  })
})

it('requires the original page list and rejects stale agent replacements', async () => {
  const { store } = await import('../server/store.ts')
  const canvas = {
    id: 'mcp-page-conflict',
    ownerId: 'test-owner-id',
    name: 'Pages',
    pages: [
      { id: 'first', name: 'Main' },
      { id: 'collaborator', name: 'New' },
    ],
    frames: [],
    createdAt: 0,
    updatedAt: 0,
  }
  store.canvases.set(canvas.id, canvas)
  const server = buildMcpServer('Test Owner', 'test-owner-id')
  const client = new Client({ name: 'pages-test', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  await client.connect(a)
  try {
    const tool = (await client.listTools()).tools.find((tool) => tool.name === 'set_canvas_pages')!
    expect(tool.inputSchema.required).toContain('expectedPages')
    const result = await client.callTool({
      name: 'set_canvas_pages',
      arguments: {
        canvas_id: canvas.id,
        pages: [{ id: 'first', name: 'Renamed' }],
        expectedPages: [{ id: 'first', name: 'Main' }],
        agent_name: 'Agent',
      },
    })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result)).toContain('Pages changed')
    expect(canvas.pages).toHaveLength(2)
  } finally {
    store.canvases.delete(canvas.id)
    await client.close()
    await server.close()
  }
})

async function pagesClient(
  canvas: { id: string; ownerId: string; name: string; pages?: unknown; frames: unknown[] },
  clientName?: string,
) {
  const { store } = await import('../server/store.ts')
  store.canvases.set(canvas.id, { createdAt: 0, updatedAt: 0, ...canvas } as never)
  const server = buildMcpServer('Test Owner', 'test-owner-id', clientName)
  const client = new Client({ name: 'pages-test', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  await client.connect(a)
  const close = async () => {
    store.canvases.delete(canvas.id)
    await client.close()
    await server.close()
  }
  const body = (result: Awaited<ReturnType<Client['callTool']>>) => {
    const first = (result.content as { text: string }[])[0]!
    return JSON.parse(first.text) as Record<string, unknown>
  }
  return { client, close, body }
}

it('create_canvas_page adds a named page with a fresh id and keeps the rest', async () => {
  const { client, close, body } = await pagesClient({
    id: 'mcp-page-create',
    ownerId: 'test-owner-id',
    name: 'Pages',
    pages: [{ id: 'first', name: 'Main', startFrameId: 'f1' }],
    frames: [],
  })
  try {
    const result = await client.callTool({
      name: 'create_canvas_page',
      arguments: { canvas_id: 'mcp-page-create', name: '  Mobile ', agent_name: 'Agent' },
    })
    expect(result.isError).toBeFalsy()
    const { page, pages } = body(result) as { page: { id: string; name: string }; pages: unknown[] }
    expect(page.name).toBe('Mobile')
    expect(page.id).toMatch(/^[\w-]{10}$/)
    expect(pages).toEqual([{ id: 'first', name: 'Main', startFrameId: 'f1' }, page])
  } finally {
    await close()
  }
})

it('update_canvas renames the canvas, tells the room and logs it once', async () => {
  const actions = await import('../server/actions.ts')
  const { store } = await import('../server/store.ts')
  const { MAX_CANVAS_NAME } = await import('../shared/pages.ts')
  const broadcast = vi.fn()
  actions.wire(broadcast, () => {})
  const canvas = { id: 'mcp-rename', ownerId: 'test-owner-id', name: 'Draft', frames: [] }
  const { client, close, body } = await pagesClient(canvas)
  const stored = () => store.getCanvas(canvas.id)!.name
  const rename = (name: string) =>
    client.callTool({ name: 'update_canvas', arguments: { canvas_id: canvas.id, name, agent_name: 'Agent' } })
  try {
    const result = await rename('  Checkout flow ')
    expect(result.isError).toBeFalsy()
    expect(body(result)).toMatchObject({ ok: true, id: canvas.id, name: 'Checkout flow' })
    expect(stored()).toBe('Checkout flow')
    const renames = () => broadcast.mock.calls.filter(([, message]) => message.type === 'canvas:renamed')
    expect(renames()).toEqual([[canvas.id, expect.objectContaining({ name: 'Checkout flow' })]])

    expect((await rename('Checkout flow')).isError).toBeFalsy()
    expect(renames()).toHaveLength(1)
    expect(activityOf(canvas.id).filter((a) => a.message.includes('renamed the canvas'))).toHaveLength(1)

    expect((await rename('   ')).isError).toBe(true)
    expect((await rename('x'.repeat(MAX_CANVAS_NAME + 1))).isError).toBe(true)
    expect(stored()).toBe('Checkout flow')
  } finally {
    await close()
  }
})

it('update_canvas refuses a canvas the agent can only view', async () => {
  const canvas = { id: 'mcp-rename-view', ownerId: 'someone-else', name: 'Theirs', linkAccess: 'view', frames: [] }
  const { store } = await import('../server/store.ts')
  const { client, close } = await pagesClient(canvas)
  try {
    const result = await client.callTool({
      name: 'update_canvas',
      arguments: { canvas_id: canvas.id, name: 'Mine now', agent_name: 'Agent' },
    })
    expect(result.isError).toBe(true)
    expect(store.getCanvas(canvas.id)!.name).toBe('Theirs')
  } finally {
    await close()
  }
})

it('create_canvas_page refuses a page beyond the canvas limit', async () => {
  const { MAX_PAGES } = await import('../server/store.ts')
  const { client, close } = await pagesClient({
    id: 'mcp-page-full',
    ownerId: 'test-owner-id',
    name: 'Pages',
    pages: Array.from({ length: MAX_PAGES }, (_, i) => ({ id: `p${i}`, name: `Page ${i + 1}` })),
    frames: [],
  })
  try {
    const result = await client.callTool({
      name: 'create_canvas_page',
      arguments: { canvas_id: 'mcp-page-full', name: 'One more', agent_name: 'Agent' },
    })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result)).toContain(`${MAX_PAGES} pages`)
  } finally {
    await close()
  }
})

it('get_canvas lists the pages and narrows the frames to page_id', async () => {
  const frame = (id: string, pageId?: string) => ({
    id,
    pageId,
    name: id,
    html: '<html></html>',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    createdAt: 0,
    updatedAt: 0,
    updatedBy: 'Agent',
  })
  const { client, close, body } = await pagesClient({
    id: 'mcp-page-filter',
    ownerId: 'test-owner-id',
    name: 'Pages',
    pages: [
      { id: 'first', name: 'Main' },
      { id: 'second', name: 'Mobile' },
    ],
    frames: [frame('a', 'first'), frame('b', 'second'), frame('c', 'second')],
  })
  try {
    const all = body(await client.callTool({ name: 'get_canvas', arguments: { canvas_id: 'mcp-page-filter' } }))
    expect(all.pages).toEqual([
      { id: 'first', name: 'Main' },
      { id: 'second', name: 'Mobile' },
    ])
    expect((all.frames as { id: string }[]).map((f) => f.id)).toEqual(['a', 'b', 'c'])

    const second = await client.callTool({
      name: 'get_canvas',
      arguments: { canvas_id: 'mcp-page-filter', page_id: 'second' },
    })
    expect((body(second).frames as { id: string; pageId: string }[]).map((f) => f.id)).toEqual(['b', 'c'])

    const missing = await client.callTool({
      name: 'get_canvas',
      arguments: { canvas_id: 'mcp-page-filter', page_id: 'nope' },
    })
    expect(missing.isError).toBe(true)
    expect(JSON.stringify(missing)).toContain('No page nope')
  } finally {
    await close()
  }
})

/* A client that reads structuredContent in place of content (Claude Code did)
   saw only the preview card's frames: no pages, positions or notes (#526) */
it.each([
  ['claude-code', false],
  ['opencode', false],
  ['openai-mcp', true],
])('get_canvas sends %s structuredContent: %s', async (clientName, card) => {
  const { client, close, body } = await pagesClient(
    {
      id: `mcp-structured-${clientName}`,
      ownerId: 'test-owner-id',
      name: 'Structured',
      pages: [{ id: 'first', name: 'Main' }],
      frames: [],
    },
    clientName,
  )
  try {
    const result = await client.callTool({
      name: 'get_canvas',
      arguments: { canvas_id: `mcp-structured-${clientName}` },
    })
    expect(body(result).pages).toEqual([{ id: 'first', name: 'Main' }])
    if (card) expect(result.structuredContent).toMatchObject({ frames: [] })
    else expect(result.structuredContent).toBeUndefined()
  } finally {
    await close()
  }
})

/* What ChatGPT's app review checks on every tool (developers.openai.com/apps-sdk):
   the three safety hints set explicitly, a title, and — for the tools that
   render a preview card — the component wiring (server/chatgptApp.ts). */
describe('MCP ChatGPT app contract', () => {
  async function connected(clientName?: string) {
    const server = buildMcpServer('Test Owner', 'test-owner-id', clientName)
    const client = new Client({ name: 'doop-chatgpt-contract-test', version: '1.0.0' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    await client.connect(clientTransport)
    return {
      client,
      close: async () => {
        await client.close()
        await server.close()
      },
    }
  }

  it('keeps the same ordered tool definitions with and without preview cards', async () => {
    async function definitions(clientName: string) {
      const { client, close } = await connected(clientName)
      try {
        const { tools } = await client.listTools()
        return tools.map(({ _meta, ...definition }) => definition)
      } finally {
        await close()
      }
    }

    expect(await definitions('ChatGPT')).toEqual(await definitions('codex-mcp-client'))
  })

  it('offers native component creation and insertion to ChatGPT', async ({ onTestFinished }) => {
    const { client, close } = await connected('ChatGPT')
    onTestFinished(close)
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['create_component', 'create_components', 'insert_instance']),
    )
  })

  it('describes page, thumbnail and layer operations without product comparisons', async ({ onTestFinished }) => {
    const { client, close } = await connected('ChatGPT')
    onTestFinished(close)
    const { tools } = await client.listTools()
    for (const name of ['set_page_background', 'set_canvas_thumbnail', 'export_layer']) {
      const tool = tools.find((entry) => entry.name === name)
      expect(tool?.description, name).toBeTruthy()
      expect(tool?.description, name).not.toMatch(/Figma/i)
    }
  })

  it('declares readOnlyHint, destructiveHint and openWorldHint explicitly on every tool, with a title', async () => {
    const { client, close } = await connected()
    try {
      const { tools } = await client.listTools()
      expect(tools.length).toBeGreaterThan(30)
      for (const tool of tools) {
        const a = tool.annotations ?? {}
        expect(typeof a.readOnlyHint, `${tool.name} readOnlyHint`).toBe('boolean')
        expect(typeof a.destructiveHint, `${tool.name} destructiveHint`).toBe('boolean')
        expect(typeof a.openWorldHint, `${tool.name} openWorldHint`).toBe('boolean')
        expect(tool.title, `${tool.name} title`).toBeTruthy()
        if (a.readOnlyHint) expect(a.destructiveHint, `${tool.name} read-only but destructive`).toBe(false)
      }
      const byName = Object.fromEntries(tools.map((t) => [t.name, t]))
      for (const name of ['upload_font', 'sync_storybook', 'update_instances', 'publish_library']) {
        expect(byName[name]?.annotations?.destructiveHint, name).toBe(true)
      }
      expect(byName.delete_frame!.annotations!.destructiveHint).toBe(true)
      expect(byName.set_frame_html!.annotations!.destructiveHint).toBe(true)
      expect(byName.get_frame_screenshot!.annotations!.readOnlyHint).toBe(true)
      expect(byName.search_images!.annotations!.openWorldHint).toBe(true)
      expect(byName.list_backgrounds!.annotations!.openWorldHint).toBe(false)
      expect(byName.save_decision!.annotations!.idempotentHint).toBe(true)
      /* sends the prompt to an image provider */
      expect(byName.generate_image!.annotations!.openWorldHint).toBe(true)
      /* start=true clears the frame; find-and-replace can delete content */
      expect(byName.append_frame_html!.annotations!.destructiveHint).toBe(true)
      expect(byName.edit_frame_html!.annotations!.destructiveHint).toBe(true)
    } finally {
      await close()
    }
  })

  /* A client with nowhere to embed a card opens each one as a browser tab (Pi
     did), so only the hosts known to embed it are told about it */
  it.each([
    undefined,
    'pi',
    'pi-mcp-doop',
    'codex-mcp-client',
    'openai-mcp (Codex)',
    'claude-code',
    'Claude Code (doop)',
  ])('offers %s no preview card', async (clientName) => {
    const { client, close } = await connected(clientName)
    try {
      const { tools } = await client.listTools()
      expect(tools.length).toBeGreaterThan(30)
      for (const tool of tools) {
        expect(tool._meta?.ui, tool.name).toBeUndefined()
        expect(tool._meta?.['openai/outputTemplate'], tool.name).toBeUndefined()
      }
    } finally {
      await close()
    }
  })

  it.each(['openai-mcp', 'ChatGPT', 'Anthropic/ClaudeAI', 'Claude', 'claude-ai (via mcp-remote 0.15.1)'])(
    'offers %s the preview card',
    async (clientName) => {
      const { client, close } = await connected(clientName)
      try {
        const { tools } = await client.listTools()
        const meta = tools.find((t) => t.name === 'get_frame_screenshot')!._meta as Record<string, unknown>
        expect(meta['openai/outputTemplate']).toBe(FRAME_PREVIEW_URI)
      } finally {
        await close()
      }
    },
  )

  it('links the frame tools to the preview component and serves it as an MCP Apps resource', async () => {
    const { client, close } = await connected('openai-mcp')
    try {
      const { tools } = await client.listTools()
      const byName = Object.fromEntries(tools.map((t) => [t.name, t]))
      const previewTools = [
        'get_canvas',
        'set_frame_html',
        'edit_frame_html',
        'update_frame',
        'get_frame_screenshot',
        'import_webpage',
      ]
      for (const name of previewTools) {
        const meta = byName[name]!._meta as Record<string, unknown>
        expect(meta['openai/outputTemplate'], name).toBe(FRAME_PREVIEW_URI)
        expect((meta.ui as { resourceUri: string }).resourceUri, name).toBe(FRAME_PREVIEW_URI)
        expect(String(meta['openai/toolInvocation/invoking']).length, name).toBeLessThanOrEqual(64)
        expect(String(meta['openai/toolInvocation/invoked']).length, name).toBeLessThanOrEqual(64)
      }
      /* streaming chunks must NOT each render a card — the review screenshot after the stream does */
      expect(byName.append_frame_html!._meta?.['openai/outputTemplate']).toBeUndefined()
      /* nor the (usually still empty) frame creation — a blank artboard card that never updates */
      expect(byName.create_frame!._meta?.['openai/outputTemplate']).toBeUndefined()

      const { resources } = await client.listResources()
      const preview = resources.find((r) => r.uri === FRAME_PREVIEW_URI)
      expect(preview?.mimeType).toBe('text/html;profile=mcp-app')
      const { contents } = await client.readResource({ uri: FRAME_PREVIEW_URI })
      const html = contents[0]!
      if (!('text' in html)) throw new Error('expected a text resource')
      expect(html.mimeType).toBe('text/html;profile=mcp-app')
      expect(html.text).toContain('window.openai')
      expect(html.text).toContain('ui/notifications/tool-result')
      /* a JSON-RPC error reply must reject the request, never pass as a result */
      expect(html.text).toContain('if (m.error) done.reject(m.error)')
      /* images are metered renders: the grid is bounded and a failed load can be retried */
      expect(html.text).toContain('var MAX_SHOWN = 6')
      /* an empty frame shows a placeholder, never a blank render */
      expect(html.text).toContain('Design in progress')
      /* retired URIs stay served for chats that still hold them */
      expect(resources.map((r) => r.uri)).toEqual(
        expect.arrayContaining([
          'ui://doop/frame-preview-1.html',
          'ui://doop/frame-preview-2.html',
          'ui://doop/frame-preview-3.html',
          'ui://doop/frame-preview-4.html',
        ]),
      )
      expect(html.text).toContain('class="retry"')
      const meta = html._meta as Record<string, unknown>
      expect(meta['openai/widgetCSP']).toMatchObject({ resource_domains: [expect.stringMatching(/^http/)] })
      expect(meta.ui).toMatchObject({ csp: { resourceDomains: [expect.stringMatching(/^http/)] } })
      /* Claude refuses to render a card whose ui.domain is not its own sandbox origin */
      expect(meta.ui).not.toHaveProperty('domain')
      expect(meta['openai/widgetDomain']).toMatch(/^http/)
    } finally {
      await close()
    }
  })

  it('exposes the connected account as the ChatGPT profile tool', async () => {
    const { client, close } = await connected()
    try {
      const { tools } = await client.listTools()
      const profile = tools.find((t) => t.name === 'get_profile')!
      expect(profile._meta?.['openai/profile']).toBe(true)
      expect(profile.annotations?.readOnlyHint).toBe(true)
      expect(profile.outputSchema).toBeDefined()
      const result = await client.callTool({ name: 'get_profile', arguments: {} })
      expect(result.structuredContent).toEqual({ id: 'test-owner-id', name: 'Test Owner' })
    } finally {
      await close()
    }
  })
})

it('update_frame normalizes and clears rotation while retaining page validation', async () => {
  const canvasId = 'mcp-frame-rotation'
  const { client, close, body } = await pagesClient({
    id: canvasId,
    ownerId: 'test-owner-id',
    name: 'Rotation',
    pages: [
      { id: 'first', name: 'Main' },
      { id: 'second', name: 'Mobile' },
    ],
    frames: [],
  })
  const { store } = await import('../server/store.ts')
  const frame = store.createFrame(canvasId, { name: 'Turn', pageId: 'first', width: 100, height: 50 }, 'Agent')!
  const update = (patch: Record<string, unknown>) =>
    client.callTool({
      name: 'update_frame',
      arguments: { frame_id: frame.id, agent_name: 'Agent', ...patch },
    })
  try {
    const moved = await update({ rotation: 630, pageId: 'second' })
    expect(moved.isError).not.toBe(true)
    expect(body(moved).frame).toMatchObject({ rotation: -90, pageId: 'second' })
    const invalid = await update({ rotation: 45, pageId: 'missing' })
    expect(invalid.isError).toBe(true)
    expect(frame).toMatchObject({ rotation: -90, pageId: 'second' })
    const straight = await update({ rotation: 0 })
    expect(straight.isError).not.toBe(true)
    expect(body(straight).frame).not.toHaveProperty('rotation')
    expect(frame).toHaveProperty('rotation', undefined)
  } finally {
    await close()
  }
})

describe('single-screen direct path nudges', () => {
  const repeatedRow = (label: string) =>
    `<a class="row" href="#" style="color:#111111;background:#fafafa"><span>${label}</span><button style="background:#e5533c;color:#ffffff;border:1px solid #dddddd">Go</button></a>`
  const richScreen = `<!doctype html><html><head><style>body{margin:0;color:#111111;background:#ffffff}</style></head><body><nav><a href="#">Home</a><a href="#">Pricing</a></nav><main><h1>Sign up</h1><form><input placeholder="Email">${repeatedRow('One')}${repeatedRow('Two')}${repeatedRow('Three')}</form></main></body></html>`
  const rootPaletteScreen = richScreen.replace(
    '<style>',
    '<style>:root{--ground:#ffffff;--ink:#111111;--accent:#e5533c}',
  )

  const blocksOf = (result: Awaited<ReturnType<Client['callTool']>>) =>
    (result.content as { type: string; text?: string }[]).filter((b) => b.type === 'text').map((b) => b.text ?? '')

  it('omits NO_TOKENS_BRIEF on a blank MCP get_canvas while keeping it for resident and non-blank canvases', async () => {
    const { canvasOverview } = await import('../server/canvasOverview.ts')
    const { store } = await import('../server/store.ts')
    const { client, close, body } = await pagesClient({
      id: 'mcp-direct-blank-overview',
      ownerId: 'test-owner-id',
      name: 'Blank',
      frames: [],
    })
    try {
      const mcpBlank = body(
        await client.callTool({
          name: 'get_canvas',
          arguments: { canvas_id: 'mcp-direct-blank-overview', agent_name: 'Claude' },
        }),
      )
      expect(String(mcpBlank.note ?? '')).not.toContain('no design tokens yet')

      const residentBlank = await canvasOverview(store.getCanvas('mcp-direct-blank-overview')!, {}, 'resident')
      expect(residentBlank.ok && String(residentBlank.data.note ?? '')).toContain('no design tokens yet')

      /* Adding a guideline disqualifies blank direct path even with zero frames. */
      store.getCanvas('mcp-direct-blank-overview')!.guidelines = [
        { name: 'brand', markdown: '# Brand', updatedAt: 0, updatedBy: 'Owner' },
      ]
      const withGuide = body(
        await client.callTool({
          name: 'get_canvas',
          arguments: { canvas_id: 'mcp-direct-blank-overview', agent_name: 'Claude' },
        }),
      )
      expect(String(withGuide.note ?? '')).toContain('no design tokens yet')
    } finally {
      await close()
    }
  })

  it('suppresses setup nudges on a standalone blank create_frame and edit_frame_html while keeping review, feedback and component errors', async () => {
    const actions = await import('../server/actions.ts')
    const { EDIT_REVIEW_NUDGE, REVIEW_NUDGE } = await import('../server/mcp/responses.ts')
    const { client, close, body } = await pagesClient({
      id: 'mcp-direct-create',
      ownerId: 'test-owner-id',
      name: 'Direct',
      frames: [],
    })
    try {
      const created = await client.callTool({
        name: 'create_frame',
        arguments: {
          canvas_id: 'mcp-direct-create',
          name: 'Landing',
          html: richScreen.replace('</h1>', '</h1><doop-use component="Missing"></doop-use>'),
          width: 1280,
          height: 800,
          agent_name: 'Claude',
        },
      })
      const createBlocks = blocksOf(created)
      const createText = createBlocks.join('\n')
      expect(createText).toContain(REVIEW_NUDGE)
      expect(createText).toContain('COMPONENT:')
      expect(createText).not.toContain('COMPONENT SYSTEM:')
      expect(createText).not.toContain('REUSE:')
      expect(createText).not.toContain('TOKENS:')
      expect(createText).not.toContain('set_status')

      const frameId = (body(created).frame as { id: string }).id
      actions.hydrateLogs({
        tasks: new Map(),
        feedback: new Map([
          [
            'mcp-direct-create',
            [
              {
                id: 'fb-direct',
                taskId: 't1',
                canvasId: 'mcp-direct-create',
                agentName: 'Claude',
                from: 'Owner',
                text: 'tighten the hero spacing',
                at: 1,
              },
            ],
          ],
        ]),
        decisions: new Map(),
        proposals: new Map(),
      })

      const edited = await client.callTool({
        name: 'edit_frame_html',
        arguments: {
          frame_id: frameId,
          old_str: 'Sign up',
          new_str: 'Get started',
          agent_name: 'Claude',
        },
      })
      const editText = blocksOf(edited).join('\n')
      expect(editText).toContain(EDIT_REVIEW_NUDGE)
      expect(editText).toContain('HUMAN FEEDBACK')
      expect(editText).toContain('tighten the hero spacing')
      expect(editText).not.toContain('You have not seen this design yet')
      expect(editText).not.toContain('You have not announced what you are working on')

      /* A different agent editing the same single-frame canvas did not create it via the direct path,
         so it still gets the set_status reminder (just like editing a human-created screen). */
      const otherAgentEdit = await client.callTool({
        name: 'edit_frame_html',
        arguments: {
          frame_id: frameId,
          old_str: 'Get started',
          new_str: 'Launch',
          agent_name: 'OtherAgent',
        },
      })
      expect(blocksOf(otherAgentEdit).join('\n')).toContain('You have not announced what you are working on')
    } finally {
      await close()
    }
  })

  it('keeps set_status nudge when editing an existing human-created single-frame canvas', async () => {
    const { store } = await import('../server/store.ts')
    const { EDIT_REVIEW_NUDGE } = await import('../server/mcp/responses.ts')
    const { client, close } = await pagesClient({
      id: 'mcp-human-single-frame',
      ownerId: 'test-owner-id',
      name: 'HumanScreen',
      frames: [],
    })
    try {
      const humanFrame = store.createFrame(
        'mcp-human-single-frame',
        { name: 'Hero', html: '<main><h1>Welcome</h1></main>', width: 1200, height: 800 },
        'Owner',
      )!
      const edited = await client.callTool({
        name: 'edit_frame_html',
        arguments: {
          frame_id: humanFrame.id,
          old_str: 'Welcome',
          new_str: 'Hello',
          agent_name: 'Claude',
        },
      })
      const editText = blocksOf(edited).join('\n')
      expect(editText).toContain(EDIT_REVIEW_NUDGE)
      expect(editText).toContain('You have not announced what you are working on')
    } finally {
      await close()
    }
  })

  it('keeps full-path nudges for empty streaming create_frame, :root palettes, second frames, set_frame_html, libraries and guidelines', async () => {
    const { store } = await import('../server/store.ts')
    const { client, close, body } = await pagesClient({
      id: 'mcp-direct-guardrails',
      ownerId: 'test-owner-id',
      name: 'Guardrails',
      frames: [],
    })
    try {
      /* 1. Blank canvas with a :root color palette still fires all full-path nudges. */
      const badRoot = await client.callTool({
        name: 'create_frame',
        arguments: {
          canvas_id: 'mcp-direct-guardrails',
          name: 'RootPalette',
          html: rootPaletteScreen,
          agent_name: 'Claude',
        },
      })
      const badRootText = blocksOf(badRoot).join('\n')
      expect(badRootText).toContain('COMPONENT SYSTEM:')
      expect(badRootText).toContain('REUSE:')
      expect(badRootText).toContain('TOKENS: this frame declares its own color palette on :root')
      expect(badRootText).toContain('set_status')

      /* 2. Replacing an existing frame with set_frame_html stays on the full path even with 1 frame. */
      const firstId = (body(badRoot).frame as { id: string }).id
      const replaced = await client.callTool({
        name: 'set_frame_html',
        arguments: { frame_id: firstId, html: richScreen, agent_name: 'Claude' },
      })
      const replacedText = blocksOf(replaced).join('\n')
      expect(replacedText).toContain('COMPONENT SYSTEM:')
      expect(replacedText).toContain('REUSE:')
      expect(replacedText).toContain('TOKENS: this canvas has no design tokens')
      expect(replacedText).toContain('set_status')

      /* 3. A second frame on the canvas always fires all full-path nudges. */
      const second = await client.callTool({
        name: 'create_frame',
        arguments: { canvas_id: 'mcp-direct-guardrails', name: 'Second', html: richScreen, agent_name: 'Claude' },
      })
      const secondText = blocksOf(second).join('\n')
      expect(secondText).toContain('COMPONENT SYSTEM:')
      expect(secondText).toContain('REUSE:')
      expect(secondText).toContain('TOKENS: this canvas has no design tokens')
      expect(secondText).toContain('set_status')

      /* 4. On a multi-frame canvas, edit_frame_html nudges set_status once per active task, not on every edit. */
      const settled = store.createFrame(
        'mcp-direct-guardrails',
        { name: 'Settled', html: '<p>Sign up</p>', width: 320, height: 240 },
        'Owner',
      )!
      const claudeEdit = await client.callTool({
        name: 'edit_frame_html',
        arguments: { frame_id: settled.id, old_str: 'Sign up', new_str: 'Join', agent_name: 'Claude' },
      })
      expect(blocksOf(claudeEdit).join('\n')).not.toContain('You have not announced what you are working on')
      const firstEdit = await client.callTool({
        name: 'edit_frame_html',
        arguments: { frame_id: settled.id, old_str: 'Join', new_str: 'Start', agent_name: 'FreshAgent' },
      })
      expect(blocksOf(firstEdit).join('\n')).toContain('You have not announced what you are working on')
      const secondEdit = await client.callTool({
        name: 'edit_frame_html',
        arguments: { frame_id: settled.id, old_str: 'Start', new_str: 'Launch', agent_name: 'FreshAgent' },
      })
      expect(blocksOf(secondEdit).join('\n')).not.toContain('You have not announced what you are working on')

      /* 5. Empty create_frame on a blank canvas (streaming flow) still gets componentSystemPlan + set_status. */
      store.getCanvas('mcp-direct-guardrails')!.frames = []
      const emptyStream = await client.callTool({
        name: 'create_frame',
        arguments: { canvas_id: 'mcp-direct-guardrails', name: 'Streamed', html: '', agent_name: 'StreamAgent' },
      })
      const emptyText = blocksOf(emptyStream).join('\n')
      expect(emptyText).toContain('COMPONENT SYSTEM: this canvas has no components yet')
      expect(emptyText).toContain('set_status')

      /* 6. A workspace library disqualifies the direct path on a 0-frame canvas. */
      const { forgetLibrary, publishLibrary } = await import('../server/componentLibrary.ts')
      const workspaces = await import('../server/workspaces.ts')
      const { blankComponent } = await import('../shared/framePipeline.ts')
      const canvas = store.getCanvas('mcp-direct-guardrails')!
      canvas.frames = []
      canvas.workspaceId = 'ws-lib-test'
      canvas.memberIds = ['test-owner-id']
      const wsSpy = vi.spyOn(workspaces, 'getWorkspace').mockReturnValue({ id: 'ws-lib-test', name: 'Team' } as never)
      const activeSpy = vi.spyOn(workspaces, 'isActive').mockReturnValue(true)
      const libCanvas = store.createCanvas('UI Kit', 'test-owner-id')
      libCanvas.workspaceId = 'ws-lib-test'
      store.saveComponent(libCanvas.id, {
        ...blankComponent(() => 'c-lib-btn', { name: 'Button', by: 'Owner', now: 1 }),
        template: '<button>Go</button>',
        css: '.btn{padding:8px}',
        rev: 1,
      })
      publishLibrary(libCanvas, undefined, 'Owner')
      try {
        const withLib = await client.callTool({
          name: 'create_frame',
          arguments: { canvas_id: 'mcp-direct-guardrails', name: 'WithLib', html: richScreen, agent_name: 'LibAgent' },
        })
        const withLibText = blocksOf(withLib).join('\n')
        expect(withLibText).toContain('COMPONENT SYSTEM:')
        expect(withLibText).toContain('set_status')
      } finally {
        wsSpy.mockRestore()
        activeSpy.mockRestore()
        forgetLibrary(libCanvas.id)
        store.canvases.delete(libCanvas.id)
      }

      /* 7. Guidelines or existing tokens disqualify the direct path on a 0-frame canvas. */
      canvas.frames = []
      canvas.workspaceId = undefined
      canvas.guidelines = [{ name: 'brand', markdown: '# Brand', updatedAt: 0, updatedBy: 'Owner' }]
      const withGuide = await client.callTool({
        name: 'create_frame',
        arguments: {
          canvas_id: 'mcp-direct-guardrails',
          name: 'WithGuide',
          html: richScreen,
          agent_name: 'GuideAgent',
        },
      })
      const withGuideText = blocksOf(withGuide).join('\n')
      expect(withGuideText).toContain('COMPONENT SYSTEM:')
      expect(withGuideText).toContain('style guides you have not read')
      expect(withGuideText).toContain('set_status')

      canvas.frames = []
      canvas.guidelines = []
      canvas.tokens = [
        { name: '--color-ink', type: 'color', value: '#111111', order: 0, updatedAt: 0, updatedBy: 'Owner' },
      ]
      const withTokens = await client.callTool({
        name: 'create_frame',
        arguments: {
          canvas_id: 'mcp-direct-guardrails',
          name: 'WithTokens',
          html: richScreen,
          agent_name: 'TokenAgent',
        },
      })
      const withTokensText = blocksOf(withTokens).join('\n')
      expect(withTokensText).toContain('COMPONENT SYSTEM:')
      expect(withTokensText).toContain('#111111 → var(--color-ink)')
      expect(withTokensText).toContain('set_status')
    } finally {
      await close()
    }
  })
})

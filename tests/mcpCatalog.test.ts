import { beforeEach, expect, it, vi } from 'vitest'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { buildMcpServer } from '../server/mcp.ts'
import { catalogServer } from '../server/mcp/toolCatalog.ts'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import * as glassray from '../server/glassray.ts'
import { extensions } from '../server/extensions.ts'

// Exercise the core registry even in checkouts with optional integrations.
vi.mock('../server/optionalExtensions.ts', () => ({
  optionalExtensions: [],
  optionalFileExtensions: [],
  optionalMcpTools: [],
}))

const version = '2025-11-25'
const message = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }

beforeEach(() => {
  const signals = vi.spyOn(glassray, 'signalsEnabled').mockReturnValue(true)
  try {
    expect(catalogServer(message, version, undefined, buildMcpServer)).toBeUndefined()
  } finally {
    signals.mockRestore()
  }
})

async function list(server: McpServer, id: number | string, revision = version) {
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  try {
    await server.connect(transport)
    const response = await transport.handleRequest(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': revision,
        },
      }),
      { parsedBody: { ...message, id } },
    )
    expect(response.status).toBe(200)
    const reply = await response.json()
    expect(reply.id).toBe(id)
    return reply
  } finally {
    await server.close()
  }
}

it.each(['2025-03-26', '2025-06-18', '2025-11-25'])(
  'shares fills by preview profile for %s across owners and IDs',
  async (revision) => {
    const build = vi.fn(buildMcpServer)
    const clients = ['ChatGPT', 'codex-mcp-client', 'Claude', undefined]
    const answers = await Promise.all(
      clients.map((name, i) => list(catalogServer(message, revision, name, build)!, i, revision)),
    )
    expect(build).toHaveBeenCalledTimes(2)
    for (const [i, name] of clients.entries()) {
      const owner = i % 2 ? 'A' : 'B'
      const expected = await list(buildMcpServer(owner, owner, name), i, revision)
      expect(answers[i]).toEqual(expected)
      const again = await list(catalogServer(message, revision, name, build)!, 'again', revision)
      expect(again.result).toEqual((await list(buildMcpServer('other', 'other', name), 'again', revision)).result)
    }
    expect(answers[0].result).not.toEqual(answers[1].result)
    expect(build).toHaveBeenCalledTimes(2)
  },
)

it('retries after a failed fill and never fills on a disconnected, unused server', async () => {
  const build = vi.fn(buildMcpServer).mockImplementationOnce(() => {
    throw new Error('fixture failure')
  })
  const make = () => catalogServer(message, '2025-06-18', undefined, build)!
  await make().close()
  expect(build).not.toHaveBeenCalled()
  expect((await list(make(), 1, '2025-06-18')).error.message).toContain('fixture failure')
  expect((await list(make(), 2, '2025-06-18')).result.tools.length).toBeGreaterThan(1)
  expect(build).toHaveBeenCalledTimes(2)
})

it('passes through non-standard requests and dynamic extensions', () => {
  const cache = (body: unknown, revision = version) => catalogServer(body, revision, undefined, buildMcpServer)
  for (const body of [
    [message],
    null,
    {},
    { jsonrpc: '2.0', method: 'tools/list' },
    { ...message, jsonrpc: '1.0' },
    { ...message, id: null },
    { ...message, id: false },
    { ...message, params: null },
    { ...message, method: 'tools/call' },
    { ...message, params: { cursor: 'page' } },
    { ...message, params: { _meta: {} } },
    { ...message, params: [] },
  ])
    expect(cache(body)).toBeUndefined()
  expect(cache(message, '2099-01-01')).toBeUndefined()
  extensions.push({ ...extensions[0]!, registerMcpTools: () => {} })
  try {
    expect(cache(message)).toBeUndefined()
  } finally {
    extensions.pop()
  }
})

it('invalidates a warm list when a built-in registrar is replaced', async () => {
  const build = vi.fn(buildMcpServer)
  const make = () => catalogServer(message, version, undefined, build)
  const first = await list(make()!, 0)
  const original = extensions[0]!
  extensions[0] = { ...original, registerMcpTools: () => {} }
  try {
    expect(make()).toBeUndefined()
  } finally {
    extensions[0] = original
  }
  expect((await list(make()!, 1)).result).toEqual(first.result)
  expect(build).toHaveBeenCalledTimes(2)
})

it('never publishes a dynamic registration introduced between construction and dispatch', async () => {
  const build = vi.fn(buildMcpServer)
  const make = () => catalogServer(message, '2025-03-26', undefined, build)!
  const pending = make()
  const registerMcpTools = vi.fn()
  extensions.push({ ...extensions[0]!, registerMcpTools })
  try {
    expect((await list(pending, 1, '2025-03-26')).error.message).toContain('retry tools/list')
    expect(registerMcpTools).not.toHaveBeenCalled()
    expect(build).not.toHaveBeenCalled()
  } finally {
    extensions.pop()
  }
  expect((await list(make(), 2, '2025-03-26')).result.tools.length).toBeGreaterThan(1)
  expect(build).toHaveBeenCalledTimes(1)
})

it('lets a shared fill finish after the first caller disconnects', async () => {
  let start!: () => void
  let resume!: () => void
  const started = new Promise<void>((resolve) => {
    start = resolve
  })
  const release = new Promise<void>((resolve) => {
    resume = resolve
  })
  const build = vi.fn(() => {
    const source = buildMcpServer()
    const connect = source.connect.bind(source)
    vi.spyOn(source, 'connect').mockImplementation(async (transport) => {
      start()
      await release
      await connect(transport)
    })
    return source
  })
  const make = () => catalogServer(message, version, undefined, build)!
  const first = make()
  const client = new Client({ name: 'disconnect', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  try {
    await first.connect(b)
    await client.connect(a)
    const abandoned = expect(client.listTools()).rejects.toThrow()
    await started
    const next = list(make(), 2)
    await client.close()
    await abandoned
    resume()
    expect((await next).result.tools.length).toBeGreaterThan(1)
    expect(build).toHaveBeenCalledTimes(1)
  } finally {
    resume()
    await first.close()
    await client.close()
  }
})

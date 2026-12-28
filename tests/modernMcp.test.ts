import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it } from 'vitest'
import { buildMcpServer, modernMcpHandler } from '../server/mcp.ts'
import { FRAME_PREVIEW_URI } from '../server/chatgptApp.ts'

const version = '2026-07-28'

async function invoke(method: string, params: Record<string, unknown> = {}) {
  const handler = await modernMcpHandler('Tester', 'test-id', 'ChatGPT')
  try {
    const request = new Request('https://fixture.invalid/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': version,
        'Mcp-Method': method,
        'Mcp-Name': String(params.name ?? params.uri ?? ''),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 42,
        method,
        params: {
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': version,
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    })
    const response = await handler.fetch(request)
    const message = await response.json()
    expect(message).toMatchObject({ id: 42, result: { resultType: 'complete' } })
    return message.result
  } finally {
    await handler.close()
  }
}

it('constructs a fresh modern server for discovery, tools and preview resources', async () => {
  expect(await invoke('server/discover')).toMatchObject({
    supportedVersions: [version],
    ttlMs: 0,
    cacheScope: 'private',
  })
  expect(await invoke('tools/call', { name: 'get_profile', arguments: {} })).toMatchObject({
    structuredContent: { id: 'test-id', name: 'Tester' },
  })
  const preview = await invoke('resources/read', { uri: FRAME_PREVIEW_URI })
  expect(preview.contents[0].text).toContain('<!doctype html>')
})

it('keeps registration order, preview metadata and schema fields across dialects', async () => {
  const server = buildMcpServer('Tester', 'test-id', 'ChatGPT')
  const client = new Client({ name: 'ChatGPT', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(b)
    await client.connect(a)
    const legacy = await client.listTools()
    const modern = await invoke('tools/list')
    expect(modern).toMatchObject({ ttlMs: 0, cacheScope: 'private' })
    expect(modern.tools.map((tool: { name: string }) => tool.name)).toEqual(legacy.tools.map((tool) => tool.name))
    for (const [index, tool] of legacy.tools.entries()) {
      const current = modern.tools[index]
      expect(current._meta, tool.name).toEqual(tool._meta)
      expect(current.annotations, tool.name).toEqual(tool.annotations)
      for (const field of ['inputSchema', 'outputSchema'] as const) {
        expect(Object.keys(current[field]?.properties ?? {}), tool.name).toEqual(
          Object.keys(tool[field]?.properties ?? {}),
        )
        expect(current[field]?.required, tool.name).toEqual(tool[field]?.required)
      }
    }
  } finally {
    await client.close()
    await server.close()
  }
})

it('validates reused tool schemas before calling the handler', async () => {
  const result = await invoke('tools/call', {
    name: 'take_repo_cards',
    arguments: { canvas_id: 'unreachable', agent_name: 'Tester', limit: 13 },
  })
  expect(result.isError).toBe(true)
  expect(result.content[0].text).toContain('limit')
})

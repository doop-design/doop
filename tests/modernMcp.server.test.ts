import { afterAll, beforeAll, expect, it } from 'vitest'
import { Client, sharedServer, type Server } from './harness.ts'

let server: Server
let secret: string
let profile: { id: string; name: string }
const version = '2026-07-28'

beforeAll(async () => {
  server = await sharedServer()
  const owner = await new Client(server).signUp('modern-mcp@test.dev', 'Modern')
  const { id, name } = await (await owner.get('/api/me')).json()
  profile = { id, name }
  secret = (await (await owner.post('/api/agent-keys', { name: 'modern' })).json()).secret
}, 70000)
afterAll(() => server?.stop())

function post(
  method: string,
  params: Record<string, unknown> = {},
  revision = version,
  header = revision,
  client?: unknown,
) {
  return fetch(server.base + '/mcp', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + secret,
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      'MCP-Protocol-Version': header,
      'Mcp-Method': method,
      ...(typeof params.name === 'string' && { 'Mcp-Name': params.name }),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'fresh',
      method,
      params: {
        ...params,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': revision,
          'io.modelcontextprotocol/clientCapabilities': {},
          ...(client !== undefined && { 'io.modelcontextprotocol/clientInfo': { name: client, version: '1' } }),
        },
      },
    }),
  })
}

async function request(method: string, params?: Record<string, unknown>) {
  const response = await post(method, params)
  expect(response.status, method).toBe(200)
  const message = await response.json()
  expect(message.error).toBeUndefined()
  expect(message).toMatchObject({ jsonrpc: '2.0', id: 'fresh', result: { resultType: 'complete' } })
  return message.result
}

it('accepts a direct call without discovery or initialization', async () => {
  const result = await request('tools/call', { name: 'get_profile', arguments: {} })
  expect(result.structuredContent).toEqual(profile)
  expect(JSON.parse(result.content[0].text)).toEqual(profile)
})

it('lists tools without initialization', async () => {
  const result = await request('tools/list')
  expect(result).toMatchObject({ ttlMs: 0, cacheScope: 'private' })
  expect(result.tools).toContainEqual(expect.objectContaining({ name: 'get_profile' }))
})

it('discovers the modern revision and registered capabilities', async () => {
  expect(await request('server/discover')).toMatchObject({
    supportedVersions: [version],
    capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false } },
    ttlMs: 0,
    cacheScope: 'private',
  })
})

it.each([
  ['2099-01-01', '2099-01-01', -32022],
  [version, '2025-11-25', -32020],
] as const)('rejects revision %s with header %s before dispatch', async (revision, header, code) => {
  const response = await post('tools/list', {}, revision, header)
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({ id: 'fresh', error: { code } })
})

it('scopes preview metadata to the client on the current request', async () => {
  for (const client of ['ChatGPT', undefined, '  ChatGPT  ', '   ']) {
    const response = await post('tools/list', {}, version, version, client)
    const { result } = await response.json()
    const tool = result.tools.find(({ name }: { name: string }) => name === 'get_frame_screenshot')
    expect(tool).toBeDefined()
    expect(Boolean(tool._meta?.['openai/outputTemplate'])).toBe(Boolean(client?.trim()))
  }
})

it('rejects a non-string client name as malformed metadata', async () => {
  const response = await post('tools/list', {}, version, version, 42)
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({ id: 'fresh', error: { code: -32602 } })
})

it('refuses subscriptions without opening a stream', async () => {
  const response = await post('subscriptions/listen', {
    notifications: { toolsListChanged: true, resourcesListChanged: true },
  })
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toContain('application/json')
  expect(await response.json()).toMatchObject({
    id: 'fresh',
    error: { code: -32603, message: 'Subscription limit reached' },
  })
})

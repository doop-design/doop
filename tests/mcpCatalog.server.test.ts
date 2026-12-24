import { afterAll, beforeAll, expect, it } from 'vitest'
import { Client, sharedServer, type Server } from './harness.ts'

let server: Server
beforeAll(async () => {
  server = await sharedServer()
}, 70000)
afterAll(() => server?.stop())

it('keeps concurrent list replies stateless and rechecks credentials before every hit', async () => {
  async function connect(name: string) {
    const owner = await new Client(server).signUp(`catalog-${name}@test.dev`, name)
    const { secret, id } = await (await owner.post('/api/agent-keys', { name: 'catalog' })).json()
    const post = (method: string, id: number, params?: object) =>
      fetch(server.base + '/mcp', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + secret,
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', method, id, params }),
      })
    const init = await post('initialize', 0, {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name, version: '1' },
    })
    expect((await init.json()).result.protocolVersion).toBe('2025-11-25')
    return { name, owner, id, post }
  }

  const clients = await Promise.all(['Plain', 'ChatGPT', 'Codex'].map(connect))
  async function check({ name, owner, id, post }: (typeof clients)[number]) {
    for (const requestId of [1, 2]) {
      const response = await post('tools/list', requestId, requestId === 1 ? undefined : {})
      expect(response.headers.get('mcp-session-id')).toBeNull()
      expect(response.headers.get('content-type')).toContain('application/json')
      const reply = await response.json()
      expect(reply.id).toBe(requestId)
      const screenshot = reply.result.tools.find((tool: { name: string }) => tool.name === 'get_frame_screenshot')
      expect(screenshot).toBeDefined()
      expect(Boolean(screenshot._meta?.['openai/outputTemplate'])).toBe(name === 'ChatGPT')
    }
    const call = await post('tools/call', 3, { name: 'get_profile', arguments: {} })
    expect((await call.json()).result.structuredContent.name).toBe(name)
    await owner.delete('/api/agent-keys/' + id)
    expect((await post('tools/list', 4, {})).status).toBe(401)
  }
  await Promise.all(clients.map(check))
})

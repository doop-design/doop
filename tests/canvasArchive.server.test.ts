import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, sharedServer, type Server } from './harness.ts'

let server: Server
let owner: Client
let member: Client
let canvasId: string
let agentKey: string

beforeAll(async () => {
  server = await sharedServer()
  owner = new Client(server)
  member = new Client(server)
  await owner.signUp('archive-owner@test.dev', 'Archive owner')
  await member.signUp('archive-member@test.dev', 'Archive member')
  const workspaceId = (await (await owner.post('/api/workspaces', { name: 'Archive test' })).json()).id
  await owner.post(`/api/workspaces/${workspaceId}/members`, { email: 'archive-member@test.dev' })
  canvasId = (await (await owner.post('/api/canvases', { name: 'Keep me', workspaceId })).json()).id
  agentKey = (await (await owner.post('/api/agent-keys', { name: 'archive-test' })).json()).secret
}, 70_000)

afterAll(() => server?.stop())

async function list(client: Client, archived = false): Promise<{ id: string; archivedAt?: number }[]> {
  return (await (await client.get(`/api/canvases${archived ? '?archived=1' : ''}`)).json()) as {
    id: string
    archivedAt?: number
  }[]
}

async function mcp(name: string, args: Record<string, unknown>) {
  const res = await fetch(`${server.base}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${agentKey}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  })
  const body = (await res.json()) as { result: { isError?: boolean; content: { text?: string }[] } }
  return { isError: !!body.result.isError, text: body.result.content.map((block) => block.text ?? '').join('\n') }
}

describe('canvas archiving', () => {
  it('hides a shared canvas from active REST and MCP lists while preserving its direct link', async () => {
    expect((await list(member)).some((c) => c.id === canvasId)).toBe(true)
    expect((await member.put(`/api/canvases/${canvasId}/archive`, { archived: true })).status).toBe(403)
    expect((await owner.put(`/api/canvases/${canvasId}/archive`, { archived: true })).status).toBe(200)
    const archivedAt = (await list(owner, true)).find((c) => c.id === canvasId)?.archivedAt
    expect((await owner.put(`/api/canvases/${canvasId}/archive`, { archived: true })).status).toBe(200)
    expect((await list(owner, true)).find((c) => c.id === canvasId)?.archivedAt).toBe(archivedAt)

    expect((await list(owner)).some((c) => c.id === canvasId)).toBe(false)
    expect((await list(member)).some((c) => c.id === canvasId)).toBe(false)
    expect((await list(member, true)).find((c) => c.id === canvasId)?.archivedAt).toEqual(expect.any(Number))
    expect((await member.get(`/api/canvases/${canvasId}`)).status).toBe(200)

    expect((await mcp('list_canvases', {})).text).not.toContain(canvasId)
    expect((await mcp('list_canvases', { archived: true })).text).toContain(canvasId)
    expect((await mcp('unarchive_canvas', { canvas_id: canvasId })).isError).toBe(false)
    expect((await list(member)).some((c) => c.id === canvasId)).toBe(true)
    expect((await list(owner, true)).some((c) => c.id === canvasId)).toBe(false)

    expect((await mcp('archive_canvas', { canvas_id: canvasId })).isError).toBe(false)
    expect((await list(owner)).some((c) => c.id === canvasId)).toBe(false)
    expect((await owner.put(`/api/canvases/${canvasId}/archive`, { archived: false })).status).toBe(200)
    expect((await list(owner)).some((c) => c.id === canvasId)).toBe(true)
  })
})

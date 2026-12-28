import express from 'express'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { expect, it, vi } from 'vitest'
import { handleMcpRequest } from '../server/mcp.ts'

const loaded = vi.hoisted(() => vi.fn())
vi.mock('@modelcontextprotocol/server', async (original) => {
  loaded()
  return original()
})

it('loads the modern SDK only when needed, including for a claim without a version header', async () => {
  const app = express()
  app.post('/mcp', express.json(), handleMcpRequest)
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo
    const ping = (meta: object, version?: string) =>
      fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(version && { 'MCP-Protocol-Version': version }),
        },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'ping', id: 1, params: { _meta: meta } }),
      })

    for (const revision of [undefined, '2025-11-25']) {
      expect(await (await ping({ progressToken: 1 }, revision)).json()).toMatchObject({ id: 1, result: {} })
    }
    expect(loaded).not.toHaveBeenCalled()

    const malformed = await ping({ 'io.modelcontextprotocol/protocolVersion': null })
    expect(malformed.status).toBe(400)
    expect(await malformed.json()).toMatchObject({ error: { code: -32602 } })
    expect(loaded).toHaveBeenCalledOnce()
    const missing = await ping({}, '2026-07-28')
    expect(missing.status).toBe(400)
    expect(await missing.json()).toMatchObject({ error: { code: -32602 } })
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

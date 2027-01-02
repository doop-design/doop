import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubEnv, unstubAllEnvs } from './envStub.ts'
import express from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { AntigravityCloudJob } from '../shared/antigravityCloud.ts'

const state = vi.hoisted(() => ({ allowed: true, banned: false }))
vi.mock('../server/accounts/auth.ts', () => ({ isBanned: async () => state.banned }))
vi.mock('../server/workspaces/access.ts', () => ({
  canEditCanvas: (user: string) => user === 'alice' && state.allowed,
}))
vi.mock('../server/canvas/store.ts', () => ({
  store: { getCanvas: (id: string) => ({ id }), load: async (id: string) => ({ id }) },
}))
vi.mock('../server/models/modelAccounts.ts', () => ({
  getAccounts: async () => [],
  withFreshToken: async (a: unknown) => a,
}))
vi.mock('../server/agents/imagePrefs.ts', () => ({
  getImagePref: async () => undefined,
}))
import { handleAntigravityCloudMcp } from '../server/models/routes/antigravityCloudMcp.ts'
import { antigravityCloudRuns } from '../server/models/antigravityCloudRuns.ts'
import { imageModelAvailability } from '../server/agents/imageGen.ts'

const servers: Server[] = []
afterEach(async () => {
  unstubAllEnvs()
  state.allowed = true
  state.banned = false
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections()
          server.close(() => resolve())
        }),
    ),
  )
})

async function listen(app: ReturnType<typeof express>) {
  const server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, '127.0.0.1', () => resolve(started))
  })
  servers.push(server)
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

describe('Antigravity cloud dispatch, scoped MCP, and image generation', () => {
  it('dispatches runs with model/effort, executes scoped MCP tools, revokes access, and serves Gemini images via Antigravity', async () => {
    const app = express()
    app.use(express.json())
    app.all('/antigravity-cloud/mcp/:id', (req, res, next) => {
      handleAntigravityCloudMcp(req, res).catch(next)
    })
    const origin = await listen(app)
    const execute = vi.fn(async () => ({
      type: 'tool_result' as const,
      tool_use_id: 'tool',
      content: [
        {
          type: 'image' as const,
          source: { type: 'base64' as const, media_type: 'image/png' as const, data: 'aW1hZ2U=' },
        },
      ],
    }))

    let workerError: unknown
    const worker = express()
    worker.use(express.json())
    worker.post('/runs', (req, res) => {
      void (async () => {
        expect(req.headers.authorization).toBe(`Bearer ${'w'.repeat(32)}`)
        const job: AntigravityCloudJob = req.body
        expect(job.model).toBe('gemini-helium')
        expect(job.effort).toBe('low')
        const endpoint = `${origin}/antigravity-cloud/mcp/${job.id}`
        const client = new Client({ name: 'antigravity-test', version: '1' })
        await client.connect(
          new StreamableHTTPClientTransport(new URL(endpoint), {
            requestInit: { headers: { Authorization: `Bearer ${job.token}` } },
          }),
        )
        try {
          expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['screenshot_frame'])
          const result = await client.callTool({ name: 'screenshot_frame', arguments: {} })
          expect(result.content).toEqual([{ type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' }])
          await expect(client.callTool({ name: 'run_shell_command', arguments: {} })).rejects.toThrow(
            'Run or tool unavailable',
          )
          await expect(
            antigravityCloudRuns.execute(job.id, job.token, 'screenshot_frame', {}, async () => false),
          ).rejects.toThrow('revoked')
          state.allowed = false
          expect(
            (await fetch(endpoint, { method: 'POST', headers: { Authorization: `Bearer ${job.token}` } })).status,
          ).toBe(403)
          state.allowed = true
          state.banned = true
          expect(
            (await fetch(endpoint, { method: 'POST', headers: { Authorization: `Bearer ${job.token}` } })).status,
          ).toBe(403)
          state.banned = false
          expect((await fetch(endpoint, { method: 'POST', headers: { Authorization: 'Bearer wrong' } })).status).toBe(
            403,
          )
        } finally {
          await client.close()
        }
        res.json({ success: true, text: 'Verified' })
      })().catch((error: unknown) => {
        workerError = error
        res.status(500).end()
      })
    })
    worker.post('/images', (req, res) => {
      expect(req.body).toEqual({ prompt: 'a paper airplane', aspect: 'square' })
      res.json({ ok: true, mime: 'image/jpeg', data: Buffer.from('img-bytes').toString('base64') })
    })

    const workerUrl = await listen(worker)
    const config = { url: workerUrl, token: 'w'.repeat(32) }
    stubEnv('DOOP_ANTIGRAVITY_WORKERS', JSON.stringify({ alice: config }))

    const result = await antigravityCloudRuns.start(
      'alice',
      config,
      {
        canvasId: 'canvas-a',
        prompt: 'Verify',
        system: 'Use tools',
        maxTurns: 4,
        tools: [{ name: 'screenshot_frame', input_schema: { type: 'object', properties: {} } }],
        execute,
      },
      { model: 'gemini-helium', effort: 'low' },
    )
    expect(workerError).toBeUndefined()
    expect(result).toEqual({ success: true, text: 'Verified' })
    expect(execute).toHaveBeenCalledOnce()

    const buf = await antigravityCloudRuns.generateImage(config, { prompt: 'a paper airplane', aspect: 'square' })
    expect(buf.toString()).toBe('img-bytes')

    const availability = await imageModelAvailability('alice')
    for (const id of ['gemini-nano-banana-3', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-image']) {
      expect(availability.find((m) => m.id === id)).toMatchObject({
        available: true,
        via: 'Antigravity',
      })
    }
  })
})

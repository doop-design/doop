import { mkdtemp, readFile, rm } from 'node:fs/promises'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { groupAcpModels, resolveAcpModelId } from '../shared/antigravityCloud.ts'
import {
  createAntigravityCloudWorker,
  isAllowedDoopTool,
  runAntigravityAcp,
} from '../server/models/antigravityCloudWorker.ts'

const REAL_ACP_MODELS = [
  { modelId: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
  { modelId: 'gemini-4-neon-xhigh', name: 'Gemini Neon (XHigh)' },
  { modelId: 'gemini-4-neon-medium', name: 'Gemini Neon (Medium)' },
  { modelId: 'gemini-4-neon-low', name: 'Gemini Neon (Low)' },
  { modelId: 'gemini-4-carbon-medium', name: 'Gemini Carbon (Medium)' },
  { modelId: 'gemini-4-carbon-high', name: 'Gemini Carbon (High)' },
  { modelId: 'gemini-4-carbon-low', name: 'Gemini Carbon (Low)' },
  { modelId: 'gemini-helium-high', name: 'Gemini Helium (High)' },
  { modelId: 'gemini-helium-xhigh', name: 'Gemini Helium (XHigh)' },
  { modelId: 'gemini-helium-medium', name: 'Gemini Helium (Medium)' },
  { modelId: 'gemini-helium-low', name: 'Gemini Helium (Low)' },
  { modelId: 'gemini-4-hydrogen-high', name: 'Gemini Hydrogen (High)' },
  { modelId: 'gemini-4-hydrogen-xhigh', name: 'Gemini Hydrogen (XHigh)' },
  { modelId: 'gemini-4-hydrogen-medium', name: 'Gemini Hydrogen (Medium)' },
  { modelId: 'gemini-4-hydrogen-low', name: 'Gemini Hydrogen (Low)' },
  { modelId: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
  { modelId: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)' },
  { modelId: 'claude-opus-5-5-low', name: 'Claude Opus 5.5 (Low)' },
  { modelId: 'claude-opus-5-5-medium', name: 'Claude Opus 5.5 (Medium)' },
  { modelId: 'claude-opus-5-5-high', name: 'Claude Opus 5.5 (High)' },
  { modelId: 'claude-sonnet-5-5-low', name: 'Claude Sonnet 5.5 (Low)' },
  { modelId: 'claude-sonnet-5-5-medium', name: 'Claude Sonnet 5.5 (Medium)' },
  { modelId: 'claude-sonnet-5-5-high', name: 'Claude Sonnet 5.5 (High)' },
]

const REAL_CONFIG_OPTIONS = [
  {
    id: 'model',
    currentValue: 'gemini-4-neon',
    options: [
      { value: 'gemini-4-neon', name: 'Gemini Neon' },
      { value: 'gemini-4-carbon', name: 'Gemini Carbon' },
      { value: 'gemini-helium', name: 'Gemini Helium' },
      { value: 'gemini-4-hydrogen', name: 'Gemini Hydrogen' },
      { value: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
      { value: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)' },
      { value: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
      { value: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
    ],
  },
]

const servers: Server[] = []
afterEach(async () => {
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

async function listen(app: ReturnType<typeof createAntigravityCloudWorker>['app']) {
  const server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, '127.0.0.1', () => resolve(started))
  })
  servers.push(server)
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

describe('ACP model grouping and resolution', () => {
  it('groups the 23 real agy ACP models into model+efforts entries', () => {
    const result = groupAcpModels(REAL_ACP_MODELS, REAL_CONFIG_OPTIONS)
    expect(result.defaultModel).toBe('gemini-4-neon')
    expect(result.models).toEqual([
      { id: 'gemini-4-neon', name: 'Gemini Neon', blurb: '', efforts: ['low', 'medium', 'high', 'xhigh'] },
      { id: 'gemini-4-carbon', name: 'Gemini Carbon', blurb: '', efforts: ['low', 'medium', 'high'] },
      { id: 'gemini-helium', name: 'Gemini Helium', blurb: '', efforts: ['low', 'medium', 'high', 'xhigh'] },
      { id: 'gemini-4-hydrogen', name: 'Gemini Hydrogen', blurb: '', efforts: ['low', 'medium', 'high', 'xhigh'] },
      { id: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)', blurb: '', efforts: [] },
      { id: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)', blurb: '', efforts: [] },
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', blurb: '', efforts: ['low', 'medium', 'high'] },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', blurb: '', efforts: ['low', 'medium', 'high'] },
    ])
  })

  it('resolves model id and effort back to concrete ACP modelIds', () => {
    const ids = REAL_ACP_MODELS.map((m) => m.modelId)
    expect(resolveAcpModelId(ids, 'gemini-4-neon', 'xhigh')).toBe('gemini-4-neon-xhigh')
    expect(resolveAcpModelId(ids, 'gemini-4-carbon')).toBe('gemini-4-carbon-high')
    expect(resolveAcpModelId(ids, 'gemini-pro-orchestrator-neon', 'high')).toBe('gemini-pro-orchestrator-neon')
    expect(resolveAcpModelId(ids, 'nonexistent')).toBeUndefined()
  })
})

describe('isAllowedDoopTool', () => {
  it('permits only Doop MCP calls and inert manage_task', () => {
    expect(isAllowedDoopTool('call_mcp_tool', { ServerName: 'doop', ToolName: 'create_frame' })).toBe(true)
    expect(isAllowedDoopTool('list_resources', { ServerName: 'doop' })).toBe(true)
    expect(isAllowedDoopTool('read_resource', { ServerName: 'doop', Uri: 'doop://canvas' })).toBe(true)
    expect(isAllowedDoopTool('manage_task', {})).toBe(true)
    expect(isAllowedDoopTool('call_mcp_tool', { ServerName: 'github', ToolName: 'push' })).toBe(false)
    expect(isAllowedDoopTool('list_resources', { ServerName: 'github' })).toBe(false)
    expect(isAllowedDoopTool('list_resources', {})).toBe(false)
    expect(isAllowedDoopTool('read_resource', { ServerName: 'github' })).toBe(false)
    expect(isAllowedDoopTool('read_resource', {})).toBe(false)
    expect(isAllowedDoopTool('run_command', { CommandLine: 'ls' })).toBe(false)
    expect(isAllowedDoopTool('read_file', { Path: '/etc/passwd' })).toBe(false)
    expect(isAllowedDoopTool('write_file', { Path: '/tmp/x' })).toBe(false)
  })
})

describe('createAntigravityCloudWorker HTTP server', () => {
  const token = 'a'.repeat(32)
  const validJob = {
    id: '11111111-1111-4111-8111-111111111111',
    token: 'b'.repeat(64),
    prompt: 'Design a card',
    system: 'Use doop tools',
    maxTurns: 10,
  }

  it('rejects short tokens and enforces auth, validation, models cache, and concurrency locks', async () => {
    expect(() => createAntigravityCloudWorker({ token: 'short', origin: 'http://127.0.0.1:4400' })).toThrow()

    let releaseRun!: () => void
    let releaseImg!: () => void
    let probes = 0

    const worker = createAntigravityCloudWorker({
      token,
      origin: 'http://127.0.0.1:4400',
      modelsProbe: async () => {
        probes += 1
        return {
          models: [{ id: 'gemini-4-neon', name: 'Gemini Neon', blurb: '', efforts: ['low', 'high'] }],
          defaultModel: 'gemini-4-neon',
          tier: 'Google AI Ultra',
        }
      },
      runner: async () => {
        await new Promise<void>((resolve) => {
          releaseRun = resolve
        })
        return { success: true, text: 'ok' }
      },
      imageRunner: async () => {
        await new Promise<void>((resolve) => {
          releaseImg = resolve
        })
        return { ok: true, mime: 'image/png', data: Buffer.from('png').toString('base64') }
      },
    })
    const url = await listen(worker.app)

    expect((await fetch(`${url}/healthz`)).status).toBe(200)
    expect((await fetch(`${url}/models`)).status).toBe(401)
    expect((await fetch(`${url}/models`, { headers: { Authorization: 'Bearer wrong' } })).status).toBe(401)

    const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const m1 = await fetch(`${url}/models`, { headers: auth })
    expect(m1.status).toBe(200)
    expect(await m1.json()).toMatchObject({ defaultModel: 'gemini-4-neon', tier: 'Google AI Ultra' })
    expect((await fetch(`${url}/models`, { headers: auth })).status).toBe(200)
    expect(probes).toBe(1)
    expect((await fetch(`${url}/models?refresh=1`, { headers: auth })).status).toBe(200)
    expect(probes).toBe(2)

    expect((await fetch(`${url}/runs`, { method: 'POST', headers: auth, body: JSON.stringify({}) })).status).toBe(400)

    const run1 = fetch(`${url}/runs`, { method: 'POST', headers: auth, body: JSON.stringify(validJob) })
    await new Promise((r) => setTimeout(r, 20))
    const run2 = await fetch(`${url}/runs`, { method: 'POST', headers: auth, body: JSON.stringify(validJob) })
    expect(run2.status).toBe(409)
    releaseRun()
    expect(await (await run1).json()).toEqual({ success: true, text: 'ok' })

    const img1 = fetch(`${url}/images`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ prompt: 'a circle', aspect: 'square' }),
    })
    await new Promise((r) => setTimeout(r, 20))
    const img2 = await fetch(`${url}/images`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ prompt: 'a square' }),
    })
    expect(img2.status).toBe(409)
    releaseImg()
    expect(await (await img1).json()).toMatchObject({ ok: true, mime: 'image/png' })
  })
})

const FAKE_ACP_SCRIPT = `
const fs = require('node:fs');
const readline = require('node:readline');
const cfg = JSON.parse(process.argv[1]);
if (cfg.cancelFile) {
  process.on('SIGTERM', () => setTimeout(() => process.exit(0), 100).unref());
}
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'session/cancel' && cfg.cancelFile) {
    fs.writeFileSync(cfg.cancelFile, 'cancelled');
    process.exit(0);
  }
  if (msg.id === 1) {
    send({ id: 1, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } } });
  } else if (msg.id === 2) {
    send({ id: 2, result: { sessionId: 'sess-1', models: { availableModels: [] } } });
  } else if (msg.id === 4) {
    if (cfg.mode === 'stop') {
      if (cfg.text) {
        send({ method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: cfg.text } } } });
      }
      send({ id: 4, result: { stopReason: cfg.stopReason } });
    } else if (cfg.mode === 'loop') {
      const emit = (i) => {
        const id = 't-' + i;
        send({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call', toolCallId: id, name: 'call_mcp_tool', args: { ServerName: 'doop' } } } });
        send({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed' } } });
      };
      emit(1);
      setTimeout(() => emit(2), 20);
      setTimeout(() => emit(3), 40);
      setTimeout(() => send({ id: 4, result: { stopReason: 'end_turn' } }), 80);
    } else if (cfg.mode === 'parallel_then_end') {
      send({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call', toolCallId: 'p-1', name: 'call_mcp_tool', args: { ServerName: 'doop' } } } });
      send({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call', toolCallId: 'p-2', name: 'call_mcp_tool', args: { ServerName: 'doop' } } } });
      send({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call_update', toolCallId: 'p-1', status: 'completed' } } });
      send({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call_update', toolCallId: 'p-2', status: 'completed' } } });
      send({ method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: 'All done' } } } });
      send({ id: 4, result: { stopReason: 'end_turn' } });
    } else if (cfg.mode === 'list_resources') {
      send({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call', toolCallId: 'r-1', name: 'list_resources', args: { ServerName: 'doop' } } } });
      send({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call_update', toolCallId: 'r-1', status: 'completed' } } });
      send({ method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { text: 'Checked resources' } } } });
      send({ id: 4, result: { stopReason: 'end_turn' } });
    }
  }
});
`

describe('runAntigravityAcp stopReason and maxTurns handling', () => {
  const baseJob = {
    id: '11111111-1111-4111-8111-111111111111',
    token: 'b'.repeat(64),
    prompt: 'Design a card',
    system: 'Use doop tools',
    maxTurns: 4,
  }

  const runFake = (cfg: Record<string, unknown>, maxTurns = 4) =>
    runAntigravityAcp({ ...baseJob, maxTurns }, 'http://127.0.0.1:4400', new AbortController().signal, {
      executable: process.execPath,
      args: ['-e', FAKE_ACP_SCRIPT, JSON.stringify(cfg)],
    })

  it('accepts only end_turn as success and preserves limitReached for max_turn_requests', async () => {
    expect(await runFake({ mode: 'stop', stopReason: 'end_turn', text: 'Completed' })).toEqual({
      success: true,
      text: 'Completed',
    })
    const refusal = await runFake({ mode: 'stop', stopReason: 'refusal' })
    expect(refusal.success).toBe(false)
    expect(refusal.limitReached).toBeUndefined()
    expect(refusal.text).toMatch(/refused/i)

    const maxTokens = await runFake({ mode: 'stop', stopReason: 'max_tokens' })
    expect(maxTokens.success).toBe(false)
    expect(maxTokens.limitReached).toBeUndefined()
    expect(maxTokens.text).toMatch(/token limit/i)

    const maxTurnRequests = await runFake({ mode: 'stop', stopReason: 'max_turn_requests' })
    expect(maxTurnRequests).toEqual({
      success: false,
      limitReached: true,
      text: 'Antigravity reached its turn limit.',
    })
  })

  it('stops a looping tool-calling session when turns reach maxTurns and sends session/cancel', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'doop-agy-cancel-'))
    const cancelFile = join(dir, 'cancelled')
    try {
      const result = await runFake({ mode: 'loop', cancelFile }, 2)
      expect(result).toEqual({
        success: false,
        limitReached: true,
        text: 'Antigravity reached its turn limit.',
      })
      await new Promise((r) => setTimeout(r, 30))
      expect(await readFile(cancelFile, 'utf8')).toBe('cancelled')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('counts parallel tool calls within a single turn and allows end_turn on the next turn', async () => {
    const result = await runFake({ mode: 'parallel_then_end' }, 2)
    expect(result).toEqual({ success: true, text: 'All done' })
  })

  it('allows Doop-scoped list_resources calls to complete cleanly', async () => {
    const result = await runFake({ mode: 'list_resources' }, 2)
    expect(result).toEqual({ success: true, text: 'Checked resources' })
  })
})

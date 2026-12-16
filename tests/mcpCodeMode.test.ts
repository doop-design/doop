import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { runInSandbox, type CallOutcome } from '../server/mcp/codeSandbox.ts'
import { buildMcpServer } from '../server/mcp.ts'
import { store } from '../server/store.ts'
import { stubEnv, unstubAllEnvs } from './envStub.ts'

/* access reads from the server's memory: there is no database here */
vi.mock('../server/accessReads.ts', () => import('./memoryAccess.ts'))
vi.mock('../server/db/persist.ts', () => ({
  readTasks: async () => ({ tasks: [], feedback: [] }),
  saveCanvas: () => {},
  saveCanvasAccess: () => {},
  saveFrame: () => {},
  saveActivity: () => {},
}))

describe('the code mode sandbox', () => {
  const echo = async (name: string, args: unknown): Promise<CallOutcome> =>
    name === 'fails' ? { ok: false, error: 'it broke' } : { ok: true, value: { name, args } }
  const sandbox = (code: string, limits = {}) =>
    runInSandbox(code, { tools: ['echo', 'fails'], call: echo, describe: () => ({ type: 'object' }), limits })

  it('awaits tool calls, runs them together and returns the value', async () => {
    const run = await sandbox(`
      const answers = await Promise.all([tools.echo({ n: 1 }), tools.echo({ n: 2 })])
      console.log('got', answers.length, { first: answers[0].args.n })
      return answers.map((answer) => answer.args.n)`)
    expect(run).toEqual({ ok: true, result: [1, 2], logs: ['got 2 {"first":1}'], calls: 2 })
  })

  it('throws a failed call into the script, which may catch it', async () => {
    const caught = await sandbox(`try { await tools.fails({}) } catch (error) { return [error.message, error.tool] }`)
    expect(caught.result).toEqual(['fails: it broke', 'fails'])
    const uncaught = await sandbox(`await tools.fails({})`)
    expect(uncaught.ok).toBe(false)
    expect(uncaught.error).toContain('fails: it broke')
  })

  it('reports syntax errors and thrown errors with their line', async () => {
    expect((await sandbox('return (')).error).toContain('SyntaxError')
    expect((await sandbox('\nthrow new Error("boom")')).error).toMatch(/Error: boom[\s\S]*code\.js:2/)
  })

  it('gives the script nothing of the host', async () => {
    const run = await sandbox(
      `return [typeof process, typeof require, typeof fetch, typeof setTimeout, typeof globalThis.__doop_call, Object.isFrozen(tools)]`,
    )
    expect(run.result).toEqual(['undefined', 'undefined', 'undefined', 'undefined', 'undefined', true])
  })

  it('stops a script that computes too long, outgrows its memory or waits too long', async () => {
    expect((await sandbox('while (true) {}', { cpuMs: 100 })).error).toMatch(/computed for/)
    expect(
      (await sandbox(`const a = []; while (true) a.push('x'.repeat(1000))`, { memoryBytes: 8e6, turnMs: 10_000 }))
        .error,
    ).toContain('out of memory')
    const slow = await runInSandbox('await tools.wait()', {
      tools: ['wait'],
      call: () => new Promise((resolve) => setTimeout(() => resolve({ ok: true, value: 1 }), 1000)),
      describe: () => undefined,
      limits: { wallMs: 50 },
    })
    expect(slow.error).toBe('the run took longer than 50ms and was stopped')
    /* a stopped run leaves the next one unharmed */
    expect((await sandbox('return 1')).result).toBe(1)
  })

  it('never holds the server’s event loop for long, even when the script catches the stop', async () => {
    /* QuickJS's interrupt cannot be caught, so a turn ends at turnMs whatever the script does */
    const started = Date.now()
    const run = await sandbox('for (;;) { try { while (true) {} } catch {} }')
    expect(run.error).toContain('without awaiting')
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('stops on cancel, while waiting on a tool or mid-loop', async () => {
    const waiting = new AbortController()
    const pendingRun = runInSandbox('await tools.wait()', {
      tools: ['wait'],
      call: () => new Promise((resolve) => setTimeout(() => resolve({ ok: true, value: 1 }), 2000)),
      describe: () => undefined,
      signal: waiting.signal,
    })
    setTimeout(() => waiting.abort(), 30)
    expect((await pendingRun).error).toBe('the run was cancelled')

    const looping = new AbortController()
    looping.abort()
    const run = await runInSandbox('while (true) {}', {
      tools: [],
      call: echo,
      describe: () => undefined,
      signal: looping.signal,
    })
    expect(run.error).toBe('the run was cancelled')
  })

  it('starts no queued call once the run has stopped', async () => {
    let started = 0
    const run = await runInSandbox('await Promise.all([1, 2, 3, 4, 5].map((n) => tools.edit({ n })))', {
      tools: ['edit'],
      call: async () => {
        started++
        await new Promise((resolve) => setTimeout(resolve, 150))
        return { ok: true, value: null }
      },
      describe: () => undefined,
      limits: { maxConcurrentCalls: 1, wallMs: 50 },
    })
    expect(run.error).toContain('took longer than')
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(started).toBe(1)
  })

  it('counts empty console lines against the budget', async () => {
    const run = await sandbox(`for (let i = 0; i < 5000; i++) console.log('')`, { maxLogChars: 100 })
    expect(run.logs.length).toBeLessThanOrEqual(101)
    expect(run.logs.at(-1)).toContain('console output cut')
  })

  it('caps tool calls, concurrency and console output', async () => {
    const capped = await sandbox('for (let i = 0; i < 5; i++) await tools.echo({ i })', { maxCalls: 3 })
    expect(capped.error).toContain('more than 3 tool calls')

    let running = 0
    let most = 0
    const counted = await runInSandbox(
      'await Promise.all([1, 2, 3, 4, 5, 6].map((n) => tools.slow({ n }))); return 1',
      {
        tools: ['slow'],
        call: async () => {
          most = Math.max(most, ++running)
          await new Promise((resolve) => setTimeout(resolve, 10))
          running--
          return { ok: true, value: null }
        },
        describe: () => undefined,
        limits: { maxConcurrentCalls: 2 },
      },
    )
    expect(counted.ok).toBe(true)
    expect(most).toBe(2)

    const chatty = await sandbox(`for (let i = 0; i < 100; i++) console.log('x'.repeat(10))`, { maxLogChars: 50 })
    expect(chatty.logs.at(-1)).toContain('cut at 50 characters')
  })
})

describe('run_code over MCP', () => {
  afterEach(() => unstubAllEnvs())

  async function connect(
    canvases: { id: string; ownerId: string; name: string }[],
    addTools?: (server: ReturnType<typeof buildMcpServer>) => void,
  ) {
    for (const canvas of canvases)
      store.canvases.set(canvas.id, {
        createdAt: 0,
        updatedAt: 0,
        pages: [{ id: 'main', name: 'Main' }],
        frames: [],
        ...canvas,
      } as never)
    const server = buildMcpServer('Test Owner', 'test-owner-id')
    addTools?.(server)
    const client = new Client({ name: 'code-mode-test', version: '1.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(b)
    await client.connect(a)
    const run = async (args: Record<string, unknown>) => {
      const result = await client.callTool({ name: 'run_code', arguments: { agent_name: 'Coder', ...args } })
      const [summary, ...rest] = result.content as { type: string; text?: string }[]
      return { result, summary: JSON.parse(summary!.text!) as Record<string, unknown>, rest }
    }
    const close = async () => {
      for (const canvas of canvases) store.canvases.delete(canvas.id)
      await client.close()
      await server.close()
    }
    return { client, run, close }
  }

  it('is listed with its inputs', async () => {
    const { client, close } = await connect([])
    try {
      const tool = (await client.listTools()).tools.find((entry) => entry.name === 'run_code')!
      expect(tool.annotations?.readOnlyHint).toBe(false)
      expect(Object.keys(tool.inputSchema.properties!)).toEqual(['code', 'canvas_id', 'agent_name'])
      expect(tool.inputSchema.required).toEqual(['code', 'agent_name'])
    } finally {
      await close()
    }
  })

  it('chains tools in one call, filling in canvas_id and agent_name', async () => {
    const { run, close } = await connect([{ id: 'code-chain', ownerId: 'test-owner-id', name: 'Draft' }])
    try {
      const { result, summary } = await run({
        canvas_id: 'code-chain',
        code: `
          await tools.create_canvas_page({ name: 'Mobile' })
          await tools.update_canvas({ name: 'Renamed' })
          const canvas = await tools.get_canvas({})
          return { name: canvas.name, pages: canvas.pages.map((page) => page.name) }`,
      })
      expect(result.isError).toBeFalsy()
      expect(summary).toMatchObject({ ok: true, calls: 3, result: { name: 'Renamed', pages: ['Main', 'Mobile'] } })
      expect(store.getCanvas('code-chain')!.name).toBe('Renamed')
    } finally {
      await close()
    }
  })

  it('checks each call against the tool’s own schema and access', async () => {
    const { run, close } = await connect([{ id: 'code-theirs', ownerId: 'someone-else', name: 'Not mine' }])
    try {
      const invalid = await run({ code: `return await tools.update_canvas({ canvas_id: 'code-theirs', name: 7 })` })
      expect(invalid.result.isError).toBe(true)
      expect(invalid.summary.error).toContain('update_canvas: invalid arguments')

      const refused = await run({
        code: `try { await tools.update_canvas({ canvas_id: 'code-theirs', name: 'Mine now' }) } catch (error) { return error.message }`,
      })
      expect(refused.summary.result).toContain('no canvas with id code-theirs')
      expect(store.getCanvas('code-theirs')!.name).toBe('Not mine')
    } finally {
      await close()
    }
  })

  it('cannot call itself and describes the tools it offers', async () => {
    const { run, close } = await connect([])
    try {
      const { summary } = await run({
        code: `return [typeof tools.run_code, typeof tools.get_canvas, describeTool('run_code'), Object.keys(describeTool('update_canvas').properties)]`,
      })
      expect(summary.result).toEqual(['undefined', 'function', null, expect.arrayContaining(['canvas_id', 'name'])])
    } finally {
      await close()
    }
  })

  it('attaches the files tools return, and says so to the script', async () => {
    const { run, close } = await connect([], (server) =>
      server.registerTool('fake_pdf', { inputSchema: {} }, async () => ({
        content: [
          {
            type: 'resource' as const,
            resource: { uri: 'doop://canvas/x/a.pdf', mimeType: 'application/pdf', blob: 'JVBERi0=' },
          },
          { type: 'text' as const, text: 'a.pdf (1 page) is attached' },
        ],
      })),
    )
    try {
      const { result, summary } = await run({ code: 'return await tools.fake_pdf({})' })
      expect(summary.result).toMatchObject({
        data: 'a.pdf (1 page) is attached',
        files: [{ uri: 'doop://canvas/x/a.pdf', mimeType: 'application/pdf' }],
      })
      expect(result.content).toContainEqual({
        type: 'resource',
        resource: { uri: 'doop://canvas/x/a.pdf', mimeType: 'application/pdf', blob: 'JVBERi0=' },
      })
    } finally {
      await close()
    }
  })

  it('never drops human feedback a call claimed, however many other notes came first', async () => {
    const { run, close } = await connect([], (server) => {
      server.registerTool('noisy', { inputSchema: { n: z.number() } }, async ({ n }) => ({
        content: [
          { type: 'text' as const, text: '{}' },
          { type: 'text' as const, text: `note ${n}` },
        ],
      }))
      server.registerTool('claims', { inputSchema: {} }, async () => ({
        content: [
          { type: 'text' as const, text: '{}' },
          {
            type: 'text' as const,
            text: 'HUMAN FEEDBACK — open request(s) on this canvas, now assigned to YOU:\n- Ana: bigger logo',
          },
        ],
      }))
    })
    try {
      const { rest } = await run({
        code: 'for (let n = 0; n < 20; n++) await tools.noisy({ n }); await tools.claims({})',
      })
      const texts = rest.map((block) => block.text ?? '')
      expect(texts[0]).toContain('Ana: bigger logo')
      expect(texts.some((text) => text.includes('more notes left out'))).toBe(true)
    } finally {
      await close()
    }
  })

  it('is left off the tool list when switched off', async () => {
    stubEnv('DOOP_MCP_CODE_MODE', 'false')
    const { client, close } = await connect([])
    try {
      expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain('run_code')
    } finally {
      await close()
    }
  })
})

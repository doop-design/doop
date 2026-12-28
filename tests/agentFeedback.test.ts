import { afterEach, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { listAgentFeedback, recordAgentFeedback } from '../server/agentFeedback.ts'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

vi.mock('../server/db/index.ts', async () => {
  const { migratedPglite } = await import('./support/pgliteSnapshot.ts')
  const { drizzle } = await import('drizzle-orm/pglite')
  const schema = await import('../server/db/schema.ts')
  return { db: drizzle(await migratedPglite(), { schema }) }
})

async function connectAs(userId: string) {
  const { buildMcpServer } = await import('../server/mcp.ts')
  const server = buildMcpServer('Test Owner', userId)
  const client = new Client({ name: 'feedback-test-client', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  await client.connect(a)
  return client
}

function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  const [first] = result.content as { type: string; text?: string }[]
  return first?.text ?? ''
}

it('stores what an MCP agent reports, with the account and client it came from', async () => {
  const client = await connectAs('user-report')
  const result = await client.callTool({
    name: 'report_issue',
    arguments: {
      category: 'tool_error',
      message: 'edit_frame_html said the find string was missing, but get_frame shows it verbatim',
      tool: 'edit_frame_html',
      agent_name: 'Claude',
    },
  })
  expect(result.isError).toBeFalsy()
  const { id } = JSON.parse(textOf(result)) as { id: string }

  const stored = (await listAgentFeedback()).reports.find((r) => r.id === id)
  expect(stored).toMatchObject({
    kind: 'issue',
    source: 'mcp',
    category: 'tool_error',
    tool: 'edit_frame_html',
    agentName: 'Claude',
    client: 'feedback-test-client',
    userId: 'user-report',
    canvasId: null,
  })
  await client.close()
})

it('stores ideas from share_feedback apart from issues', async () => {
  const client = await connectAs('user-idea')
  const result = await client.callTool({
    name: 'share_feedback',
    arguments: { category: 'idea', message: 'a batch edit_frame_html would save me a call per change' },
  })
  expect(result.isError).toBeFalsy()
  const { id } = JSON.parse(textOf(result)) as { id: string }
  expect((await listAgentFeedback()).reports.find((r) => r.id === id)).toMatchObject({
    kind: 'feedback',
    category: 'idea',
  })

  const wrongKind = await client.callTool({
    name: 'share_feedback',
    arguments: { category: 'tool_error', message: 'an issue category on the ideas tool' },
  })
  expect(wrongKind.isError).toBe(true)
  await client.close()
})

it.each([
  ['http://localhost:4300', "this instance's admins"],
  ['https://design.example.org', "this instance's admins"],
  ['https://staging.doop.design', "this instance's admins"],
  ['https://doop.design.example.org', "this instance's admins"],
  ['https://doop.design', 'the Doop team'],
  ['https://www.doop.design', 'the Doop team'],
  ['http://DOOP.design:8443', 'the Doop team'],
])('names the same feedback recipient in the guide, tools and receipts on %s', async (origin, recipient) => {
  // The guide and the resident tool descriptions are built at startup.
  vi.stubEnv('BETTER_AUTH_URL', origin)
  vi.resetModules()
  const client = await connectAs('user-feedback')
  try {
    const { resolveActor } = await import('../server/actions.ts')
    const { execTool, newRunState, RESIDENT_TOOLS } = await import('../server/resident.ts')
    const actor = resolveActor({ name: 'Doop Agent', kind: 'agent' })
    const { tools } = await client.listTools()
    const guide = await client.callTool({ name: 'get_guide', arguments: { topic: 'doop-instructions' } })
    expect(textOf(guide)).toContain(recipient)
    for (const name of ['report_issue', 'share_feedback']) {
      expect(tools.find((tool) => tool.name === name)?.description).toContain(recipient)
      expect(RESIDENT_TOOLS.find((tool) => tool.name === name)?.description).toContain(recipient)
      const input = { category: 'other', message: 'The ruler is hard to find' }
      const result = await client.callTool({ name, arguments: input })
      expect(result.isError).toBeFalsy()
      const { note } = JSON.parse(textOf(result)) as { note: string }
      expect(note).toContain(recipient)
      if (recipient === 'the Doop team') {
        expect(note).toBe('Thanks — the Doop team reads these. Carry on with your task.')
      } else {
        expect(note).toContain('Admin → Agent feedback')
        expect(note).not.toContain('Doop team')
      }
      const resident = await execTool(
        { type: 'tool_use', id: 'feedback', name, input },
        'local-canvas',
        actor,
        newRunState({ payerId: 'user-resident' }),
      )
      expect(resident.is_error).toBeUndefined()
      expect(resident.content).toBe(note)
    }
  } finally {
    await client.close()
  }
})

it('refuses a canvas the account cannot see', async () => {
  const client = await connectAs('user-stranger')
  const result = await client.callTool({
    name: 'report_issue',
    arguments: { category: 'bug', message: 'something broke', canvas_id: 'not-a-canvas' },
  })
  expect(result.isError).toBe(true)
  expect(textOf(result)).toContain('no canvas with id not-a-canvas')
  await client.close()
})

it('rejects an empty message and caps how often one account can report', async () => {
  expect(await recordAgentFeedback({ kind: 'issue', source: 'resident', category: 'other', message: '   ' })).toEqual({
    ok: false,
    error: 'message must not be empty',
  })
  const report = () =>
    recordAgentFeedback({ kind: 'feedback', source: 'mcp', category: 'bug', message: 'again', userId: 'user-looping' })
  for (let i = 0; i < 20; i++) expect((await report()).ok).toBe(true)
  const blocked = await report()
  expect(blocked.ok).toBe(false)
})

it('pages through older reports and searches all of them, not just the first page', async () => {
  for (let i = 0; i < 5; i++)
    await recordAgentFeedback({
      kind: 'issue',
      source: 'mcp',
      category: 'bug',
      message: `paged report ${i}`,
      userId: `user-paging-${i}`,
    })
  /* reports from the same millisecond order by id, so walk the pages rather than assume an order */
  const seen: string[] = []
  let before: { at: number; id: string } | undefined
  for (let pages = 0; pages < 5; pages++) {
    const page = await listAgentFeedback({ q: 'paged report', limit: 2, before })
    expect(page.counts).toEqual({ issue: 5, feedback: 0 })
    seen.push(...page.reports.map((r) => r.message))
    const last = page.reports.at(-1)
    if (!page.hasMore || !last) break
    before = { at: last.at, id: last.id }
  }
  expect([...seen].sort()).toEqual([0, 1, 2, 3, 4].map((i) => `paged report ${i}`))

  const oldest = await listAgentFeedback({ q: 'PAGED REPORT 0' })
  expect(oldest.reports.map((r) => r.message)).toEqual(['paged report 0'])
  expect((await listAgentFeedback({ q: 'paged report', kind: 'feedback' })).reports).toEqual([])
  expect((await listAgentFeedback({ q: '100%' })).reports).toEqual([])
})

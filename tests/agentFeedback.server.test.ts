import { afterAll, beforeAll, expect, it } from 'vitest'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { AdminAgentFeedbackPage } from '../shared/api/admin'
import { Client, startServer, type Server } from './harness.ts'

/* /mcp is stateless: initialize and every tool call are separate requests,
   each served by a fresh MCP server. The client's name has to survive that. */

let server: Server
let admin: Client
let member: Client
let agent: McpClient

beforeAll(async () => {
  server = await startServer({ ADMIN_EMAILS: 'feedback-admin@test.dev' })
  admin = await new Client(server).signUp('feedback-admin@test.dev', 'Feedback Admin')
  member = await new Client(server).signUp('feedback-member@test.dev', 'Feedback Member')
  const { secret } = await (await member.post('/api/agent-keys', { name: 'Feedback agent' })).json()
  agent = new McpClient({ name: 'http-feedback-client', version: '1.0.0' })
  await agent.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', server.base), {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    }),
  )
}, 60_000)

afterAll(async () => {
  await agent?.close()
  await server?.stop()
})

it('tells the agent where the report actually went, which on a local server is not the Doop team', async () => {
  const result = await agent.callTool({
    name: 'report_issue',
    arguments: { category: 'bug', message: 'save_decision rejected a 499-character decision as too long' },
  })
  const [first] = result.content as { text: string }[]
  const reply = JSON.parse(first!.text) as { note: string }
  expect(reply.note).toMatch(/Admin → Agent feedback/)
  expect(reply.note).toMatch(/It does not go to the Doop team/)
  expect(reply.note).not.toMatch(/the Doop team reads these/)
})

it('records the client named at initialize on a later tool call, and lists it for admins only', async () => {
  const result = await agent.callTool({
    name: 'share_feedback',
    arguments: { category: 'improvement', message: 'get_canvas could include frame thumbnails', agent_name: 'Tester' },
  })
  expect(result.isError).toBeFalsy()

  const page: AdminAgentFeedbackPage = await (await admin.get('/api/admin/agent-feedback')).json()
  expect(page.reports[0]).toMatchObject({
    kind: 'feedback',
    client: 'http-feedback-client',
    agentName: 'Tester',
    user: { email: 'feedback-member@test.dev' },
  })
  expect((await member.get('/api/admin/agent-feedback')).status).toBe(404)
})

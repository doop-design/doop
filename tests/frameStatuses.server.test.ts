import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import WebSocket from 'ws'
import {
  DEFAULT_FRAME_STATUSES,
  findFrameStatus,
  frameStatusOf,
  isApproved,
  parseFrameStatuses,
  type FrameStatus,
} from '../shared/frameStatuses.ts'
import { triggerMatchesStatus } from '../shared/automations.ts'
import type { Canvas, Frame, FrameApproval, ServerMessage, WorkspaceSummary } from '../shared/types'
import { Client, startServer, type Server } from './harness.ts'

const TEAM: FrameStatus[] = [
  { id: 'todo', name: 'Backlog', color: '#9c9b99', category: 'draft' },
  { id: 'wip', name: 'In progress', color: '#6366f1', category: 'draft' },
  { id: 'rev', name: 'Ready for review', color: '#d97706', category: 'review' },
  { id: 'ok', name: 'Approved', color: '#16a34a', category: 'approved' },
  { id: 'shipped', name: 'Implemented', color: '#0177d3', category: 'done' },
]

function record(extra: Partial<FrameApproval>): FrameApproval {
  return {
    status: 'ready_for_dev',
    approvedBy: 'Ada',
    approvedByUserId: 'u1',
    approvedAt: 1,
    approvedFrameUpdatedAt: 1,
    ...extra,
  }
}

describe('frame statuses (shared)', () => {
  it('reads legacy approvals by category', () => {
    expect(frameStatusOf(null, TEAM).id).toBe('todo')
    expect(frameStatusOf(record({ status: 'ready_for_dev' }), TEAM).id).toBe('ok')
    expect(frameStatusOf(record({ status: 'needs_review' }), TEAM).id).toBe('rev')
  })

  it('falls back to the first of its category when its own status is gone', () => {
    const gone = record({ statusId: 'deleted', category: 'done' })
    expect(frameStatusOf(gone, TEAM).id).toBe('shipped')
    expect(isApproved(gone)).toBe(true)
  })

  it('finds a status by id, name, category or legacy value', () => {
    expect(findFrameStatus(TEAM, 'shipped')?.name).toBe('Implemented')
    expect(findFrameStatus(TEAM, 'in PROGRESS')?.id).toBe('wip')
    expect(findFrameStatus(TEAM, 'review')?.id).toBe('rev')
    expect(findFrameStatus(TEAM, 'ready_for_dev')?.id).toBe('ok')
    expect(findFrameStatus(TEAM, 'draft')?.id).toBe('todo')
    expect(findFrameStatus(TEAM, 'nope')).toBeUndefined()
    for (const inherited of ['constructor', '__proto__', 'toString'])
      expect(findFrameStatus(TEAM, inherited)).toBeUndefined()
  })

  it('validates a workspace list and orders it by category', () => {
    expect(parseFrameStatuses([...TEAM].reverse())).toEqual(TEAM.slice(0, 2).reverse().concat(TEAM.slice(2)))
    expect(parseFrameStatuses(TEAM.filter((s) => s.category !== 'done'))).toBe('keep at least one done status')
    expect(parseFrameStatuses([...TEAM, { ...TEAM[0], id: 'other' }])).toMatch(/two statuses are called/)
    expect(parseFrameStatuses([...TEAM, { ...TEAM[0], name: 'Other' }])).toMatch(/share the id/)
    expect(parseFrameStatuses([{ ...TEAM[0], color: 'red' }, ...TEAM.slice(1)])).toMatch(/colour/)
    expect(parseFrameStatuses([{ ...TEAM[0], category: 'blocked' }, ...TEAM.slice(1)])).toMatch(/category/)
  })

  it('fires approval triggers on the approved category, or on the statuses named', () => {
    const trigger = { type: 'approval' as const, canvasId: 'c' }
    expect(triggerMatchesStatus(trigger, record({ statusId: 'ok', category: 'approved' }), TEAM)).toBe(true)
    expect(triggerMatchesStatus(trigger, record({ statusId: 'shipped', category: 'done' }), TEAM)).toBe(false)
    expect(triggerMatchesStatus(trigger, record({ status: 'ready_for_dev' }), TEAM)).toBe(true)
    const shipped = { ...trigger, statusIds: ['shipped'] }
    expect(triggerMatchesStatus(shipped, record({ statusId: 'shipped', category: 'done' }), TEAM)).toBe(true)
    expect(triggerMatchesStatus(shipped, record({ statusId: 'ok', category: 'approved' }), TEAM)).toBe(false)
    /* an edit that reopened a sign-off is not an entry into review */
    const review = { ...trigger, statusIds: ['rev'] }
    expect(
      triggerMatchesStatus(review, record({ status: 'needs_review', category: 'review', reopened: true }), TEAM),
    ).toBe(false)
    expect(triggerMatchesStatus(review, record({ statusId: 'rev', category: 'review' }), TEAM)).toBe(true)
  })
})

describe('frame statuses (server)', () => {
  let server: Server
  let owner: Client
  let member: Client
  let agent: McpClient
  let workspaceId: string
  let canvasId: string

  async function json<T>(res: Response): Promise<T> {
    expect(res.status, await res.clone().text()).toBeLessThan(300)
    return res.json() as Promise<T>
  }

  async function newFrame(name = 'Checkout'): Promise<Frame> {
    return json(await owner.post(`/api/canvases/${canvasId}/frames`, { name, html: `<h1>${name}</h1>` }))
  }

  async function setStatus(frame: Frame, statusId: string, client = owner): Promise<Response> {
    return client.put(`/api/frames/${frame.id}/approval`, { statusId, expectedUpdatedAt: frame.updatedAt })
  }

  async function callTool(name: string, args: Record<string, unknown>) {
    const result = await agent.callTool({ name, arguments: args })
    const content = result.content as { type: string; text?: string }[]
    const text = content.find((item) => item.type === 'text')!.text!
    return { isError: !!result.isError, text, data: result.isError ? undefined : JSON.parse(text) }
  }

  beforeAll(async () => {
    server = await startServer()
    owner = await new Client(server).signUp('statuses-owner@test.dev', 'Status Owner')
    member = await new Client(server).signUp('statuses-member@test.dev', 'Status Member')
    workspaceId = (await json<{ id: string }>(await owner.post('/api/workspaces', { name: 'Acme' }))).id
    await json(await owner.post(`/api/workspaces/${workspaceId}/members`, { email: 'statuses-member@test.dev' }))
    canvasId = (await json<{ id: string }>(await owner.post('/api/canvases', { name: 'App', workspaceId }))).id
    const { secret } = await json<{ secret: string }>(await owner.post('/api/agent-keys', { name: 'Statuses agent' }))
    agent = new McpClient({ name: 'statuses-test', version: '1.0.0' })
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

  it('starts on the defaults, for the workspace and its canvases', async () => {
    const summary = await json<WorkspaceSummary>(await owner.get(`/api/workspaces/${workspaceId}`))
    expect(summary.frameStatuses).toEqual(DEFAULT_FRAME_STATUSES)
    expect(summary.frameStatusesCustom).toBe(false)
    const canvas = await json<Canvas>(await owner.get(`/api/canvases/${canvasId}`))
    expect(canvas.frameStatuses).toEqual(DEFAULT_FRAME_STATUSES)
  })

  it('lets admins alone change them, refuses a broken list and tells open canvases', async () => {
    expect((await member.put(`/api/workspaces/${workspaceId}/frame-statuses`, { statuses: TEAM })).status).toBe(403)
    const refused = await owner.put(`/api/workspaces/${workspaceId}/frame-statuses`, { statuses: TEAM.slice(0, 4) })
    expect(refused.status).toBe(400)

    const ws = new WebSocket(`ws://localhost:${server.port}/ws`, { headers: { Cookie: owner.header() } })
    const messages: ServerMessage[] = []
    ws.on('message', (data) => messages.push(JSON.parse(String(data))))
    try {
      await new Promise<void>((resolve) => ws.once('open', resolve))
      ws.send(JSON.stringify({ type: 'join', canvasId, clientId: 'statuses', name: 'Status Owner', kind: 'user' }))
      await expect.poll(() => messages.some((m) => m.type === 'init')).toBe(true)
      const summary = await json<WorkspaceSummary>(
        await owner.put(`/api/workspaces/${workspaceId}/frame-statuses`, { statuses: TEAM }),
      )
      expect(summary.frameStatuses.map((s) => s.id)).toEqual(TEAM.map((s) => s.id))
      expect(summary.frameStatusesCustom).toBe(true)
      await expect
        .poll(() => messages.find((m) => m.type === 'frame-statuses'))
        .toEqual({ type: 'frame-statuses', statuses: TEAM })
    } finally {
      ws.close()
    }
    const canvas = await json<Canvas>(await owner.get(`/api/canvases/${canvasId}`))
    expect(canvas.frameStatuses).toEqual(TEAM)
  })

  it('moves a frame through the workflow and reopens a sign-off when the design changes', async () => {
    const frame = await newFrame()
    const wip = await json<Frame>(await setStatus(frame, 'wip'))
    expect(wip.approval).toMatchObject({
      statusId: 'wip',
      category: 'draft',
      status: 'draft',
      approvedBy: 'Status Owner',
    })
    const shipped = await json<Frame>(await setStatus(wip, 'shipped'))
    expect(shipped.approval).toMatchObject({ statusId: 'shipped', category: 'done', status: 'ready_for_dev' })
    expect((await setStatus(shipped, 'nope')).status).toBe(400)

    const edited = await json<Frame>(await owner.patch(`/api/frames/${frame.id}`, { html: '<h1>Changed</h1>' }))
    expect(edited.approval).toMatchObject({ category: 'review', status: 'needs_review', reopened: true })
    expect(edited.approval?.statusId).toBeUndefined()

    /* the first draft status clears the record, as moving to draft always did */
    const back = await json<Frame>(await setStatus(edited, 'todo'))
    expect(back.approval).toBeNull()
  })

  it('still reads the older ready_for_dev / draft toggle', async () => {
    const frame = await newFrame('Legacy')
    const res = await owner.put(`/api/frames/${frame.id}/approval`, {
      status: 'ready_for_dev',
      expectedUpdatedAt: frame.updatedAt,
    })
    expect((await json<Frame>(res)).approval).toMatchObject({ statusId: 'ok', category: 'approved' })
  })

  it('lets agents set a status by name and filter get_canvas by status', async () => {
    const frame = await newFrame('Agent screen')
    const set = await callTool('set_frame_approval', {
      frame_id: frame.id,
      status: 'implemented',
      agent_name: 'Claude',
    })
    expect(set.data).toMatchObject({ ok: true, status: 'Implemented', frame: { status: 'Implemented' } })
    expect(set.data.frame).toMatchObject({ statusCategory: 'done', approvalStatus: 'ready_for_dev' })

    const unknown = await callTool('set_frame_approval', {
      frame_id: frame.id,
      status: 'Blocked',
      agent_name: 'Claude',
    })
    expect(unknown.isError).toBe(true)
    expect(unknown.text).toContain('“In progress” (draft)')

    const canvas = await callTool('get_canvas', { canvas_id: canvasId, agent_name: 'Claude', status: 'done' })
    expect(canvas.data.frameStatuses).toEqual(TEAM.map(({ id, name, category }) => ({ id, name, category })))
    expect(canvas.data.frames.map((f: { id: string }) => f.id)).toEqual([frame.id])
    const byName = await callTool('get_canvas', { canvas_id: canvasId, agent_name: 'Claude', status: 'Implemented' })
    expect(byName.data.frames.map((f: { id: string }) => f.id)).toEqual([frame.id])
    expect((await callTool('get_canvas', { canvas_id: canvasId, status: 'Blocked' })).isError).toBe(true)

    /* a frame moved to a review status reads as needs_review to older agents, and the older filter finds it */
    const inReview = await newFrame('Review screen')
    await callTool('set_frame_approval', { frame_id: inReview.id, status: 'review', agent_name: 'Claude' })
    const older = await callTool('get_canvas', { canvas_id: canvasId, approval_status: 'needs_review' })
    expect(older.data.frames).toEqual([
      expect.objectContaining({ id: inReview.id, statusCategory: 'review', approvalStatus: 'needs_review' }),
    ])
  })

  it('goes back to the defaults, and frames in a status that is gone read as the first of its category', async () => {
    const frame = await newFrame('Kept')
    await json(await setStatus(frame, 'wip'))
    await json(await owner.put(`/api/workspaces/${workspaceId}/frame-statuses`, { statuses: null }))
    const canvas = await json<Canvas>(await owner.get(`/api/canvases/${canvasId}`))
    expect(canvas.frameStatuses).toEqual(DEFAULT_FRAME_STATUSES)
    const kept = canvas.frames.find((f) => f.id === frame.id)!
    expect(frameStatusOf(kept.approval, canvas.frameStatuses!).name).toBe('Draft')
  })
})

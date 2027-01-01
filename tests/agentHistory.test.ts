import { EventEmitter } from 'node:events'
import type { Request, Response } from 'express'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildMcpServer } from '../server/agents/mcp.ts'
import * as actions from '../server/canvas/actions.ts'
import { notifyTaskListChanged } from '../server/canvas/actions/tasks.ts'
import { store } from '../server/canvas/store.ts'
import * as authSchema from '../server/db/authSchema.ts'
import { db } from '../server/db/index.ts'
import * as persist from '../server/db/persist.ts'
import { canvases, tasks as tasksTable } from '../server/db/schema.ts'
import { transaction } from '../server/db/writes/journal.ts'
import { subscribe } from '../server/http/userEvents.ts'

vi.mock('../server/db/index.ts', async () => {
  const { migratedPglite } = await import('./support/pgliteSnapshot.ts')
  const { drizzle } = await import('drizzle-orm/pglite')
  const schema = await import('../server/db/schema.ts')
  return { db: drizzle(await migratedPglite(), { schema }) }
})

const OWNER_ID = 'history-owner'
const OTHER_ID = 'history-other'

function openStream(userId: string) {
  const req = Object.assign(new EventEmitter(), { user: { id: userId } })
  const chunks: string[] = []
  const res = {
    writeHead: () => res,
    write: (chunk: string) => {
      chunks.push(chunk)
      return true
    },
  }
  subscribe(req as unknown as Request, res as unknown as Response)
  return {
    chunks,
    close: () => req.emit('close'),
  }
}

async function seedUsers() {
  await db
    .insert(authSchema.user)
    .values([
      { id: OWNER_ID, name: 'Owner', email: 'owner@example.test', emailVerified: true },
      { id: OTHER_ID, name: 'Other', email: 'other@example.test', emailVerified: true },
    ])
    .onConflictDoNothing()
}

async function makeCanvas(name: string, ownerId: string) {
  return transaction(async () => store.createCanvas(name, ownerId))
}

async function insertTask(row: typeof tasksTable.$inferInsert) {
  await db.insert(tasksTable).values(row)
}

beforeEach(async () => {
  await db.delete(tasksTable)
  await db.delete(canvases)
  await seedUsers()
  actions.wire(
    () => {},
    () => {},
  )
})

describe('clear_agent_history MCP tool and guards', () => {
  it('deletes only finished and failed tasks for selected agents on editable canvases', async () => {
    const editable = await makeCanvas('Editable', OWNER_ID)
    const viewOnly = await makeCanvas('View only', OTHER_ID)
    await persist.saveMember(viewOnly.id, OWNER_ID, OTHER_ID, Date.now(), 'view')

    const now = Date.now()
    await insertTask({
      id: 'done-alpha',
      canvasId: editable.id,
      agentName: 'Alpha',
      color: '#111111',
      status: 'Done',
      startedAt: now - 4000,
      endedAt: now - 3000,
    })
    await insertTask({
      id: 'failed-alpha',
      canvasId: editable.id,
      agentName: 'Alpha',
      color: '#111111',
      status: 'Failed',
      startedAt: now - 3500,
      failedAt: now - 2500,
    })
    await insertTask({
      id: 'active-alpha',
      canvasId: editable.id,
      agentName: 'Alpha',
      color: '#111111',
      status: 'Working',
      startedAt: now - 1000,
    })
    await insertTask({
      id: 'done-beta',
      canvasId: editable.id,
      agentName: 'Beta',
      color: '#222222',
      status: 'Done',
      startedAt: now - 2000,
      endedAt: now - 1000,
    })
    await insertTask({
      id: 'view-only-done-alpha',
      canvasId: viewOnly.id,
      agentName: 'Alpha',
      color: '#111111',
      status: 'Done',
      startedAt: now - 5000,
      endedAt: now - 4000,
    })

    const server = buildMcpServer('Owner', OWNER_ID)
    const client = new Client({ name: 'agent-history-test', version: '1.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(b)
    await client.connect(a)
    const stream = openStream(OWNER_ID)
    try {
      const result = await client.callTool({
        name: 'clear_agent_history',
        arguments: { agent_names: ['Alpha'] },
      })
      const payload = JSON.parse((result.content as { type: string; text: string }[])[0]!.text) as {
        ok: boolean
        removed: number
        remainingAgents: string[]
      }
      expect(payload.ok).toBe(true)
      expect(payload.removed).toBe(2)
      expect(payload.remainingAgents.sort()).toEqual(['Alpha', 'Beta'])

      const editableIds = (await persist.readTasks(editable.id)).map((t) => t.id).sort()
      expect(editableIds).toEqual(['active-alpha', 'done-beta'])

      const viewOnlyIds = (await persist.readTasks(viewOnly.id)).map((t) => t.id)
      expect(viewOnlyIds).toEqual(['view-only-done-alpha'])

      expect(stream.chunks.some((chunk) => chunk.includes('"type":"canvases"'))).toBe(true)

      const denied = await client.callTool({
        name: 'clear_agent_history',
        arguments: { agent_names: ['Alpha'], canvas_id: viewOnly.id },
      })
      expect(denied.isError).toBe(true)
      expect((await persist.readTasks(viewOnly.id)).map((t) => t.id)).toEqual(['view-only-done-alpha'])
    } finally {
      stream.close()
      await client.close()
      await server.close()
    }
  })

  it('pushes a canvases user event when task status changes for a subscribed viewer', async () => {
    const canvas = await makeCanvas('Live Board', OWNER_ID)
    const viewerStream = openStream(OWNER_ID)
    const unrelatedStream = openStream(OTHER_ID)
    try {
      const agent = actions.resolveActor({ name: 'Builder', kind: 'agent', owner: 'Owner' })
      await actions.setAgentStatus(canvas.id, agent, 'Drawing header')
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(viewerStream.chunks.some((chunk) => chunk.includes('"type":"canvases"'))).toBe(true)
      expect(unrelatedStream.chunks.some((chunk) => chunk.includes('"type":"canvases"'))).toBe(false)

      viewerStream.chunks.length = 0
      notifyTaskListChanged(canvas.id)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(viewerStream.chunks.some((chunk) => chunk.includes('"type":"canvases"'))).toBe(true)
    } finally {
      viewerStream.close()
      unrelatedStream.close()
    }
  })
})

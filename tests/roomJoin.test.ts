import { afterEach, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import * as actions from '../server/actions.ts'
import { store } from '../server/store.ts'
import { broadcast } from '../server/realtime/broadcast.ts'
import { joinRoom } from '../server/realtime/join.ts'
import { connectionFor, leaveConnection } from '../server/realtime/rooms.ts'
import type { ServerMessage } from '../shared/types.ts'

vi.mock('../server/access.ts', () => ({
  canvasRole: async () => 'view',
  canvasAccessFor: async () => ({ role: 'view', approver: false }),
}))
vi.mock('../server/db/persist.ts', () => ({
  saveCanvas: () => {},
  readComments: async () => [],
  readTasks: async () => ({ tasks: [], feedback: [] }),
}))

afterEach(() => vi.restoreAllMocks())

function visitor() {
  const { id: canvasId } = store.createCanvas('Joining')
  const messages: ServerMessage[] = []
  const socket = {
    readyState: Number(WebSocket.OPEN),
    send: (data: string) => messages.push(JSON.parse(data) as ServerMessage),
    close: () => {
      socket.readyState = WebSocket.CLOSED
      leaveConnection(ws)
    },
  }
  const ws = socket as unknown as WebSocket
  const session = Promise.resolve({ user: { id: 'ada', name: 'Ada' }, session: {} }) as Parameters<typeof joinRoom>[2]
  const join = () =>
    joinRoom(ws, { type: 'join', canvasId, clientId: 'a', name: 'Ada', kind: 'user', composesFrames: true }, session)
  return { canvasId, ws, join, messages }
}

it('sends init before any room updates when a broadcast lands during the feedback read', async () => {
  const { canvasId, ws, join, messages } = visitor()
  const cursor = { type: 'cursor', clientId: 'b', x: 1, y: 2 } as const
  vi.spyOn(actions, 'feedback').mockImplementationOnce(async () => {
    await Promise.resolve()
    broadcast(canvasId, cursor)
    return []
  })
  await join()
  broadcast(canvasId, cursor)
  expect(messages.map((message) => message.type)).toEqual(['init', 'cursor'])
  ws.close()
})

it('never registers a socket that closes while its tasks are loading', async () => {
  const { ws, join, messages } = visitor()
  let registered = false
  vi.spyOn(actions, 'tasks').mockImplementationOnce(async () => {
    registered = !!connectionFor(ws)
    ws.close()
    return []
  })
  await join()
  expect(registered).toBe(false)
  expect(connectionFor(ws)).toBeUndefined()
  expect(messages).toEqual([])
})

it('joins with open pins, the newest resolved thread intact even over budget, and a cursor for the rest', async () => {
  const { canvasId, ws, join, messages } = visitor()
  const pin = { id: 'open', canvasId, at: 1, from: 'Ada', snippet: '', text: 'Review' }
  const resolved = { ...pin, id: 'resolved', at: 3, resolvedAt: 200 }
  actions.setComments(canvasId, [
    { ...pin, id: 'reply', parentId: pin.id, at: 110 },
    ...Array.from({ length: 100 }, (_, i) => ({ ...resolved, id: 'r' + i, parentId: resolved.id, at: 103 - i })),
    resolved,
    { ...resolved, id: 'older', at: 2 },
    pin,
  ])
  await join()
  const init = messages.find((m) => m.type === 'init')
  expect(init?.comments).toHaveLength(103)
  expect(init?.comments.map((c) => c.id)).toEqual(expect.arrayContaining(['open', 'reply', 'resolved']))
  expect(init?.olderComments).toBe('resolved')
  ws.close()
})

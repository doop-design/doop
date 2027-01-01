import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Actor } from '../shared/types.ts'

/* An agent that has not been heard from for a while leaves the room, and what it was working on ends. */
const reportError = vi.hoisted(() => vi.fn())
const broadcast = vi.hoisted(() => vi.fn())
vi.mock('../server/ops/errorReports.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../server/ops/errorReports.ts')>()),
  reportError,
}))
vi.mock('../server/realtime/broadcast.ts', () => ({ broadcast }))
vi.mock('../server/db/persist.ts', async () => (await import('./support/persistStandIn.ts')).persistStandIn())

const actions = await import('../server/canvas/actions.ts')
const persist = await import('../server/db/persist.ts')
const { waitForWrites } = await import('../server/db/writes/lifecycle.ts')
const { agentTouch, expireAgentPresence } = await import('../server/realtime/presence.ts')
const { store } = await import('../server/canvas/store.ts')

const vega: Actor = { name: 'Vega', kind: 'agent', color: '#111111' }
let canvasId: string

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  reportError.mockClear()
  broadcast.mockClear()
  actions.wire(() => {}, agentTouch)
  canvasId = store.createCanvas('Shop').id
  await actions.setAgentStatus(canvasId, vega, 'Drawing the header')
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const task = async () => (await persist.readTasks(canvasId))[0]!

const leave = () => expireAgentPresence(Date.now() + 5 * 60_000)

it('ends its task once Postgres takes it, after an outage of minutes', async () => {
  const change = vi.spyOn(persist, 'changeWork')
  for (let tries = 0; tries < 8; tries++) change.mockRejectedValueOnce(new Error('the database is shutting down'))
  leave()
  await vi.advanceTimersByTimeAsync(60_000)
  expect((await task()).endedAt).toBeUndefined()
  await vi.advanceTimersByTimeAsync(4 * 60_000)
  expect(await task()).toMatchObject({ endedAt: expect.any(Number) })
})

it('broadcasts agent:activity, model and explicit color on presence updates', () => {
  const custom = { name: 'Studio', kind: 'agent' as const, color: '#E8432E', model: 'Doop (claude-opus-4-6)' }
  agentTouch(canvasId, custom, 'f1', undefined, {
    activity: { kind: 'inspecting', frameId: 'f1', selector: '#hero', at: Date.now() },
  })
  expect(broadcast).toHaveBeenCalledWith(
    canvasId,
    expect.objectContaining({
      type: 'presence:join',
      presence: expect.objectContaining({
        name: 'Studio',
        color: '#E8432E',
        model: 'Doop (claude-opus-4-6)',
        activeFrameId: 'f1',
      }),
    }),
  )
  agentTouch(canvasId, custom, 'f1', undefined, {
    activity: { kind: 'editing', frameId: 'f1', selector: '#cta', at: Date.now() },
    model: 'Doop (claude-sonnet-4-5)',
  })
  expect(broadcast).toHaveBeenCalledWith(
    canvasId,
    expect.objectContaining({
      type: 'agent:activity',
      model: 'Doop (claude-sonnet-4-5)',
      activity: expect.objectContaining({ kind: 'editing', frameId: 'f1', selector: '#cta' }),
    }),
  )
  agentTouch(canvasId, custom, 'f1', undefined, {
    activity: { kind: 'streaming', frameId: 'f1', thought: 'Adding price tiers', at: Date.now() },
  })
  agentTouch(canvasId, custom, 'f1', undefined, {
    activity: { kind: 'streaming', frameId: 'f1', at: Date.now() },
  })
  expect(broadcast).toHaveBeenLastCalledWith(
    canvasId,
    expect.objectContaining({
      type: 'agent:activity',
      activity: expect.objectContaining({ kind: 'streaming', frameId: 'f1', thought: 'Adding price tiers' }),
    }),
  )
  agentTouch(canvasId, custom, 'f2', undefined, {
    activity: { kind: 'editing', frameId: 'f2', at: Date.now() },
  })
  expect(broadcast).toHaveBeenLastCalledWith(
    canvasId,
    expect.objectContaining({
      type: 'agent:activity',
      activity: expect.not.objectContaining({ thought: expect.anything() }),
    }),
  )
})

it('gives up on a task that cannot be ended within the hour, and says so', async () => {
  vi.spyOn(persist, 'changeWork').mockRejectedValue(new Error('the database is shutting down'))
  leave()
  await vi.advanceTimersByTimeAsync(2 * 60 * 60_000)
  await waitForWrites()
  expect(reportError).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'NotSaved' }), { where: 'presence.end' })
})

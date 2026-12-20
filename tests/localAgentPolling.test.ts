import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LocalAgentJob, LocalAgentResult } from '../shared/localAgent'

vi.mock('../src/lib/store', () => ({ useStore: {} }))
vi.mock('../src/lib/api', () => ({
  api: {
    localAgent: vi.fn(),
    cliAgents: vi.fn(),
    pollLocalAgent: vi.fn(),
    finishLocalAgent: vi.fn(),
  },
  ApiError: class extends Error {
    status: number
    constructor(status: number) {
      super()
      this.status = status
    }
  },
}))
import { api, ApiError } from '../src/lib/api'
import { startLocalAgent } from '../src/lib/localAgent'
import { subscribeUserEvents } from '../src/lib/userEvents'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

const job: LocalAgentJob = { id: 'one', token: 'token', model: 'default', prompt: 'Edit', system: '', maxTurns: 8 }
const done = { success: true, text: 'Done' }
const idle = { enabled: true, job: null }
const poll = vi.mocked(api.pollLocalAgent)
const finish = vi.mocked(api.finishLocalAgent)
const run = vi.fn<() => Promise<LocalAgentResult>>()

class Stream extends EventTarget {
  close = vi.fn()
  send(type: string) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type }) }))
  }
}

let stream: Stream
let stop: () => void
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('__DOOP_CLAUDE_CLI__', true)
  vi.stubGlobal('__TAURI__', {
    event: { listen: async () => () => {} },
    core: {
      invoke: async (command: string) => {
        if (command === 'claude_status') return { connected: true, enabled: true }
        if (command === 'claude_run') return run()
      },
    },
  })
  stream = new Stream()
  vi.stubGlobal(
    'EventSource',
    vi.fn(function () {
      return stream
    }),
  )
  vi.mocked(api.localAgent).mockResolvedValue({ enabled: true, model: 'default' })
  poll.mockResolvedValue(idle)
  run.mockResolvedValue(done)
  finish.mockResolvedValue({ ok: true })
})

afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('claims already queued work on startup and returns a fast result without a timer tick', async () => {
  poll.mockResolvedValueOnce({ enabled: true, job })
  stop = startLocalAgent('alice')
  await tick()
  expect(run).toHaveBeenCalledOnce()
  expect(finish).toHaveBeenCalledExactlyOnceWith(job.id, poll.mock.calls[0]![0], done)
  expect(poll).toHaveBeenCalledTimes(2)
})

it('wakes on a job ping and sends the result as soon as the shell finishes', async () => {
  const work = deferred<LocalAgentResult>()
  run.mockReturnValueOnce(work.promise)
  stop = startLocalAgent('alice')
  await tick()
  stream.send('canvases')
  expect(poll).toHaveBeenCalledOnce()
  poll.mockResolvedValueOnce({ enabled: true, job })
  stream.send('local-agent')
  await tick()
  expect(run).toHaveBeenCalledOnce()
  await tick(475)
  work.resolve(done)
  await tick()
  expect(finish).toHaveBeenCalledExactlyOnceWith(job.id, poll.mock.calls[0]![0], done)
})

it('coalesces wakeups during an idle poll without losing the job', async () => {
  const first = deferred<typeof idle>()
  poll.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ enabled: true, job })
  stop = startLocalAgent('alice')
  await tick()
  stream.send('local-agent')
  stream.send('local-agent')
  expect(poll).toHaveBeenCalledOnce()
  first.resolve(idle)
  await tick()
  expect(run).toHaveBeenCalledOnce()
  expect(finish).toHaveBeenCalledOnce()
  expect(poll).toHaveBeenCalledTimes(3)
})

it('serializes completion behind an in-flight heartbeat, even when the shell failed', async () => {
  const heartbeat = deferred<{ enabled: boolean; job: LocalAgentJob }>()
  const work = deferred<LocalAgentResult>()
  run.mockReturnValueOnce(work.promise)
  poll.mockResolvedValueOnce({ enabled: true, job }).mockReturnValueOnce(heartbeat.promise)
  stop = startLocalAgent('alice')
  await tick(3000)
  expect(poll).toHaveBeenCalledTimes(2)
  work.reject(new Error('failed'))
  await tick()
  expect(finish).not.toHaveBeenCalled()
  heartbeat.resolve({ enabled: true, job })
  await tick()
  expect(finish).toHaveBeenCalledExactlyOnceWith(job.id, poll.mock.calls[0]![0], {
    success: false,
    text: 'Error: failed',
  })
  expect(run).toHaveBeenCalledOnce()
})

it('falls back to the heartbeat, retries failed delivery, and drops an expired claim', async () => {
  vi.stubGlobal('EventSource', undefined)
  finish.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new ApiError(409, 'expired'))
  stop = startLocalAgent('alice')
  await tick()
  poll.mockResolvedValueOnce({ enabled: true, job })
  await tick(3000)
  expect(finish).toHaveBeenCalledOnce()
  await tick(6000)
  expect(finish).toHaveBeenCalledTimes(2)
  expect(run).toHaveBeenCalledOnce()
  expect(poll).toHaveBeenCalledTimes(4)
})

it('shares one stream with Home and catches up on reconnect without cross-triggering', async () => {
  const reload = vi.fn()
  const leaveHome = subscribeUserEvents('alice', 'canvases', reload)
  stop = startLocalAgent('alice')
  await tick()
  expect(EventSource).toHaveBeenCalledExactlyOnceWith('/api/me/events')
  stream.dispatchEvent(new Event('open'))
  await tick()
  expect(poll).toHaveBeenCalledTimes(2)
  expect(reload).toHaveBeenCalledOnce()
  stream.send('local-agent')
  await tick()
  expect(reload).toHaveBeenCalledOnce()
  leaveHome()
  expect(stream.close).not.toHaveBeenCalled()
  stream.send('canvases')
  expect(reload).toHaveBeenCalledOnce()
  expect(poll).toHaveBeenCalledTimes(3)
})

it('does not claim more work if sign-out happens during result delivery', async () => {
  const delivery = deferred<{ ok: boolean }>()
  finish.mockReturnValueOnce(delivery.promise)
  poll.mockResolvedValueOnce({ enabled: true, job })
  stop = startLocalAgent('alice')
  await tick()
  expect(finish).toHaveBeenCalledOnce()
  stop()
  stop = () => {}
  delivery.resolve({ ok: true })
  await tick()
  expect(poll).toHaveBeenCalledOnce()
})

it('closes the stream and discards a result after sign-out', async () => {
  const work = deferred<LocalAgentResult>()
  run.mockReturnValueOnce(work.promise)
  poll.mockResolvedValueOnce({ enabled: true, job })
  stop = startLocalAgent('alice')
  await tick()
  expect(run).toHaveBeenCalledOnce()
  stop()
  stop = () => {}
  expect(stream.close).toHaveBeenCalledOnce()
  work.resolve(done)
  stream.send('local-agent')
  await tick(3000)
  expect(finish).not.toHaveBeenCalled()
  expect(poll).toHaveBeenCalledOnce()
})

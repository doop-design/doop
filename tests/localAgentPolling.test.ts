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

const JOB: LocalAgentJob = { id: 'one', token: 'token', model: 'default', prompt: 'Edit', system: '', maxTurns: 8 }
const DONE = { success: true, text: 'Done' }
const IDLE = { enabled: true, job: null }
const poll = vi.mocked(api.pollLocalAgent)
const finish = vi.mocked(api.finishLocalAgent)
const run = vi.fn<() => Promise<LocalAgentResult>>()

class Stream extends EventTarget {
  readyState = 1
  fail() {
    this.readyState = 2
    this.dispatchEvent(new Event('error'))
  }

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
  Object.assign(EventSource, { CLOSED: 2 })
  vi.mocked(api.localAgent).mockResolvedValue({ enabled: true, model: 'default' })
  poll.mockResolvedValue(IDLE)
  run.mockResolvedValue(DONE)
  finish.mockResolvedValue({ ok: true })
})

afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('wakes on a job ping and sends the result as soon as the shell finishes', async () => {
  const work = deferred<LocalAgentResult>()
  run.mockReturnValueOnce(work.promise)
  stop = startLocalAgent('alice')
  await tick()
  stream.send('canvases')
  expect(poll).toHaveBeenCalledOnce()
  poll.mockResolvedValueOnce({ enabled: true, job: JOB })
  stream.send('local-agent')
  await tick()
  expect(run).toHaveBeenCalledOnce()
  work.resolve(DONE)
  await tick()
  expect(finish).toHaveBeenCalledExactlyOnceWith(JOB.id, poll.mock.calls[0]![0], DONE)
})

it('coalesces wakeups during an idle poll without losing the job', async () => {
  const first = deferred<typeof IDLE>()
  poll.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ enabled: true, job: JOB })
  stop = startLocalAgent('alice')
  await tick()
  stream.send('local-agent')
  stream.send('local-agent')
  expect(poll).toHaveBeenCalledOnce()
  first.resolve(IDLE)
  await tick()
  expect(run).toHaveBeenCalledOnce()
  expect(finish).toHaveBeenCalledOnce()
})

it('serializes completion behind an in-flight heartbeat, even when the shell failed', async () => {
  const heartbeat = deferred<{ enabled: boolean; job: LocalAgentJob }>()
  const work = deferred<LocalAgentResult>()
  run.mockReturnValueOnce(work.promise)
  poll.mockResolvedValueOnce({ enabled: true, job: JOB }).mockReturnValueOnce(heartbeat.promise)
  stop = startLocalAgent('alice')
  await tick(3000)
  expect(poll).toHaveBeenCalledTimes(2)
  work.reject(new Error('failed'))
  await tick()
  expect(finish).not.toHaveBeenCalled()
  heartbeat.resolve({ enabled: true, job: JOB })
  await tick()
  expect(finish).toHaveBeenCalledExactlyOnceWith(JOB.id, poll.mock.calls[0]![0], {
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
  poll.mockResolvedValueOnce({ enabled: true, job: JOB })
  await tick(3000)
  expect(finish).toHaveBeenCalledOnce()
  await tick(6000)
  expect(finish).toHaveBeenCalledTimes(2)
  expect(run).toHaveBeenCalledOnce()
})

it('reconnects Home and the relay together only after a terminal stream failure', async () => {
  const wake = vi.fn()
  const reload = vi.fn()
  stop = subscribeUserEvents('alice', 'local-agent', wake)
  stream.readyState = 0
  stream.dispatchEvent(new Event('error'))
  await tick(60_000)
  expect(EventSource).toHaveBeenCalledOnce()
  const dead = stream
  dead.fail()
  stream = new Stream()
  const leave = subscribeUserEvents('alice', 'canvases', reload)
  try {
    stream.dispatchEvent(new Event('open'))
    expect(wake).toHaveBeenCalledOnce()
    expect(reload).toHaveBeenCalledOnce()
    stream.send('canvases')
    dead.send('local-agent')
    expect(wake).toHaveBeenCalledOnce()
    expect(reload).toHaveBeenCalledTimes(2)
  } finally {
    leave()
  }
  stream.send('local-agent')
  stream.send('canvases')
  expect(wake).toHaveBeenCalledTimes(2)
  expect(reload).toHaveBeenCalledTimes(2)
  await tick(60_000)
  expect(EventSource).toHaveBeenCalledTimes(2)
})

it('retries a fatal stream failure while mounted and cancels recovery on sign-out', async () => {
  const wake = vi.fn()
  stop = subscribeUserEvents('alice', 'local-agent', wake)
  stream.fail()
  stream = new Stream()
  await tick(5000)
  expect(EventSource).toHaveBeenCalledTimes(2)
  stream.send('local-agent')
  expect(wake).toHaveBeenCalledOnce()
  stream.fail()
  stop()
  stop = () => {}
  await tick(60000)
  expect(EventSource).toHaveBeenCalledTimes(2)
})

it('does not claim more work if sign-out happens during result delivery', async () => {
  const delivery = deferred<{ ok: boolean }>()
  finish.mockReturnValueOnce(delivery.promise)
  poll.mockResolvedValueOnce({ enabled: true, job: JOB })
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
  poll.mockResolvedValueOnce({ enabled: true, job: JOB })
  stop = startLocalAgent('alice')
  await tick()
  expect(run).toHaveBeenCalledOnce()
  stop()
  stop = () => {}
  expect(stream.close).toHaveBeenCalledOnce()
  work.resolve(DONE)
  stream.send('local-agent')
  await tick(3000)
  expect(finish).not.toHaveBeenCalled()
  expect(poll).toHaveBeenCalledOnce()
})

it('does not advertise the previous account’s agents during the first poll after a switch', async () => {
  const first = deferred<{ enabled: boolean; connected: boolean; installed: boolean }>()
  const next = deferred<Awaited<ReturnType<typeof api.cliAgents>>>()
  vi.stubGlobal('__DOOP_CLI_AGENTS__', ['opencode'])
  vi.stubGlobal('__TAURI__', {
    event: { listen: async () => () => {} },
    core: {
      invoke: async (command: string, args?: { userId: string }) => {
        if (command === 'claude_status' || command === 'cli_agent_status')
          return args?.userId === 'alice' ? first.promise : { enabled: false, installed: true, connected: true }
      },
    },
  })
  const prefs = { opencode: { enabled: true, model: 'default', models: [], online: false } }
  vi.mocked(api.cliAgents).mockResolvedValueOnce(prefs).mockReturnValueOnce(next.promise)
  stop = startLocalAgent('alice')
  await tick()
  stop()
  stop = startLocalAgent('bob')
  await tick()
  first.resolve({ enabled: true, connected: true, installed: true })
  await tick()
  next.resolve(prefs)
  await tick()
  stream.send('local-agent')
  await tick(3000)
  expect(poll).not.toHaveBeenCalled()
})

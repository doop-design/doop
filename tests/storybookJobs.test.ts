import { afterEach, expect, it, vi } from 'vitest'
import type { StorybookRunResult } from '../shared/storybookSource.ts'
import { finishProgressTask } from '../server/actions.ts'
import { runStorybookImport } from '../server/storybook/importer.ts'
import {
  jobById,
  jobView,
  runningJobOn,
  startStorybookJob,
  StorybookBusyError,
  waitForJob,
} from '../server/storybook/jobs.ts'

const startTask = vi.hoisted(() => vi.fn(async () => ({ id: 'task' })))
vi.mock('../server/actions.ts', () => ({
  resolveActor: () => ({ name: 'Storybook Import', kind: 'agent', color: 'blue' }),
  startProgressTask: startTask,
  finishProgressTask: vi.fn(),
}))
vi.mock('../server/storybook/importer.ts', () => ({
  runStorybookImport: vi.fn(async () => result),
  summarize: () => '1 created',
}))

const result: StorybookRunResult = {
  at: 1,
  components: [{ title: 'Button', name: 'Button', outcome: 'created', notes: [] }],
  tokens: { created: [], updated: [], leftAlone: [] },
  fonts: { added: [], notes: [] },
}

function start(canvasId: string) {
  const user = { id: 'owner', name: 'Owner' }
  const actor = { name: 'Tester', kind: 'agent' as const, color: 'red' }
  return startStorybookJob(
    { canvasId, user, actor, url: 'https://example.com/', picks: [{ title: 'Button' }] },
    'Import',
  )
}

function holdStartup(canvasId: string) {
  let release!: () => void
  let reject!: (error: Error) => void
  startTask.mockReturnValueOnce(
    new Promise((resolve, fail) => {
      release = () => resolve({ id: 'held' })
      reject = fail
    }),
  )
  const starting = start(canvasId)
  const job = jobById(canvasId, runningJobOn(canvasId)!.id)!
  const poll = waitForJob(job, 1000).then((finished) => ({ finished, ...jobView(job) }))
  return { starting, job, poll, release, reject }
}

afterEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
})

it('keeps an early poll waiting through task creation and the import', async () => {
  let complete!: () => void
  vi.mocked(runStorybookImport).mockReturnValueOnce(
    new Promise((resolve) => {
      complete = () => resolve(result)
    }),
  )
  const { starting, job, poll, release } = holdStartup('held')
  expect.soft(await waitForJob(job, 0)).toBe(false)
  expect(runStorybookImport).not.toHaveBeenCalled()
  release()
  expect(await starting).toBe(job)
  expect(job.taskId).toBe('held')
  expect(await waitForJob(job, 0)).toBe(false)
  complete()
  expect(await poll).toMatchObject({ finished: true, state: 'done', result })
})

it('settles a failed start for its waiters and lets the same canvas retry', async () => {
  const { starting, job, poll, reject } = holdStartup('retry')
  await expect(start('retry')).rejects.toThrow(
    new StorybookBusyError(`a Storybook import is already running on this canvas (job ${job.id})`),
  )
  expect(jobById('other', job.id)).toBeUndefined()
  const other = await start('other')
  await other.finished
  expect(other.state).toBe('done')
  expect(runningJobOn('retry')).toBe(job)

  const failure = new Error('could not create task')
  reject(failure)
  await expect(starting).rejects.toBe(failure)
  expect.soft(await poll).toMatchObject({ finished: true, state: 'failed', error: failure.message })
  expect.soft(runningJobOn('retry')).toBeUndefined()
  expect(runStorybookImport).toHaveBeenCalledTimes(1)
  expect(finishProgressTask).toHaveBeenCalledTimes(1)
  const retry = await start('retry')
  await retry.finished
  expect(retry.id).not.toBe(job.id)
  expect(jobView(retry)).toMatchObject({ state: 'done', result })
})

it('keeps a completed import available for 30 minutes on its own canvas', async () => {
  vi.useFakeTimers()
  const job = await start('normal')
  expect(await waitForJob(job, 1000)).toBe(true)
  expect(jobView(job)).toMatchObject({ state: 'done', result })
  expect(finishProgressTask).toHaveBeenCalledWith('normal', 'task', { status: '1 created', failed: false })
  vi.advanceTimersByTime(30 * 60_000 - 1)
  expect(jobById('normal', job.id)).toBe(job)
  expect(jobById('other', job.id)).toBeUndefined()
  vi.advanceTimersByTime(1)
  expect(jobById('normal', job.id)).toBeUndefined()
})

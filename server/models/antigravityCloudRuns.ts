import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { Agent, fetch } from 'undici'
import {
  ANTIGRAVITY_CLOUD_TIMEOUT_MS,
  ANTIGRAVITY_IMAGE_TIMEOUT_MS,
  ANTIGRAVITY_MODELS_TIMEOUT_MS,
  DEFAULT_ANTIGRAVITY_MODELS,
  antigravityCloudResultSchema,
  antigravityImageResponseSchema,
  antigravityModelsResponseSchema,
  httpOrigin,
  type AntigravityImageRequest,
  type AntigravityModelsResponse,
} from '../../shared/antigravityCloud.ts'
export function matchesSecret(actual: string, expected: string): boolean {
  const a = Buffer.from(actual)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}
import type { LocalHarnessRequest } from './localAgentRuns.ts'

const workerSchema = z.object({ url: z.string().transform(httpOrigin), token: z.string().min(32) })
export type AntigravityCloudWorker = z.infer<typeof workerSchema>

const MODELS_CACHE_MS = 2 * 60_000

/** Operator-configured per-user Antigravity ACP sidecar routing. Never accept worker URLs from browsers. */
export function antigravityCloudWorkerFor(userId: string): AntigravityCloudWorker | undefined {
  /* read raw rather than through server/env.ts so worker images don't validate the full server env */
  // eslint-disable-next-line eslint-js/no-restricted-syntax
  const raw = process.env.DOOP_ANTIGRAVITY_WORKERS
  if (!raw) return undefined
  try {
    const workers = z.record(z.string(), workerSchema).parse(JSON.parse(raw))
    const entries = Object.values(workers)
    if (
      new Set(entries.map((worker) => worker.url)).size !== entries.length ||
      new Set(entries.map((worker) => worker.token)).size !== entries.length
    ) {
      throw new Error('Each user needs a distinct worker and secret')
    }
    return Object.hasOwn(workers, userId) ? workers[userId] : undefined
  } catch {
    // Parsing errors can contain supplied worker secrets.
    throw new Error('Invalid DOOP_ANTIGRAVITY_WORKERS configuration')
  }
}

interface Run {
  userId: string
  token: string
  request: LocalHarnessRequest
  expiresAt: number
  active: boolean
  tail: Promise<unknown>
}

class AntigravityCloudRuns {
  private runs = new Map<string, Run>()
  private modelCache = new Map<string, { at: number; value: AntigravityModelsResponse }>()

  authorized(id: string, token: string): Run | undefined {
    const run = this.runs.get(id)
    return run?.active && run.expiresAt > Date.now() && matchesSecret(token, run.token) ? run : undefined
  }

  async fetchModels(worker: AntigravityCloudWorker): Promise<AntigravityModelsResponse> {
    const cached = this.modelCache.get(worker.url)
    if (cached && Date.now() - cached.at < MODELS_CACHE_MS) return cached.value
    try {
      const response = await fetch(`${worker.url}/models`, {
        method: 'GET',
        redirect: 'error',
        headers: { Authorization: `Bearer ${worker.token}` },
        signal: AbortSignal.timeout(ANTIGRAVITY_MODELS_TIMEOUT_MS),
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error(`HTTP ${response.status}`)
      }
      const parsed = antigravityModelsResponseSchema.parse(await response.json())
      if (parsed.models.length > 0) {
        this.modelCache.set(worker.url, { at: Date.now(), value: parsed })
        return parsed
      }
    } catch {
      /* Fall back to the curated lineup while the sidecar is offline or signing in. */
    }
    return { models: DEFAULT_ANTIGRAVITY_MODELS, defaultModel: DEFAULT_ANTIGRAVITY_MODELS[0]!.id }
  }

  async generateImage(worker: AntigravityCloudWorker, req: AntigravityImageRequest): Promise<Buffer> {
    const dispatcher = new Agent({
      headersTimeout: ANTIGRAVITY_IMAGE_TIMEOUT_MS,
      bodyTimeout: ANTIGRAVITY_IMAGE_TIMEOUT_MS,
    })
    try {
      const response = await fetch(`${worker.url}/images`, {
        dispatcher,
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: `Bearer ${worker.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
        signal: AbortSignal.timeout(ANTIGRAVITY_IMAGE_TIMEOUT_MS),
      })
      const body = (await response.json().catch(() => null)) as { error?: string } | null
      if (!response.ok) {
        throw new Error(body?.error || `Antigravity image worker answered ${response.status}`)
      }
      const parsed = antigravityImageResponseSchema.parse(body)
      return Buffer.from(parsed.data, 'base64')
    } finally {
      await dispatcher.close()
    }
  }

  async start(
    userId: string,
    worker: AntigravityCloudWorker,
    request: LocalHarnessRequest,
    options: { model?: string; effort?: string } = {},
  ) {
    const id = randomUUID()
    const run: Run = {
      userId,
      request,
      token: randomBytes(32).toString('hex'),
      expiresAt: Date.now() + ANTIGRAVITY_CLOUD_TIMEOUT_MS,
      active: true,
      tail: Promise.resolve(),
    }
    this.runs.set(id, run)
    const dispatcher = new Agent({
      headersTimeout: ANTIGRAVITY_CLOUD_TIMEOUT_MS,
      bodyTimeout: ANTIGRAVITY_CLOUD_TIMEOUT_MS,
    })
    try {
      const response = await fetch(`${worker.url}/runs`, {
        dispatcher,
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: `Bearer ${worker.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          token: run.token,
          prompt: request.prompt,
          system: request.system,
          maxTurns: request.maxTurns,
          ...(options.model ? { model: options.model } : {}),
          ...(options.effort ? { effort: options.effort } : {}),
        }),
        signal: AbortSignal.any([
          AbortSignal.timeout(ANTIGRAVITY_CLOUD_TIMEOUT_MS),
          ...(request.signal ? [request.signal] : []),
        ]),
      })
      if (!response.ok) {
        await response.body?.cancel()
        return {
          success: false,
          text:
            response.status === 409
              ? 'Antigravity cloud worker is busy. Retry the task.'
              : 'Antigravity cloud worker is unavailable. Check the sidecar container and Google sign-in.',
          fromDoop: true,
        }
      }
      return antigravityCloudResultSchema.parse(await response.json())
    } catch {
      return {
        success: false,
        text: 'Antigravity cloud run failed or timed out. Check the worker before retrying; earlier canvas edits may already have completed.',
        fromDoop: true,
      }
    } finally {
      run.active = false
      await run.tail
      this.runs.delete(id)
      await dispatcher.close()
    }
  }

  async startWithRunner(
    userId: string,
    request: LocalHarnessRequest,
    runFn: (
      job: { id: string; token: string },
      signal: AbortSignal,
    ) => Promise<{ success: boolean; text: string; limitReached?: boolean }>,
  ) {
    const id = randomUUID()
    const run: Run = {
      userId,
      request,
      token: randomBytes(32).toString('hex'),
      expiresAt: Date.now() + ANTIGRAVITY_CLOUD_TIMEOUT_MS,
      active: true,
      tail: Promise.resolve(),
    }
    this.runs.set(id, run)
    const signal = AbortSignal.any([
      AbortSignal.timeout(ANTIGRAVITY_CLOUD_TIMEOUT_MS),
      ...(request.signal ? [request.signal] : []),
    ])
    try {
      return await runFn({ id, token: run.token }, signal)
    } catch {
      return {
        success: false,
        text: 'Antigravity run failed or timed out. Check your connection before retrying; earlier canvas edits may already have completed.',
        fromDoop: true,
      }
    } finally {
      run.active = false
      await run.tail
      this.runs.delete(id)
    }
  }

  async execute(
    id: string,
    token: string,
    name: string,
    input: Record<string, unknown>,
    canExecute: () => Promise<boolean>,
  ) {
    const run = this.authorized(id, token)
    if (!run || !run.request.tools.some((tool) => tool.name === name)) throw new Error('Run or tool unavailable')
    const result = run.tail.then(async () => {
      if (!this.authorized(id, token) || !(await canExecute())) throw new Error('Run access revoked')
      return run.request.execute({ type: 'tool_use', id: randomUUID(), name, input })
    })
    run.tail = result.catch(() => {})
    return result
  }
}

export const antigravityCloudRuns = new AntigravityCloudRuns()

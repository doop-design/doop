import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  ANTIGRAVITY_MODELS_TIMEOUT_MS,
  DEFAULT_ANTIGRAVITY_MODELS,
  type AntigravityImageRequest,
  type AntigravityModelsResponse,
} from '../../shared/antigravityCloud.ts'
import type { AntigravityCloudStatus } from '../../shared/api/modelAccounts.ts'
import { env } from '../env.ts'
import { antigravityCloudRuns, antigravityCloudWorkerFor, type AntigravityCloudWorker } from './antigravityCloudRuns.ts'
import {
  isAntigravityCliInstalled,
  logoutAntigravityCli,
  probeAntigravityModels,
  runAntigravityAcp,
  runAntigravityImageGen,
  startAntigravityCliLogin,
  type PendingCliLogin,
} from './antigravityCloudWorker.ts'
import type { LocalHarnessRequest } from './localAgentRuns.ts'

const MODELS_CACHE_MS = 2 * 60_000
const MODEL_ID_RE = /^[a-zA-Z0-9._:/-]{1,120}$/
const EFFORT_ID_RE = /^[a-z][a-z0-9_-]{0,19}$/

const stateSchema = z.object({
  enabled: z.boolean(),
  model: z.string().min(1).max(120).optional(),
  effort: z.string().min(1).max(20).optional(),
  tier: z.string().max(120).optional(),
  connectedAt: z.number(),
})
type EmbeddedState = z.infer<typeof stateSchema>

type ResolvedAccount =
  | { mode: 'embedded'; userId: string; userDir: string; homeDir: string; state: EmbeddedState }
  | { mode: 'sidecar'; userId: string; worker: AntigravityCloudWorker; state: EmbeddedState }

const pendingLogins = new Map<string, PendingCliLogin>()
const modelCache = new Map<string, { at: number; value: AntigravityModelsResponse }>()
const activeRuns = new Map<string, AbortController>()
const activeImages = new Map<string, AbortController>()

function dataRoot(): string {
  return env.DOOP_ANTIGRAVITY_DATA_DIR || join(process.cwd(), 'data', 'antigravity')
}

function userDirFor(userId: string): string {
  const hash = createHash('sha256').update(userId).digest('hex').slice(0, 32)
  return join(dataRoot(), hash)
}

function userHomeFor(userId: string): string {
  return join(userDirFor(userId), 'home')
}

function statePathFor(userId: string): string {
  return join(userDirFor(userId), 'state.json')
}

function cliCommand() {
  return { executable: env.AGY_BIN || 'agy', args: [] as string[] }
}

function localOrigin(): string {
  const rawHost = env.HOST?.trim() ?? ''
  const host = !rawHost || rawHost === '0.0.0.0' || rawHost === '::' ? '127.0.0.1' : rawHost
  return `http://${host}:${env.PORT}`
}

function pickDefaultModel(catalog: AntigravityModelsResponse): { model?: string; effort?: string } {
  const model = catalog.defaultModel ?? catalog.models[0]?.id
  const efforts = catalog.models.find((entry) => entry.id === model)?.efforts
  const effort = efforts?.includes('high') ? 'high' : efforts?.[0]
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
}

function fallbackCatalog(): AntigravityModelsResponse {
  return { models: DEFAULT_ANTIGRAVITY_MODELS, defaultModel: DEFAULT_ANTIGRAVITY_MODELS[0]!.id }
}

async function readEmbeddedState(userId: string): Promise<EmbeddedState | undefined> {
  const homeDir = userHomeFor(userId)
  const [raw, gemini] = await Promise.all([
    readFile(statePathFor(userId), 'utf8').catch(() => undefined),
    stat(join(homeDir, '.gemini')).catch(() => undefined),
  ])
  if (!raw || !gemini?.isDirectory()) return undefined
  try {
    return stateSchema.parse(JSON.parse(raw))
  } catch {
    return undefined
  }
}

async function writeEmbeddedState(userId: string, state: EmbeddedState): Promise<void> {
  const dir = userDirFor(userId)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await writeFile(statePathFor(userId), JSON.stringify(state), { mode: 0o600 })
}

async function resolveAntigravityFor(userId: string): Promise<ResolvedAccount | undefined> {
  const embedded = await readEmbeddedState(userId)
  if (embedded) {
    return {
      mode: 'embedded',
      userId,
      userDir: userDirFor(userId),
      homeDir: userHomeFor(userId),
      state: embedded,
    }
  }
  const worker = antigravityCloudWorkerFor(userId)
  if (worker) {
    return {
      mode: 'sidecar',
      userId,
      worker,
      state: { enabled: true, connectedAt: 0 },
    }
  }
  return undefined
}

/** Whether browser-based Google sign-in via the embedded `agy` CLI is available on this server. */
export function antigravityConnectEnabled(): boolean {
  return !env.ANTIGRAVITY_CONNECT_DISABLED && isAntigravityCliInstalled(cliCommand())
}

/** Whether the user has an active Antigravity connection (embedded or legacy sidecar). */
export async function antigravityEnabledFor(userId: string): Promise<boolean> {
  const resolved = await resolveAntigravityFor(userId)
  return Boolean(resolved?.state.enabled)
}

export async function fetchAntigravityModelsFor(
  userId: string,
  refresh = false,
): Promise<AntigravityModelsResponse | undefined> {
  const resolved = await resolveAntigravityFor(userId)
  if (!resolved) return undefined
  if (resolved.mode === 'sidecar') return antigravityCloudRuns.fetchModels(resolved.worker)

  const cached = modelCache.get(userId)
  if (!refresh && cached && Date.now() - cached.at < MODELS_CACHE_MS) return cached.value
  try {
    const probed = await probeAntigravityModels(
      AbortSignal.timeout(ANTIGRAVITY_MODELS_TIMEOUT_MS),
      cliCommand(),
      resolved.homeDir,
    )
    if (probed.models.length > 0) {
      modelCache.set(userId, { at: Date.now(), value: probed })
      if (probed.tier && probed.tier !== resolved.state.tier) {
        await writeEmbeddedState(userId, { ...resolved.state, tier: probed.tier }).catch(() => {})
      }
      return probed
    }
  } catch {
    /* Fall back to cached or curated lineup when probing fails temporarily. */
  }
  return cached?.value ?? fallbackCatalog()
}

export async function antigravityStatusFor(userId: string): Promise<AntigravityCloudStatus | undefined> {
  const resolved = await resolveAntigravityFor(userId)
  if (!resolved) return undefined

  if (resolved.mode === 'sidecar') {
    const catalog = await antigravityCloudRuns.fetchModels(resolved.worker)
    const defaults = pickDefaultModel(catalog)
    const defaultName = catalog.models.find((entry) => entry.id === defaults.model)?.name ?? defaults.model
    return {
      enabled: true,
      managed: true,
      ...(catalog.tier ? { tier: catalog.tier } : {}),
      ...(defaultName ? { defaultModel: defaultName } : {}),
      models: catalog.models,
    }
  }

  const catalog = resolved.state.enabled
    ? ((await fetchAntigravityModelsFor(userId)) ?? fallbackCatalog())
    : (modelCache.get(userId)?.value ?? fallbackCatalog())
  const defaults = pickDefaultModel(catalog)
  const model = resolved.state.model ?? defaults.model
  const efforts = catalog.models.find((entry) => entry.id === model)?.efforts
  const effort =
    resolved.state.effort && (!efforts?.length || efforts.includes(resolved.state.effort))
      ? resolved.state.effort
      : efforts?.includes('high')
        ? 'high'
        : efforts?.[0]
  const tier = catalog.tier ?? resolved.state.tier
  const defaultName = catalog.models.find((entry) => entry.id === model)?.name ?? model
  return {
    enabled: resolved.state.enabled,
    ...(tier ? { tier } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(defaultName ? { defaultModel: defaultName } : {}),
    models: catalog.models,
  }
}

export async function beginAntigravityAuth(userId: string): Promise<{ url: string }> {
  if (!antigravityConnectEnabled()) {
    throw new Error('Antigravity sign-in is not available on this server.')
  }
  cancelAntigravityAuth(userId)
  const homeDir = userHomeFor(userId)
  const pending = await startAntigravityCliLogin(homeDir, cliCommand())
  pendingLogins.set(userId, pending)
  return { url: pending.url }
}

export async function completeAntigravityAuth(userId: string, code: string): Promise<void> {
  const pending = pendingLogins.get(userId)
  if (!pending) throw new Error('Sign-in expired — click Connect again.')
  pendingLogins.delete(userId)
  await pending.complete(code)
  modelCache.delete(userId)
  const homeDir = userHomeFor(userId)
  let catalog: AntigravityModelsResponse
  try {
    const probed = await probeAntigravityModels(
      AbortSignal.timeout(ANTIGRAVITY_MODELS_TIMEOUT_MS),
      cliCommand(),
      homeDir,
    )
    catalog = probed.models.length > 0 ? probed : fallbackCatalog()
    if (probed.models.length > 0) modelCache.set(userId, { at: Date.now(), value: probed })
  } catch {
    catalog = fallbackCatalog()
  }
  const defaults = pickDefaultModel(catalog)
  await writeEmbeddedState(userId, {
    enabled: true,
    ...(defaults.model ? { model: defaults.model } : {}),
    ...(defaults.effort ? { effort: defaults.effort } : {}),
    ...(catalog.tier ? { tier: catalog.tier } : {}),
    connectedAt: Date.now(),
  })
}

export function cancelAntigravityAuth(userId: string): void {
  const pending = pendingLogins.get(userId)
  if (!pending) return
  pendingLogins.delete(userId)
  pending.cancel()
}

export async function updateAntigravitySettings(
  userId: string,
  patch: { enabled?: boolean; model?: string; effort?: string },
): Promise<void> {
  const state = await readEmbeddedState(userId)
  if (!state) throw new Error('Antigravity is not connected.')
  if (patch.model !== undefined && patch.model !== '' && !MODEL_ID_RE.test(patch.model)) {
    throw new Error('Unknown model id.')
  }
  if (patch.effort !== undefined && patch.effort !== '' && !EFFORT_ID_RE.test(patch.effort)) {
    throw new Error('Unknown reasoning effort.')
  }
  const next: EmbeddedState = {
    ...state,
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    ...(patch.model !== undefined ? { model: patch.model || undefined } : {}),
    ...(patch.effort !== undefined ? { effort: patch.effort || undefined } : {}),
  }
  if (patch.model !== undefined && patch.effort === undefined) {
    const catalog = modelCache.get(userId)?.value
    const efforts = catalog?.models.find((entry) => entry.id === next.model)?.efforts
    if (efforts?.length && (!next.effort || !efforts.includes(next.effort))) {
      next.effort = efforts.includes('high') ? 'high' : efforts[0]
    }
  }
  await writeEmbeddedState(userId, next)
}

export async function disconnectAntigravity(userId: string): Promise<void> {
  cancelAntigravityAuth(userId)
  activeRuns.get(userId)?.abort()
  activeImages.get(userId)?.abort()
  const homeDir = userHomeFor(userId)
  await logoutAntigravityCli(homeDir, cliCommand()).catch(() => {})
  await rm(userDirFor(userId), { recursive: true, force: true }).catch(() => {})
  modelCache.delete(userId)
}

export async function startAntigravityRun(
  userId: string,
  request: LocalHarnessRequest,
  options: { model?: string; effort?: string } = {},
) {
  const resolved = await resolveAntigravityFor(userId)
  if (!resolved || !resolved.state.enabled) {
    return {
      success: false,
      text: 'Antigravity is not connected or is switched off.',
      fromDoop: true,
    }
  }
  if (resolved.mode === 'sidecar') {
    return antigravityCloudRuns.start(userId, resolved.worker, request, options)
  }
  if (activeRuns.has(userId)) {
    return {
      success: false,
      text: 'Antigravity is already running a task for your account. Wait for it to finish and retry.',
      fromDoop: true,
    }
  }
  const controller = new AbortController()
  activeRuns.set(userId, controller)
  const model = options.model ?? resolved.state.model
  const effort = options.effort ?? resolved.state.effort
  const combinedRequest: LocalHarnessRequest = {
    ...request,
    signal: request.signal ? AbortSignal.any([request.signal, controller.signal]) : controller.signal,
  }
  try {
    return await antigravityCloudRuns.startWithRunner(userId, combinedRequest, (job, signal) =>
      runAntigravityAcp(
        {
          id: job.id,
          token: job.token,
          prompt: request.prompt,
          system: request.system,
          maxTurns: request.maxTurns,
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
        },
        localOrigin(),
        signal,
        cliCommand(),
        resolved.homeDir,
      ),
    )
  } finally {
    if (activeRuns.get(userId) === controller) activeRuns.delete(userId)
  }
}

export async function generateAntigravityImage(userId: string, req: AntigravityImageRequest): Promise<Buffer> {
  const resolved = await resolveAntigravityFor(userId)
  if (!resolved || !resolved.state.enabled) {
    throw new Error('Antigravity is not connected or is switched off.')
  }
  if (resolved.mode === 'sidecar') {
    return antigravityCloudRuns.generateImage(resolved.worker, req)
  }
  if (activeImages.has(userId)) {
    throw new Error('Antigravity image generator is busy. Try again shortly.')
  }
  const controller = new AbortController()
  activeImages.set(userId, controller)
  try {
    const result = await runAntigravityImageGen(req, controller.signal, cliCommand(), resolved.homeDir)
    if (!result.ok) throw new Error(result.error)
    return Buffer.from(result.data, 'base64')
  } finally {
    if (activeImages.get(userId) === controller) activeImages.delete(userId)
  }
}

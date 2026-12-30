import { z } from 'zod'

export function httpOrigin(value: string): string {
  const url = new URL(value)
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new Error('Expected an HTTP(S) origin without credentials or a path')
  }
  return url.origin
}

export const ANTIGRAVITY_CLOUD_TIMEOUT_MS = 30 * 60_000
export const ANTIGRAVITY_IMAGE_TIMEOUT_MS = 3 * 60_000
export const ANTIGRAVITY_MODELS_TIMEOUT_MS = 15_000

export const EFFORT_ORDER = ['none', 'low', 'medium', 'high', 'xhigh', 'max'] as const
const EFFORT_SUFFIX = /-(none|low|medium|high|xhigh|max)$/
const EFFORT_LABEL = /\s*\((?:None|Low|Medium|High|XHigh|Extra|Max)\)\s*$/i

export const antigravityCloudJobSchema = z.object({
  id: z.uuid(),
  token: z.string().regex(/^[a-f0-9]{64}$/),
  prompt: z.string().min(1).max(500_000),
  system: z.string().min(1).max(500_000),
  maxTurns: z.number().int().min(1).max(200),
  model: z.string().min(1).max(120).optional(),
  effort: z.string().min(1).max(20).optional(),
})
export type AntigravityCloudJob = z.infer<typeof antigravityCloudJobSchema>

export const antigravityCloudResultSchema = z.object({
  success: z.boolean(),
  text: z.string().max(100_000),
  limitReached: z.boolean().optional(),
})

export const antigravityModelOptionSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(120),
  blurb: z.string().max(300).default(''),
  efforts: z.array(z.string().min(1).max(20)).optional(),
})
export type AntigravityModelOption = z.infer<typeof antigravityModelOptionSchema>

export const antigravityModelsResponseSchema = z.object({
  models: z.array(antigravityModelOptionSchema),
  defaultModel: z.string().min(1).max(120).optional(),
  tier: z.string().max(120).optional(),
})
export type AntigravityModelsResponse = z.infer<typeof antigravityModelsResponseSchema>

export const antigravityImageRequestSchema = z.object({
  prompt: z.string().min(1).max(4000),
  aspect: z.enum(['square', 'landscape', 'portrait']).optional(),
  quality: z.enum(['low', 'medium', 'high']).optional(),
})
export type AntigravityImageRequest = z.infer<typeof antigravityImageRequestSchema>

export const antigravityImageResponseSchema = z.object({
  ok: z.literal(true),
  mime: z.string().min(1).max(64),
  data: z.string().min(1),
})
export type AntigravityImageResponse = z.infer<typeof antigravityImageResponseSchema>

/** Fallback lineup shown only while the sidecar worker is temporarily unreachable. */
export const DEFAULT_ANTIGRAVITY_MODELS: AntigravityModelOption[] = [
  { id: 'gemini-4-neon', name: 'Gemini Neon', blurb: '', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'gemini-helium', name: 'Gemini Helium', blurb: '', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'gemini-4-carbon', name: 'Gemini Carbon', blurb: '', efforts: ['low', 'medium', 'high'] },
  { id: 'gemini-4-hydrogen', name: 'Gemini Hydrogen', blurb: '', efforts: ['low', 'medium', 'high', 'xhigh'] },
]

export interface AcpModelEntry {
  modelId: string
  name: string
}

export interface AcpConfigOption {
  id: string
  currentValue?: string
  options?: readonly { value: string; name: string }[]
}

const effortRank = (effort: string) => {
  const index = EFFORT_ORDER.indexOf(effort as (typeof EFFORT_ORDER)[number])
  return index < 0 ? EFFORT_ORDER.length : index
}

/** Group ACP model+effort variants (e.g. `gemini-4-neon-low/medium/high/xhigh`) into Doop's model+efforts menu. */
export function groupAcpModels(
  availableModels: readonly AcpModelEntry[],
  configOptions?: readonly AcpConfigOption[],
): { models: AntigravityModelOption[]; defaultModel?: string } {
  const modelConfig = configOptions?.find((option) => option.id === 'model')
  const configNames = new Map((modelConfig?.options ?? []).map((entry) => [entry.value, entry.name]))
  const grouped = new Map<string, { id: string; name: string; efforts: Set<string>; plain: boolean }>()

  for (const entry of availableModels) {
    const match = EFFORT_SUFFIX.exec(entry.modelId)
    const hasConfigBase = !configNames.has(entry.modelId) && Boolean(match)
    if (match && hasConfigBase) {
      const baseId = entry.modelId.slice(0, -match[0].length)
      const effort = match[1]!
      const existing = grouped.get(baseId) ?? {
        id: baseId,
        name: configNames.get(baseId) ?? (entry.name.replace(EFFORT_LABEL, '').trim() || baseId),
        efforts: new Set<string>(),
        plain: false,
      }
      existing.efforts.add(effort)
      grouped.set(baseId, existing)
    } else if (match && !configNames.size) {
      const baseId = entry.modelId.slice(0, -match[0].length)
      const effort = match[1]!
      const existing = grouped.get(baseId) ?? {
        id: baseId,
        name: entry.name.replace(EFFORT_LABEL, '').trim() || baseId,
        efforts: new Set<string>(),
        plain: false,
      }
      existing.efforts.add(effort)
      grouped.set(baseId, existing)
    } else {
      const existing = grouped.get(entry.modelId) ?? {
        id: entry.modelId,
        name: configNames.get(entry.modelId) ?? entry.name,
        efforts: new Set<string>(),
        plain: true,
      }
      existing.plain = true
      grouped.set(entry.modelId, existing)
    }
  }

  const models: AntigravityModelOption[] = [...grouped.values()].map((entry) => ({
    id: entry.id,
    name: entry.name,
    blurb: '',
    efforts: [...entry.efforts].sort((a, b) => effortRank(a) - effortRank(b)),
  }))

  const defaultModel =
    modelConfig?.currentValue && grouped.has(modelConfig.currentValue) ? modelConfig.currentValue : models[0]?.id
  return { models, ...(defaultModel ? { defaultModel } : {}) }
}

/** Resolve a Doop model id + optional effort level back to a concrete ACP `modelId`. */
export function resolveAcpModelId(
  availableModelIds: readonly string[],
  model?: string,
  effort?: string,
): string | undefined {
  if (!model) return undefined
  if (effort && availableModelIds.includes(`${model}-${effort}`)) return `${model}-${effort}`
  if (availableModelIds.includes(model)) return model
  if (availableModelIds.includes(`${model}-high`)) return `${model}-high`
  if (availableModelIds.includes(`${model}-medium`)) return `${model}-medium`
  return availableModelIds.find((id) => id.startsWith(`${model}-`))
}

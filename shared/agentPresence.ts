import type { AgentActivityKind } from './types.ts'

const MAX_MODEL_LABEL = 22

const EFFORT_SUFFIX = /,\s*(?:low|medium|high|xhigh|max|minimal)(?:\s+effort)?$/i
const PROVIDER_PREFIX = /^(?:anthropic|openai|google|mistral|deepseek|moonshotai|qwen|z-ai|x-ai)\//i
const WORD_CASE: Record<string, string> = {
  gpt: 'GPT',
  glm: 'GLM',
  api: 'API',
  cli: 'CLI',
  pro: 'Pro',
  max: 'Max',
  mini: 'Mini',
  nano: 'Nano',
  flash: 'Flash',
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  fable: 'Fable',
  gemini: 'Gemini',
  kimi: 'Kimi',
  deepseek: 'DeepSeek',
  qwen: 'Qwen',
  codex: 'Codex',
  mistral: 'Mistral',
}

function prettifyModel(slug: string): string {
  const cleaned = slug
    .replace(PROVIDER_PREFIX, '')
    .replace(/^claude-/i, '')
    .trim()
  const parts = cleaned.split(/[-_\s]+/).filter(Boolean)
  const formatted: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!
    const next = parts[i + 1]
    if (/^\d+$/.test(part) && next && /^\d+$/.test(next)) {
      formatted.push(`${part}.${next}`)
      i++
      continue
    }
    formatted.push(WORD_CASE[part.toLowerCase()] ?? part.charAt(0).toUpperCase() + part.slice(1))
  }
  return formatted.join(' ')
}

export function shortModelLabel(raw: string | undefined): string | null {
  const trimmed = raw?.trim()
  if (!trimmed) return null
  const inParens = /\(([^()]+)\)\s*$/.exec(trimmed)?.[1]
  const core = (inParens ?? trimmed).replace(EFFORT_SUFFIX, '').trim()
  if (!core) return null
  const label = prettifyModel(core)
  return label.length > MAX_MODEL_LABEL ? `${label.slice(0, MAX_MODEL_LABEL - 1).trimEnd()}…` : label
}

export function isReadActivity(kind: AgentActivityKind): boolean {
  return kind === 'reading' || kind === 'inspecting' || kind === 'screenshotting'
}

const MAX_THOUGHT_CHARS = 72

export function normalizeThought(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const clean = raw
    .replaceAll('`', '')
    .replaceAll('**', '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/^\s*(?:[#>*-]+\s+)+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return undefined
  return clean.length > MAX_THOUGHT_CHARS ? `${clean.slice(0, MAX_THOUGHT_CHARS - 1).trimEnd()}…` : clean
}

export function extractResidentThought(texts: readonly string[]): string | undefined {
  const joined = texts.filter((part) => part.trim().length > 0).join('\n')
  if (!joined) return undefined
  const withoutCode = joined.replace(/```[\s\S]*?```/g, '\n')
  const lines = withoutCode
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
  const lastLine = lines.at(-1)
  if (!lastLine) return undefined
  const parts = lastLine
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
  return normalizeThought(parts.at(-1) ?? lastLine)
}

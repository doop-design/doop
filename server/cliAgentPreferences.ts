/**
 * What a person set each CLI agent on their desktop to (OpenCode, driven over
 * ACP): on or off, the model, and the models its CLI listed. The desktop app
 * writes it; every browser of theirs reads it, so the composer can offer the
 * agent and its models wherever they are.
 */
import { eq } from 'drizzle-orm'
import { db } from './db/index.ts'
import { cliAgentPreferences } from './db/schema.ts'
import {
  CLI_AGENTS,
  CLI_DEFAULT_MODEL,
  MAX_CLI_MODELS,
  NO_CLI_AGENT,
  isCliAgentId,
  isCliModel,
  type CliAgentId,
  type CliAgentPreference,
} from '../shared/localAgent.ts'

export type CliAgentPreferences = Record<CliAgentId, CliAgentPreference>

export const NO_CLI_AGENTS = Object.fromEntries(CLI_AGENTS.map((agent) => [agent, NO_CLI_AGENT])) as CliAgentPreferences

/** A stored or submitted preference as it will be used: only model ids, the
 *  list capped, and a model that is no id on the CLI's default. */
export function normalizeCliAgentPreference(preference: {
  enabled: boolean
  model: unknown
  models: unknown
}): CliAgentPreference {
  const listed = Array.isArray(preference.models) ? preference.models : []
  const models = [...new Set(listed.filter((id): id is string => isCliModel(id) && id !== CLI_DEFAULT_MODEL))]
  return {
    enabled: preference.enabled,
    model: isCliModel(preference.model) ? preference.model : CLI_DEFAULT_MODEL,
    models: models.slice(0, MAX_CLI_MODELS),
  }
}

export async function getCliAgentPreferences(userId: string): Promise<CliAgentPreferences> {
  const rows = await db.select().from(cliAgentPreferences).where(eq(cliAgentPreferences.userId, userId))
  const preferences = { ...NO_CLI_AGENTS }
  for (const row of rows) if (isCliAgentId(row.agent)) preferences[row.agent] = normalizeCliAgentPreference(row)
  return preferences
}

export async function saveCliAgentPreference(
  userId: string,
  agent: CliAgentId,
  preference: CliAgentPreference,
): Promise<CliAgentPreference> {
  const normalized = normalizeCliAgentPreference(preference)
  await db
    .insert(cliAgentPreferences)
    .values({ userId, agent, ...normalized })
    .onConflictDoUpdate({ target: [cliAgentPreferences.userId, cliAgentPreferences.agent], set: normalized })
  return normalized
}

import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/* Writing Doop's entry into an agent's own JSON config, leaving every other
   key as it was. The entry sits at a path of several keys because the configs
   disagree on where a server lives: `mcpServers.doop` for most clients,
   `mcp.servers.doop` for OpenCode. `withEntry` is pure, so the shape is
   testable without an editor or a home directory. */

export const SERVER_NAME = 'doop'

/** A copy of `config` with `entry` at `path`; siblings at every level survive.
 *  The entry itself is replaced, not merged: an agent that had Doop as a stdio
 *  server keeps `command`/`args` beside the new `url` if the old object is
 *  merged in, and that entry configures both a process and a URL. */
export function withEntry(
  config: Record<string, unknown>,
  path: readonly string[],
  entry: Record<string, unknown>,
): Record<string, unknown> {
  const [head, ...rest] = path
  if (!head) throw new Error('an entry needs a key to sit under')
  if (rest.length === 0) return { ...config, [head]: entry }
  return { ...config, [head]: withEntry(isBranch(config[head]) ? config[head] : {}, rest, entry) }
}

function isBranch(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export async function readJson(file: string): Promise<Record<string, unknown>> {
  if (!existsSync(file)) return {}
  const text = (await readFile(file, 'utf8')).trim()
  if (!text) return {}
  const parsed: unknown = JSON.parse(text)
  if (!isBranch(parsed)) throw new Error(`${file} is not a JSON object`)
  return parsed
}

/** Sets the entry at `path` and writes the file back, creating its parents. */
export async function writeJsonEntry(
  file: string,
  path: readonly string[],
  entry: Record<string, unknown>,
): Promise<void> {
  const config = withEntry(await readJson(file), path, entry)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
}

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { env } from '../../env.ts'
import { runInSandbox, type CallOutcome } from '../codeSandbox.ts'
import { agentName } from '../context.ts'

/**
 * MCP code mode: `run_code` takes a script and runs it in a sandbox (server/mcp/codeSandbox.ts)
 * where every other Doop tool is an async function, `await tools.get_canvas({ … })`. An agent
 * chains, loops and filters calls in one round trip, and only what the script returns (plus its
 * console output, the notes tools left and the images they made) comes back into its context,
 * not every intermediate answer.
 *
 * Each call inside goes to the very handler an MCP call would reach (captured as the tools
 * register, after `loadToolTargets` wrapped them), with its arguments checked against the same
 * input schema: the same canvas access, one operation and write boundary per call, the same
 * refusals. A script can do nothing a sequence of MCP calls from this connection could not.
 */

const RUN_CODE = 'run_code'

const MAX_CODE_CHARS = 100_000
/** characters of the script's returned value sent back; past it the value is cut */
const MAX_RESULT_CHARS = 60_000
const MAX_NOTES = 12
const MAX_IMAGES = 6

type Callback = (...params: unknown[]) => unknown

type CapturedTool = {
  schema: z.ZodType | undefined
  callback: Callback
}

export type ToolRegistry = {
  tools: Map<string, CapturedTool>
  /** registers on the SDK directly, past every wrapper installed after the registry */
  registerDirect: McpServer['registerTool']
}

/** Keep a copy of every tool registered on `server` from here on. Install it before
 *  `loadToolTargets`, so the copy is the wrapped handler that loads and holds canvases. */
export function captureTools(server: McpServer): ToolRegistry {
  type Register = McpServer['registerTool']
  const register: Register = server.registerTool.bind(server)
  const tools = new Map<string, CapturedTool>()
  server.registerTool = ((name: string, config: Parameters<Register>[1], callback: Parameters<Register>[2]) => {
    tools.set(name, {
      schema: schemaOf((config as { inputSchema?: unknown }).inputSchema),
      callback: callback as unknown as Callback,
    })
    return register(name, config, callback)
  }) as Register
  return { tools, registerDirect: register }
}

function schemaOf(input: unknown): z.ZodType | undefined {
  if (input === undefined) return undefined
  if (input instanceof z.ZodType) return input
  return z.object(input as z.ZodRawShape)
}

/** The keys a tool's input takes, for filling in `canvas_id` and `agent_name`. */
function inputKeys(schema: z.ZodType | undefined): Set<string> {
  return new Set(schema instanceof z.ZodObject ? Object.keys(schema.shape) : [])
}

type ContentItem = { type: string; text?: unknown; data?: unknown; mimeType?: unknown }
type ToolAnswer = { content?: ContentItem[]; structuredContent?: unknown; isError?: boolean }
type ImageItem = { type: 'image'; data: string; mimeType: string }

/** What a run collects besides each call's value: the notes tools add after their data
 *  (human feedback, review nudges) and the images they return, for the agent itself. */
type Sidecar = { notes: string[]; images: ImageItem[]; imagesLeft: number }

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

/** A tool's MCP answer as the script sees it: the first text item's value (JSON when it is
 *  JSON), its structured content when it has some; the rest goes to the sidecar. */
function readAnswer(answer: ToolAnswer, sidecar: Sidecar): CallOutcome {
  const content = answer.content ?? []
  const texts = content
    .filter((item) => item.type === 'text' && typeof item.text === 'string')
    .map((item) => item.text as string)
  if (answer.isError) return { ok: false, error: texts.join('\n').replace(/^Error:\s*/, '') || 'the tool failed' }

  let images = 0
  for (const item of content) {
    if (item.type === 'image' && typeof item.data === 'string' && typeof item.mimeType === 'string') {
      images++
      if (sidecar.images.length < MAX_IMAGES)
        sidecar.images.push({ type: 'image', data: item.data, mimeType: item.mimeType })
      else sidecar.imagesLeft++
    }
  }
  const [first, ...rest] = texts
  for (const note of rest) if (!sidecar.notes.includes(note)) sidecar.notes.push(note)

  /* the text beside structured content is its prose form: the value is the structured one */
  let value: unknown = answer.structuredContent ?? (first === undefined ? null : parsed(first))
  if (images > 0 && (value === null || typeof value === 'string'))
    value = { text: value, images, note: 'the images are attached to the run_code result' }
  return { ok: true, value }
}

function cut(json: string | undefined): string {
  if (json === undefined) return 'undefined'
  return json.length <= MAX_RESULT_CHARS
    ? json
    : `${json.slice(0, MAX_RESULT_CHARS)}\n… cut at ${MAX_RESULT_CHARS} characters of ${json.length}: return less`
}

const DESCRIPTION = `Run JavaScript that calls Doop tools, in one round trip ("code mode"). Every other Doop tool is an async function on \`tools\`, taking the same arguments it takes as an MCP tool: \`const canvas = await tools.get_canvas({ canvas_id })\`. Use it to chain, loop over and filter many calls (rename every frame on a page, read twenty frames and keep the three that match, apply one edit across a set of frames) without each intermediate answer filling your context.

- The code is the body of an async function: \`await\` freely and \`return\` the value you want back (JSON-serializable; keep it small). \`console.log\` output comes back too.
- A tool's value is its answer's data, parsed from JSON. A tool that fails throws an Error naming the tool; catch it to carry on.
- \`canvas_id\` and \`agent_name\` given to run_code are filled into every call that takes them and does not pass its own.
- \`describeTool(name)\` returns a tool's input as JSON Schema.
- Notes tools add after their data (human feedback, review reminders) and images they return (screenshots) are attached to this result: read and act on them as if you had called the tool yourself.
- Sandboxed: no network, files, timers, require or fetch; plain JavaScript (no TypeScript). Up to 100 tool calls and 5 minutes per run, 4 calls at a time, 10s of the script's own computing, 64 MB.
- Each tool call commits on its own, as separate MCP calls do: a script that fails part way leaves the calls before it done.`

export function registerCodeModeTools(registry: ToolRegistry): void {
  if (!env.DOOP_MCP_CODE_MODE) return
  const names = () => [...registry.tools.keys()].filter((name) => name !== RUN_CODE).sort()

  registry.registerDirect(
    RUN_CODE,
    {
      title: 'Run code that calls Doop tools',
      description: DESCRIPTION,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      inputSchema: {
        code: z
          .string()
          .min(1)
          .max(MAX_CODE_CHARS)
          .describe('JavaScript, run as the body of an async function: await tools.<name>(args) and return the result'),
        canvas_id: z
          .string()
          .optional()
          .describe('Filled into every tool call that takes canvas_id and does not pass its own'),
        agent_name: agentName,
      },
    },
    async ({ code, canvas_id, agent_name }, extra) => {
      const sidecar: Sidecar = { notes: [], images: [], imagesLeft: 0 }
      const available = names()

      const call = async (name: string, args: unknown): Promise<CallOutcome> => {
        const tool = registry.tools.get(name)
        if (!tool || name === RUN_CODE) return { ok: false, error: `there is no tool named ${name}` }
        if (args === null || typeof args !== 'object' || Array.isArray(args))
          return { ok: false, error: 'arguments must be an object' }
        const keys = inputKeys(tool.schema)
        const filled: Record<string, unknown> = { ...(args as Record<string, unknown>) }
        if (keys.has('agent_name') && filled.agent_name === undefined) filled.agent_name = agent_name
        if (keys.has('canvas_id') && filled.canvas_id === undefined && canvas_id) filled.canvas_id = canvas_id

        if (!tool.schema) return readAnswer((await tool.callback(extra)) as ToolAnswer, sidecar)
        const input = await tool.schema.safeParseAsync(filled)
        if (!input.success) return { ok: false, error: `invalid arguments: ${z.prettifyError(input.error)}` }
        return readAnswer((await tool.callback(input.data, extra)) as ToolAnswer, sidecar)
      }

      const run = await runInSandbox(code, {
        tools: available,
        call,
        describe: (name) => {
          const tool = name === RUN_CODE ? undefined : registry.tools.get(name)
          if (!tool) return undefined
          return tool.schema ? z.toJSONSchema(tool.schema, { target: 'draft-7', io: 'input' }) : { type: 'object' }
        },
        signal: extra.signal,
      })

      const summary: Record<string, unknown> = { ok: run.ok, calls: run.calls }
      if (run.ok) summary.result = run.result ?? null
      else summary.error = run.error
      if (run.logs.length) summary.logs = run.logs

      const notes = sidecar.notes.slice(0, MAX_NOTES)
      if (sidecar.notes.length > MAX_NOTES) notes.push(`… ${sidecar.notes.length - MAX_NOTES} more notes left out`)
      if (sidecar.imagesLeft)
        notes.push(`… ${sidecar.imagesLeft} more images left out: return fewer screenshots per run`)

      return {
        content: [
          { type: 'text' as const, text: cut(JSON.stringify(summary, null, 2)) },
          ...notes.map((note) => ({ type: 'text' as const, text: note })),
          ...sidecar.images,
        ],
        ...(run.ok ? {} : { isError: true }),
      }
    },
  )
}

import { agentKeyOf } from '../../../shared/agentIdentity.ts'
import { MAX_DECISION_CHARS } from '../../../shared/designDecisions.ts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { TOOL_SHAPES } from '../../agentToolShapes.ts'
import { listedGuidelines, readGuideline } from '../../sharedToolHandlers.ts'
import * as actions from '../../actions.ts'
import { text, err } from '../responses.ts'
import { agentName, type ToolContext } from '../context.ts'

export function registerDesignSystemTools(server: McpServer, ctx: ToolContext): void {
  const { actorFrom, canvasFor, noCanvas, withFeedbackNotice, sharedHandler } = ctx

  server.registerTool(
    'list_guidelines',
    {
      title: 'List style guides',
      description: "List a canvas's style guides with one-line summaries.",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: { canvas_id: z.string(), ...TOOL_SHAPES.list_guidelines, agent_name: agentName.optional() },
    },
    async ({ canvas_id, agent_name }) => {
      if (!(await canvasFor(canvas_id, 'view'))) return noCanvas(canvas_id)
      if (agent_name) actions.markGuidelinesSeen(canvas_id, agentKeyOf(actorFrom(agent_name)))
      const result = listedGuidelines(canvas_id)
      if (!result.guidelines.length) return text(result)
      return await withFeedbackNotice(text(result), canvas_id, agent_name ? actorFrom(agent_name) : undefined)
    },
  )

  server.registerTool(
    'get_guidelines',
    {
      title: 'Read a style guide',
      description: 'Read a canvas style guide in full before designing.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.get_guidelines,
        agent_name: agentName.optional(),
      },
    },
    async ({ canvas_id, name, agent_name }) => {
      if (!(await canvasFor(canvas_id, 'view'))) return noCanvas(canvas_id)
      const result = readGuideline(canvas_id, name)
      if (!result.ok) return err(result.error)
      if (agent_name) actions.markGuidelinesSeen(canvas_id, agentKeyOf(actorFrom(agent_name)))
      return await withFeedbackNotice(text(result.data), canvas_id, agent_name ? actorFrom(agent_name) : undefined)
    },
  )

  server.registerTool(
    'set_guidelines',
    {
      title: 'Create or replace a style guide',
      description: 'Create, replace, or delete (empty markdown) a named canvas style guide (max 24,000 chars).',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.set_guidelines,
        agent_name: agentName,
      },
    },
    sharedHandler('set_guidelines'),
  )

  server.registerTool(
    'get_tokens',
    {
      title: 'List design tokens',
      description: 'List canvas design tokens (CSS custom properties) as json, css, tailwind, or markdown.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.get_tokens,
        agent_name: agentName.optional(),
      },
    },
    sharedHandler('get_tokens'),
  )

  server.registerTool(
    'create_tokens',
    {
      title: 'Create design tokens',
      description:
        'Add typed CSS custom property tokens (--color-*, --spacing-*, --radius-*, --font-*, --text-*, etc.) with per-theme values. A var(--other) alias needs its target to exist already or come earlier in the batch. One result per entry; a refused entry is reported in it.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.create_tokens,
        agent_name: agentName,
      },
    },
    sharedHandler('create_tokens'),
  )

  server.registerTool(
    'set_tokens',
    {
      title: 'Change, rename or delete design tokens',
      description:
        'Update, rename (new_name; frames follow), or delete (delete: true) existing design tokens in order. A delete is refused while another token aliases it. One result per entry; a refused entry is reported in it.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.set_tokens,
        agent_name: agentName,
      },
    },
    sharedHandler('set_tokens'),
  )

  server.registerTool(
    'set_token_themes',
    {
      title: 'Set the design token themes',
      description:
        'Replace the canvas token themes (e.g. ["light","dark"]) and their order; a theme left out of the list takes its values with it, so rename with renames rather than dropping and re-adding. Frames switch via data-doop-theme="<theme>".',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.set_token_themes,
        agent_name: agentName,
      },
    },
    sharedHandler('set_token_themes'),
  )

  server.registerTool(
    'save_decision',
    {
      title: 'Save a design decision',
      description: `Record one design taste decision and its rationale (at most ${MAX_DECISION_CHARS} characters) in canvas Memory. Not for token values or typos.`,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.save_decision,
        agent_name: agentName,
      },
    },
    sharedHandler('save_decision'),
  )
}

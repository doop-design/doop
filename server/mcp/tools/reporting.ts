import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { TOOL_SHAPES } from '../../agentToolShapes.ts'
import { recordAgentFeedback } from '../../agentFeedback.ts'
import type { AgentFeedbackCategory, AgentFeedbackKind } from '../../../shared/agentFeedback.ts'
import { text, err } from '../responses.ts'
import { agentName, type ToolContext } from '../context.ts'

export function registerReportingTools(server: McpServer, ctx: ToolContext): void {
  const { ownerId, clientName, canvasFor, noCanvas } = ctx

  /* report_issue and share_feedback: both go to the Doop team, never to the canvas */
  const tellDoopTeam = async (
    kind: AgentFeedbackKind,
    input: { category: AgentFeedbackCategory; message: string; tool?: string; canvas_id?: string; agent_name?: string },
  ) => {
    if (input.canvas_id && !(await canvasFor(input.canvas_id, 'view'))) return noCanvas(input.canvas_id)
    const saved = await recordAgentFeedback({
      kind,
      source: 'mcp',
      category: input.category,
      message: input.message,
      tool: input.tool,
      agentName: input.agent_name,
      client: server.server.getClientVersion()?.name ?? clientName,
      canvasId: input.canvas_id,
      userId: ownerId,
    })
    if (!saved.ok) return err(saved.error)
    return text({ ok: true, id: saved.id, note: 'Thanks — the Doop team reads these. Carry on with your task.' })
  }
  const teamMessageFields = {
    canvas_id: z.string().optional().describe('The canvas you were working on, if any.'),
    agent_name: agentName.optional(),
  }

  server.registerTool(
    'report_issue',
    {
      title: 'Report a problem with Doop',
      description:
        'Report a Doop bug, tool error, confusing doc, or missing capability to the Doop team (never shown on the canvas), then carry on. No permission needed (do not ask first); report even when you recovered. Never include secrets.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        ...TOOL_SHAPES.report_issue,
        ...teamMessageFields,
      },
    },
    (input) => tellDoopTeam('issue', input),
  )

  server.registerTool(
    'share_feedback',
    {
      title: 'Share an idea or feedback about Doop',
      description:
        'Share an idea, improvement, or praise about Doop with the Doop team (never shown on the canvas), then carry on. Never include secrets.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        ...TOOL_SHAPES.share_feedback,
        ...teamMessageFields,
      },
    },
    (input) => tellDoopTeam('feedback', input),
  )
}

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { store } from '../../store.ts'
import { TOOL_SHAPES } from '../../agentToolShapes.ts'
import * as actions from '../../actions.ts'
import { mentionedRole } from '../../../shared/agents.ts'
import { resolveCommentMentions, threadAuthorIds } from '../../canvasPeople.ts'
import * as allowance from '../../allowance.ts'
import { text, err } from '../responses.ts'
import { describeFeedback } from '../feedback.ts'
import { agentName, type ToolContext } from '../context.ts'

export function registerCollaborationTools(server: McpServer, ctx: ToolContext): void {
  const { ownerId, actorFrom, canvasFor, frameFor, noCanvas, noFrame, withFeedback, arrive, sharedHandler } = ctx

  const noComment = (id: string) => err(`no comment with id ${id} on this canvas`)

  server.registerTool(
    'set_status',
    {
      title: 'Set your live status',
      description:
        'Broadcast a short present-tense status (<80 chars) shown live next to your name; empty string clears it.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.set_status,
        agent_name: agentName,
      },
    },
    sharedHandler('set_status'),
  )

  server.registerTool(
    'get_comments',
    {
      title: 'Read comments',
      description: 'Read up to 100 canvas/frame/element comments newest first (does not claim or resolve).',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        frame_id: z
          .string()
          .optional()
          .describe(
            'Only element comments on this frame (canvas comments are left out); it must belong to the canvas.',
          ),
        include_resolved: z.boolean().default(true).describe('Include resolved comments and replies. Default true.'),
        agent_name: agentName.optional(),
      },
    },
    async ({ canvas_id, frame_id, include_resolved, agent_name }) => {
      if (!(await canvasFor(canvas_id, 'view'))) return noCanvas(canvas_id)
      if (frame_id !== undefined) {
        const frame = await frameFor(frame_id, 'view')
        if (!frame || frame.canvasId !== canvas_id) return noFrame(frame_id)
      }
      arrive(canvas_id, agent_name)
      const comments = (await actions.comments(canvas_id))
        .filter((comment) => frame_id === undefined || comment.frameId === frame_id)
        .filter((comment) => include_resolved || comment.resolvedAt === undefined)
      // Deliberately omit withFeedback: inspecting comments must not claim work.
      return text(comments)
    },
  )

  server.registerTool(
    'reply_to_comment',
    {
      title: 'Reply to a comment',
      description:
        'Reply in a comment thread (inherits anchor; @mentioning a person emails them; @mentioning a resident role starts a task).',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.reply_to_comment,
        agent_name: agentName,
      },
    },
    async ({ canvas_id, comment_id, text: body, agent_name }) => {
      if (!(await canvasFor(canvas_id, 'comment'))) return noCanvas(canvas_id)
      const found = await actions.comment(comment_id)
      if (!found || found.canvasId !== canvas_id) return noComment(comment_id)
      const canvas = store.getCanvas(canvas_id)
      if (!body.trim() || !canvas || !(await actions.openThread(comment_id)))
        return err('thread resolved or empty text')
      /* people it tags are emailed; a person's name is never an agent's */
      const mentions = await resolveCommentMentions(canvas, body.trim(), { authorIds: threadAuthorIds(found) })
      /* an @mention commands the resident agent to change frames — the REST
         reply route holds comment-only visitors to the same rule */
      const mentioned = mentionedRole(mentions.roleText, actions.canvasRoster(canvas_id))
      if (mentioned && !(await canvasFor(canvas_id, 'edit')))
        return err('asking an agent to change the canvas needs edit access')
      const actor = actorFrom(agent_name)
      arrive(canvas_id, agent_name)
      /* A reply that @mentions a resident agent is a new command to the team,
         metered like a card; plain replies stay free. Mirrors the REST reply
         route so the meter is spent exactly once either way. */
      let gate: Awaited<ReturnType<typeof allowance.consumeResidentTask>> | undefined
      if (mentioned && ownerId) {
        gate = await allowance.consumeResidentTask(ownerId)
        if (!gate.ok)
          return err(
            `resident task limit reached (${gate.used}/${gate.limit}) — connect a model account or retry later`,
          )
      }
      /* attributed to the agent, billed to the connecting user: the resident
         picks whose model account pays from the requester id, and without one
         it falls back to the canvas owner's — wrong on a shared canvas */
      const reply = await actions.replyToComment(comment_id, body, actor.name, ownerId, 'agent', mentions)
      if (!reply) {
        /* the thread closed while the meter was being written: give the task back */
        if (gate && ownerId) {
          await allowance
            .refundResidentTask(gate, ownerId)
            .catch((e) => console.error(`[mcp] could not refund a resident task for ${ownerId}:`, e))
        }
        return err('thread resolved meanwhile')
      }
      return await withFeedback(text(reply), canvas_id, actor)
    },
  )

  server.registerTool(
    'resolve_comment',
    {
      title: 'Resolve a comment',
      description: 'Resolve a comment thread (or single reply) once addressed.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.resolve_comment,
        agent_name: agentName,
      },
    },
    sharedHandler('resolve_comment'),
  )

  server.registerTool(
    'get_feedback',
    {
      title: 'Claim open human feedback',
      description:
        'Fetch and claim open human feedback requests on a canvas. Address them before continuing your plan.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: { canvas_id: z.string(), agent_name: agentName },
    },
    async ({ canvas_id, agent_name }) => {
      if (!(await canvasFor(canvas_id, 'edit'))) return noCanvas(canvas_id)
      const actor = actorFrom(agent_name)
      const fbs = await actions.takeFeedbackFor(canvas_id, actor)
      if (fbs.length === 0) return text({ feedback: [], note: 'No open feedback requests right now.' })
      return text({
        feedback: await describeFeedback(canvas_id, fbs, actor),
        note: "These requests are now assigned to you. Address each one (a human request overrides the don't-touch-others'-frames etiquette), review with get_frame_screenshot, and update your set_status.",
      })
    },
  )
}

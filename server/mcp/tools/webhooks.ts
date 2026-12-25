import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { MAX_AGENT_WEBHOOKS_PER_CANVAS, WEBHOOK_EVENTS } from '../../../shared/webhooks.ts'
import type { Canvas } from '../../../shared/types.ts'
import { hasDurableCanvasAccess } from '../../access.ts'
import { captureFeature } from '../../featureEvents.ts'
import { WebhookInputError, createWebhook, deleteWebhook, listCanvasWebhooks, testWebhook } from '../../webhooks.ts'
import { ONLY_WHEN_ASKED, type ToolContext } from '../context.ts'
import { err, text } from '../responses.ts'

const SIGNATURE =
  'Each POST sends JSON with X-Doop-Event, X-Doop-Delivery, and X-Doop-Signature ("sha256=" + hex HMAC-SHA256(secret, X-Doop-Timestamp + "." + raw body)). A failed delivery is retried three times, and a hook that keeps failing pauses itself.'

const NOT_DURABLE =
  'webhooks follow canvases this account owns, was invited to, or reaches through its workspace; a share link does not keep events flowing, so a hook here would never fire'

/** MCP `create_webhook`, `list_webhooks`, `test_webhook` and `delete_webhook`:
 *  outbound webhooks an agent sets up for the person it works for, scoped to
 *  one canvas (server/webhooks.ts has the rules). Account-wide hooks, turning
 *  a hook off and rotating its secret stay in Settings → Webhooks. */
export function registerWebhookTools(server: McpServer, ctx: ToolContext): void {
  const { ownerId, canvasFor, noCanvas, arrive } = ctx
  /* never blank: the name is what tells the owner an agent, not they, added the hook */
  const agentName = z.string().trim().min(1).max(80).describe('Your display name')

  /** The canvas a hook may be scoped to: one the account edits and keeps. */
  const hookCanvas = async (canvasId: string): Promise<{ canvas: Canvas; userId: string } | ReturnType<typeof err>> => {
    const canvas = await canvasFor(canvasId, 'edit')
    if (!canvas || !ownerId) return noCanvas(canvasId)
    if (!(await hasDurableCanvasAccess(ownerId, canvas))) return err(NOT_DURABLE)
    return { canvas, userId: ownerId }
  }
  const failed = (e: unknown) => {
    if (e instanceof WebhookInputError) return err(e.message)
    throw e
  }

  server.registerTool(
    'create_webhook',
    {
      title: 'Create a webhook on a canvas',
      description: `Create a canvas webhook (max ${MAX_AGENT_WEBHOOKS_PER_CANVAS}/canvas; an http(s) URL on the public internet, not a private or loopback address). The secret is in the result once and never again, and the account's owner is emailed that you added it. ${ONLY_WHEN_ASKED} ${SIGNATURE}`,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      inputSchema: {
        canvas_id: z.string(),
        url: z.string().trim().min(1).max(2000).describe('The https:// endpoint to POST events to'),
        events: z
          .array(z.enum(WEBHOOK_EVENTS))
          .min(1)
          .describe('The events to send; pick only what the receiver needs'),
        agent_name: agentName,
      },
    },
    async ({ canvas_id, url, events, agent_name }) => {
      const target = await hookCanvas(canvas_id)
      if ('content' in target) return target
      arrive(canvas_id, agent_name)
      try {
        const { info, secret } = await createWebhook(target.userId, {
          url,
          events,
          agent: { canvasId: canvas_id, name: agent_name },
        })
        captureFeature(target.userId, 'webhook_created', 'mcp', { canvas_id, events })
        return text({
          webhook: info,
          secret,
          note: 'The secret is shown this once. Use test_webhook to send a ping; the person can manage the hook under Settings → Webhooks.',
        })
      } catch (e) {
        return failed(e)
      }
    },
  )

  server.registerTool(
    'list_webhooks',
    {
      title: 'List the webhooks on a canvas',
      description:
        'List the webhooks scoped to this canvas, each with its URL, events, whether it is on, who made it and how its last delivery went. Never the secret. Hooks covering every canvas live in Settings → Webhooks and are not listed.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: { canvas_id: z.string(), agent_name: agentName },
    },
    async ({ canvas_id, agent_name }) => {
      const target = await hookCanvas(canvas_id)
      if ('content' in target) return target
      arrive(canvas_id, agent_name)
      return text({ webhooks: listCanvasWebhooks(target.userId, canvas_id) })
    },
  )

  server.registerTool(
    'test_webhook',
    {
      title: 'Send a test ping to a webhook',
      description: 'POST a ping event to a canvas webhook and return the response.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      inputSchema: { canvas_id: z.string(), webhook_id: z.string(), agent_name: agentName },
    },
    async ({ canvas_id, webhook_id, agent_name }) => {
      const target = await hookCanvas(canvas_id)
      if ('content' in target) return target
      arrive(canvas_id, agent_name)
      const result = await testWebhook(target.userId, webhook_id, canvas_id)
      return result ? text(result) : err(`no webhook ${webhook_id} on canvas ${canvas_id}`)
    },
  )

  server.registerTool(
    'delete_webhook',
    {
      title: 'Delete a webhook',
      description: `Remove one of this canvas’s webhooks; nothing more is sent to its URL. ${ONLY_WHEN_ASKED}`,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: { canvas_id: z.string(), webhook_id: z.string(), agent_name: agentName },
    },
    async ({ canvas_id, webhook_id, agent_name }) => {
      const target = await hookCanvas(canvas_id)
      if ('content' in target) return target
      arrive(canvas_id, agent_name)
      if (!(await deleteWebhook(target.userId, webhook_id, canvas_id)))
        return err(`no webhook ${webhook_id} on canvas ${canvas_id}`)
      captureFeature(target.userId, 'webhook_deleted', 'mcp', { canvas_id })
      return text({ ok: true })
    },
  )
}

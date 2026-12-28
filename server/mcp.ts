import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import packageJson from '../package.json' with { type: 'json' }
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ToolCallback } from '@modelcontextprotocol/server'
import { wrapMcpServer } from '@glassray/signals/mcp'
/* starts the Glassray SDK before wrapMcpServer below hands it anything */
import { signalsEnabled } from './glassray.ts'
import type { Request, Response } from 'express'
import { store } from './store.ts'
import { registerFramePreview } from './chatgptApp.ts'
import { loadToolTargets } from './toolLoads.ts'
import { createToolContext } from './mcp/context.ts'
import { INSTRUCTIONS } from './mcp/instructions.ts'
import { serveMcpRequest } from './mcp/http.ts'
import { registerDiscoveryTools } from './mcp/tools/discovery.ts'
import { registerCanvasTools } from './mcp/tools/canvases.ts'
import { registerDesignSystemTools } from './mcp/tools/designSystem.ts'
import { registerCollaborationTools } from './mcp/tools/collaboration.ts'
import { registerRepoCardTools } from './mcp/tools/repoCards.ts'
import { registerReportingTools } from './mcp/tools/reporting.ts'
import { registerWebhookTools } from './mcp/tools/webhooks.ts'
import { registerFolderTools } from './mcp/tools/folders.ts'
import { registerPageTools } from './mcp/tools/pages.ts'
import { registerFrameTools, registerFrameEditTools } from './mcp/tools/frames.ts'
import { registerExportTools } from './mcp/tools/exports.ts'
import { registerAssetTools } from './mcp/tools/assets.ts'
import { registerImageTools } from './mcp/tools/images.ts'
import { registerWebsiteTools } from './mcp/tools/imports.ts'
import { registerExtensionTools } from './mcp/tools/extensions.ts'
import { registerComponentTools } from './mcp/tools/components.ts'
import { registerInspectionTools } from './mcp/tools/inspection.ts'
import { registerFrameLifecycleTools } from './mcp/tools/frameLifecycle.ts'

export { INSTRUCTIONS }
export { mcpAgentKey } from './mcp/context.ts'
export { describeFeedback } from './mcp/feedback.ts'

export function handleMcpRequest(req: Request, res: Response) {
  return serveMcpRequest(req, res, buildMcpServer, modernMcpHandler)
}

/** owner is the connecting user's display name (for attribution); ownerId is
 *  their user id — canvases the agent creates or lists are scoped to it, the
 *  same isolation the web UI gets. clientName names the connecting client
 *  (handleMcpRequest builds one server per stateless request, so it is the
 *  name remembered from initialize, else the OAuth application's): feedback
 *  records it and agent presence reads its brand from it. */
export function buildMcpServer(owner?: string, ownerId?: string, clientName?: string): McpServer {
  const server = new McpServer(identity, { instructions: INSTRUCTIONS })
  registerTools(server, owner, ownerId, clientName)
  return server
}

const identity = { name: 'doop-canvas', version: packageJson.version }

// Wrap with Doop's Zod. Letting the SDK wrap our fields with its own
// nested Zod can mix incompatible JSON Schema generators during tools/list.
function toolSchema(shape: z.ZodRawShape | z.ZodType | undefined) {
  if (!shape || shape instanceof z.ZodType) return shape
  return z.object(shape)
}

export async function modernMcpHandler(owner?: string, ownerId?: string, clientName?: string) {
  const { createMcpHandler, McpServer: ModernServer } = await import('@modelcontextprotocol/server')
  return createMcpHandler(
    () => {
      const modern = new ModernServer(identity, {
        instructions: INSTRUCTIONS,
        // This request owns no persistent event bus or change subscriptions.
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false } },
      })
      // Keep the v1 registration surface for extensions and Glassray. Only the
      // modern server is connected. Both SDKs preserve (args, context) vs (context) callback arity.
      const registrations = new McpServer(identity)
      type Shape = z.ZodRawShape | z.ZodType
      type Config = Parameters<typeof registrations.registerTool<Shape, Shape>>[1]
      function register(name: string, config: Config, callback: ToolCallback<z.ZodType> | ToolCallback) {
        const { inputSchema, outputSchema, ...metadata } = config
        const output = toolSchema(outputSchema)
        if (!inputSchema)
          return modern.registerTool(name, { ...metadata, outputSchema: output }, callback as ToolCallback)
        return modern.registerTool(
          name,
          {
            ...metadata,
            inputSchema: toolSchema(inputSchema),
            outputSchema: output,
          },
          callback as ToolCallback<z.ZodType>,
        )
      }
      registrations.registerTool = register as unknown as McpServer['registerTool']
      registrations.registerResource = modern.registerResource.bind(modern) as unknown as McpServer['registerResource']
      registerTools(registrations, owner, ownerId, clientName)
      return modern
    },
    { legacy: 'reject', maxSubscriptions: 0 },
  )
}

function registerTools(server: McpServer, owner?: string, ownerId?: string, clientName?: string) {
  const ctx = createToolContext(owner, ownerId, clientName)
  loadToolTargets(server)
  // Install the wrapper after loadToolTargets so it can read the canvas for each call.
  if (signalsEnabled()) {
    // Connections can share both the owner and the client name. Isolate their recent calls.
    const session = randomUUID()
    wrapMcpServer(server, {
      product: 'Doop',
      // Keep Doop's own reports and omit the SDK tool that forwards chat reactions.
      reportTools: false,
      reactionTool: false,
      ownReportTool: 'report_issue',
      ownIdeaTool: 'share_feedback',
      // Arguments and results can contain a whole design or imported file.
      toolCalls: { selfReport: false, content: { arguments: () => undefined, result: () => undefined } },
      context: ({ args }) => {
        const given = (args ?? {}) as Record<string, unknown>
        const frameId =
          typeof given.frame_id === 'string'
            ? given.frame_id
            : Array.isArray(given.frame_ids) && typeof given.frame_ids[0] === 'string'
              ? given.frame_ids[0]
              : undefined
        const canvasId = typeof given.canvas_id === 'string' ? given.canvas_id : store.getFrame(frameId ?? '')?.canvasId
        return {
          session,
          ...(ownerId ? { user: ownerId } : {}),
          ...(canvasId ? { workItem: { type: 'canvas', id: canvasId } } : {}),
          agent: { ...(typeof given.agent_name === 'string' ? { name: given.agent_name } : {}), client: clientName },
        }
      },
    })
  }
  registerFramePreview(server)

  // Keep the order clients see in tools/list, including the two groups of frame tools.
  registerDiscoveryTools(server, ctx)
  registerCanvasTools(server, ctx)
  registerDesignSystemTools(server, ctx)
  registerCollaborationTools(server, ctx)
  registerRepoCardTools(server, ctx)
  registerReportingTools(server, ctx)
  registerWebhookTools(server, ctx)
  registerFolderTools(server, ctx)
  registerPageTools(server, ctx)
  registerFrameTools(server, ctx)
  registerExportTools(server, ctx)
  registerAssetTools(server, ctx)
  registerImageTools(server, ctx)
  registerWebsiteTools(server, ctx)
  registerExtensionTools(server, ctx)
  registerComponentTools(server, ctx)
  registerInspectionTools(server, ctx)
  registerFrameEditTools(server, ctx)
  registerFrameLifecycleTools(server, ctx)
}

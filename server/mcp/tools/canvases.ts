import { MAX_CANVAS_NAME } from '../../../shared/pages.ts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { store } from '../../store.ts'
import { TOOL_SHAPES } from '../../agentToolShapes.ts'
import { canvasesFor, folderAccess, folderRoleFor, mayFileIn } from '../../access.ts'
import * as workspaces from '../../workspaces.ts'
import * as folders from '../../folders.ts'
import * as persist from '../../db/persist.ts'
import { canvasOverview, isCompactCanvasView } from '../../canvasOverview.ts'
import { text, err } from '../responses.ts'
import { agentName, type ToolContext } from '../context.ts'

export function registerCanvasTools(server: McpServer, ctx: ToolContext): void {
  const {
    owner,
    ownerId,
    actorFrom,
    canvasFor,
    noCanvas,
    withFeedbackNotice,
    arrive,
    sharedHandler,
    previewMeta,
    withPreview,
  } = ctx

  server.registerTool(
    'list_canvases',
    {
      title: 'List canvases',
      description: "List the user's canvases (personal, shared, workspace) with ids and names.",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {},
    },
    /* '' matches no ownerId: a session without a user sees nothing */
    async () => {
      const listed = await canvasesFor(ownerId ?? '')
      /* a canvas not in memory is counted from the table, never opened for a list */
      const unloaded = listed.filter((m) => !store.canvasIfLoaded(m.id)).map((m) => m.id)
      const stored = unloaded.length ? await persist.guidelineCounts(unloaded) : new Map<string, number>()
      return text(
        listed.map((m) => ({
          ...m,
          ...(m.workspaceId
            ? { workspace_id: m.workspaceId, workspace_name: workspaces.getWorkspace(m.workspaceId)?.name }
            : {}),
          ...(m.folderId ? { folder_id: m.folderId, folder_name: folders.getFolder(m.folderId)?.name } : {}),
          guidelinesCount: store.canvasIfLoaded(m.id)?.guidelines?.length ?? stored.get(m.id) ?? 0,
        })),
      )
    },
  )

  server.registerTool(
    'list_folders',
    {
      title: 'List workspace folders',
      description: 'List accessible workspace folders with id, name, parent, and role.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        workspace_id: z.string().optional().describe('Only this workspace’s folders'),
      },
    },
    async ({ workspace_id }) => {
      const ids = workspaces.workspaceIdsFor(ownerId ?? '').filter((id) => !workspace_id || id === workspace_id)
      const theirs = await folderAccess(ownerId)
      return text(
        ids.flatMap((id) =>
          folders.foldersIn(id).flatMap((folder) => {
            const role = theirs.role(folder.id)
            if (!role) return []
            return [
              {
                id: folder.id,
                name: folder.name,
                workspace_id: id,
                workspace_name: workspaces.getWorkspace(id)?.name,
                ...(folder.parentId ? { parent_id: folder.parentId } : {}),
                role,
                can_add_canvases: theirs.mayFileIn(id, folder.id),
              },
            ]
          }),
        ),
      )
    },
  )

  /* ChatGPT shows this when several Doop accounts are connected — the
     `openai/profile` flag marks it as the one that tells them apart. */
  server.registerTool(
    'get_profile',
    {
      title: 'Get the connected account',
      description: 'Return the signed-in Doop account id and name.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      _meta: { 'openai/profile': true },
      inputSchema: {},
      outputSchema: { id: z.string(), name: z.string() },
    },
    async () => {
      if (!ownerId) return err('this connection is not signed in to a Doop account')
      const profile = { id: ownerId, name: owner ?? '' }
      return { content: [{ type: 'text' as const, text: JSON.stringify(profile) }], structuredContent: profile }
    },
  )

  server.registerTool(
    'create_canvas',
    {
      title: 'Create a canvas',
      description: 'Create a new canvas (optional workspace_id/folder_id). Returns id and /c/<id> URL.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        name: z.string().trim().min(1).max(MAX_CANVAS_NAME).describe('Canvas name'),
        workspace_id: z.string().optional().describe('Create inside this shared workspace'),
        folder_id: z.string().optional().describe('File it in this folder of the workspace (list_folders)'),
        agent_name: agentName.optional(),
      },
    },
    async ({ name, workspace_id: workspaceArg, folder_id: folderArg }) => {
      /* a client that fills in every optional field sends '' for one it leaves
         out: that is no workspace named, never a way round personal canvases off */
      const workspace_id = workspaceArg || undefined
      const folder_id = folderArg || undefined
      const folder = folder_id ? folders.getFolder(folder_id) : undefined
      if (folder_id && (!folder || !(await folderRoleFor(ownerId, folder.id))))
        return err(`no folder with id ${folder_id}`)
      if (folder && workspace_id && folder.workspaceId !== workspace_id)
        return err(`folder ${folder.id} is not in workspace ${workspace_id}`)
      const home = workspace_id || folder ? null : workspaces.personalCanvasHome(ownerId ?? '')
      if (home === 'ambiguous')
        return err(
          'your workspaces keep every canvas (no personal canvases): pass workspace_id to say which one this goes in (list_canvases shows them)',
        )
      const workspaceId = workspace_id ?? folder?.workspaceId ?? home?.workspaceId
      if (workspaceId) {
        const ws = workspaces.getWorkspace(workspaceId)
        if (!ws || !workspaces.isWorkspaceMember(ws.id, ownerId)) return err(`no workspace with id ${workspaceId}`)
        if (!workspaces.isActive(ws))
          return err(`workspace "${ws.name}" needs a Team plan before canvases can be added`)
      }
      if (folder && !(await mayFileIn(ownerId, folder.workspaceId, folder.id)))
        return err(`this account may only view the folder "${folder.name}": it cannot add canvases there`)
      /* owned by the connecting user — an ownerless canvas would be invisible
         on every dashboard (and was once visible on all of them) */
      const canvas = await store.createStoredCanvas(name, ownerId, workspaceId, folder?.id)
      return text({
        id: canvas.id,
        name: canvas.name,
        url: `/c/${canvas.id}`,
        ...(workspaceId ? { workspace_id: workspaceId } : {}),
        ...(folder ? { folder_id: folder.id } : {}),
      })
    },
  )

  server.registerTool(
    'update_canvas',
    {
      title: 'Rename a canvas',
      description: 'Rename the canvas itself. Pages are renamed with set_canvas_pages, frames with update_frame.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.update_canvas,
        agent_name: agentName,
      },
    },
    sharedHandler('update_canvas'),
  )

  server.registerTool(
    'get_canvas',
    {
      title: 'Get a canvas and its frames',
      _meta: previewMeta('Reading the canvas…', 'Canvas loaded'),
      description:
        'Read a canvas overview: pages, frames (layout/status, no HTML), tokens, components, fonts, and guidelines. Use view="pages" or "layout" on large canvases; filter by page_id, query, or status.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.get_canvas,
        agent_name: agentName.optional(),
      },
    },
    async ({ canvas_id, agent_name, ...input }) => {
      const c = await canvasFor(canvas_id, 'view')
      if (!c) return noCanvas(canvas_id)
      const overview = await canvasOverview(c, input, 'mcp')
      if (!overview.ok) return err(overview.error)
      arrive(canvas_id, agent_name)
      // A preview duplicates the frame list and reads HTML to tell whether each frame is empty.
      const compact = isCompactCanvasView(input.view)
      const result = await withFeedbackNotice(
        text(compact ? JSON.stringify(overview.data) : overview.data),
        canvas_id,
        agent_name ? actorFrom(agent_name) : undefined,
      )
      return compact ? result : withPreview(result, canvas_id, overview.shown)
    },
  )
}

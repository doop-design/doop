import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { MAX_FOLDER_DEPTH, MAX_FOLDER_NAME, folderRoleAllows } from '../../../shared/folders.ts'
import { canManageCanvas, canManageFolder, folderAccess, folderRoleFor, mayFileIn } from '../../access.ts'
import { copyHome, moveCanvasWorkspace } from '../../canvasPlacement.ts'
import * as actions from '../../actions.ts'
import { countFolderCanvases } from '../../canvasRows.ts'
import * as folders from '../../folders.ts'
import { afterCommit, checkpoint } from '../../journal.ts'
import { store } from '../../store.ts'
import * as userEvents from '../../userEvents.ts'
import * as workspaces from '../../workspaces.ts'
import { ONLY_WHEN_ASKED, type ToolContext } from '../context.ts'
import { err, text } from '../responses.ts'

/** Who renames and deletes a folder (`folderAccess().manages` in server/access.ts). */
const WHO_MANAGES = 'a top-level folder takes a workspace admin, a subfolder someone who may edit in it'

const NOT_SIGNED_IN = 'this connection is not signed in to a Doop account'

/** MCP `create_folder`, `update_folder`, `delete_folder`, `duplicate_canvas`, `move_canvas` and
 *  `delete_canvas`: organising a workspace the way its dashboard does, under
 *  the rules of the REST routes (server/folderRoutes.ts, and the canvas folder
 *  and delete routes in server/routes/canvases.ts). Who a folder is shared with, and the
 *  workspace's groups, stay in the app. */
export function registerFolderTools(server: McpServer, ctx: ToolContext): void {
  const { ownerId, canvasFor, noCanvas } = ctx
  const folderName = z.string().trim().min(1).max(MAX_FOLDER_NAME)
  const noFolder = (id: string) => err(`no folder with id ${id} accessible to this account`)

  /** The folder, when this account may see it. */
  const visibleFolder = async (folderId: string) => {
    const found = folders.getFolder(folderId)
    if (!found || !(await folderRoleFor(ownerId, found.id))) return undefined
    /* the folder as it is once access was read */
    return folders.getFolder(folderId)
  }

  /** A folder as `list_folders` lists it, for this account. */
  const listed = async (folder: folders.FolderRecord) => {
    const theirs = await folderAccess(ownerId)
    return {
      id: folder.id,
      name: folder.name,
      workspace_id: folder.workspaceId,
      workspace_name: workspaces.getWorkspace(folder.workspaceId)?.name,
      ...(folder.parentId ? { parent_id: folder.parentId } : {}),
      role: theirs.role(folder.id),
      can_add_canvases: theirs.mayFileIn(folder.workspaceId, folder.id),
    }
  }

  server.registerTool(
    'create_folder',
    {
      title: 'Create a workspace folder',
      description: `Create a workspace folder (workspace_id) or subfolder (parent_id, max depth ${MAX_FOLDER_DEPTH}).`,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        name: folderName.describe('Folder name'),
        workspace_id: z.string().optional().describe('The workspace it goes in; needed for a top-level folder'),
        parent_id: z.string().optional().describe('Make it a subfolder of this folder (list_folders)'),
      },
    },
    async ({ name, workspace_id: workspaceArg, parent_id: parentArg }) => {
      if (!ownerId) return err(NOT_SIGNED_IN)
      /* a client that fills in every optional field sends '' for one it leaves out */
      const parentId = parentArg || undefined
      const parent = parentId ? await visibleFolder(parentId) : undefined
      if (parentId && !parent) return noFolder(parentId)
      const workspaceId = workspaceArg || parent?.workspaceId
      if (!workspaceId) return err('pass workspace_id for a top-level folder, or parent_id for a subfolder')
      const ws = workspaces.getWorkspace(workspaceId)
      if (!ws || !workspaces.isWorkspaceMember(ws.id, ownerId)) return err(`no workspace with id ${workspaceId}`)
      if (parent) {
        if (parent.workspaceId !== ws.id) return err(`folder ${parent.id} is not in workspace ${ws.id}`)
        if (!folderRoleAllows(await folderRoleFor(ownerId, parent.id), 'edit'))
          return err(`this account may only view the folder "${parent.name}": it cannot add folders there`)
        if (folders.depthOf(parent.id) >= MAX_FOLDER_DEPTH)
          return err(`folders go ${MAX_FOLDER_DEPTH} levels deep at most`)
      }
      const folder = await folders.createFolder(ws.id, name, parent?.id ?? null, ownerId)
      /* the new folder is stored before this account's access to it is read */
      checkpoint()
      return text(await listed(folder))
    },
  )

  server.registerTool(
    'update_folder',
    {
      title: 'Rename a workspace folder',
      description: `Rename a workspace folder (${WHO_MANAGES}).`,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        folder_id: z.string(),
        name: folderName.describe('The new folder name'),
      },
    },
    async ({ folder_id, name }) => {
      const folder = await visibleFolder(folder_id)
      if (!folder) return noFolder(folder_id)
      if (!(await canManageFolder(ownerId, folder.id)))
        return err(`this account cannot rename the folder "${folder.name}": ${WHO_MANAGES}`)
      if (name !== folder.name) folders.renameFolder(folder, name)
      return text(await listed(folder))
    },
  )

  server.registerTool(
    'delete_folder',
    {
      title: 'Delete an empty workspace folder',
      description: `Delete an empty workspace folder. ${ONLY_WHEN_ASKED}`,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        folder_id: z.string(),
      },
    },
    async ({ folder_id }) => {
      const folder = await visibleFolder(folder_id)
      if (!folder) return noFolder(folder_id)
      if (!(await canManageFolder(ownerId, folder.id)))
        return err(`this account cannot delete the folder "${folder.name}": ${WHO_MANAGES}`)
      /* emptied first, so nothing in it is ever shown to more people by accident */
      const canvases = (await countFolderCanvases([folder.id])).get(folder.id) ?? 0
      if (canvases || folders.hasSubfolders(folder.id))
        return err(
          `the folder "${folder.name}" is not empty${canvases ? ` (${canvases} canvas${canvases === 1 ? '' : 'es'})` : ' (it has subfolders)'}: move or delete what is in it first. Nothing was deleted.`,
        )
      /* and again as it is deleted: something filed in it meanwhile keeps it */
      if (!(await folders.deleteFolder(folder)))
        return err(`the folder "${folder.name}" is not empty: move or delete what is in it first. Nothing was deleted.`)
      return text({ deleted: true, id: folder.id, name: folder.name })
    },
  )

  server.registerTool(
    'duplicate_canvas',
    {
      title: 'Duplicate a canvas',
      description: `Duplicate a canvas (without comments/activity). ${ONLY_WHEN_ASKED}`,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: { canvas_id: z.string() },
    },
    async ({ canvas_id }) => {
      if (!ownerId) return err(NOT_SIGNED_IN)
      const source = await canvasFor(canvas_id, 'edit')
      if (!source) return noCanvas(canvas_id)
      const place = await copyHome(ownerId, source)
      if ('status' in place) return err(place.message ?? place.error)
      const copy = await store.duplicateCanvas(source.id, ownerId, ctx.owner ?? 'Agent', place)
      if (!copy) return noCanvas(canvas_id)
      return text({
        id: copy.id,
        name: copy.name,
        url: `/c/${copy.id}`,
        ...(copy.workspaceId ? { workspace_id: copy.workspaceId } : {}),
        ...(copy.folderId ? { folder_id: copy.folderId } : {}),
      })
    },
  )

  server.registerTool(
    'move_canvas',
    {
      title: 'Move a canvas to a folder or workspace',
      description: `Move a canvas to a folder (folder_id) or workspace/personal space (workspace_id). Pass one. Visibility follows the destination folder; folder_id=null makes the canvas visible to all workspace members. Moving to a workspace makes the canvas visible to all its members and may disable public links and gallery listing. ${ONLY_WHEN_ASKED}`,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        folder_id: z
          .string()
          .nullable()
          .optional()
          .describe("The folder to file it in, or null for the current workspace's top level"),
        workspace_id: z
          .string()
          .trim()
          .min(1)
          .nullable()
          .optional()
          .describe("The destination workspace id, or null for the owner's personal space"),
      },
    },
    async ({ canvas_id, folder_id, workspace_id }) => {
      if (!ownerId) return err(NOT_SIGNED_IN)
      if ((workspace_id === undefined) === (folder_id === undefined))
        return err('pass exactly one of folder_id or workspace_id')
      const canvas = await canvasFor(canvas_id, 'edit')
      if (!canvas) return noCanvas(canvas_id)
      if (workspace_id !== undefined) {
        const result = await moveCanvasWorkspace(ownerId, canvas, workspace_id)
        if ('status' in result) return err(result.message ?? result.error)
        return text({
          id: canvas.id,
          name: canvas.name,
          workspace_id,
          ...(canvas.folderId ? { folder_id: canvas.folderId } : {}),
          sharing_closed: result.sharingClosed,
        })
      }
      /* '' is a field left blank, never a way to take a canvas out of its folder */
      if (folder_id === '') return err("pass a folder id, or null for the workspace's top level")
      const workspaceId = canvas.workspaceId
      if (!workspaceId) return err('only a workspace canvas goes in a folder: this one is personal')
      const folder = folder_id ? await visibleFolder(folder_id) : undefined
      if (folder_id && !folder) return noFolder(folder_id)
      if (folder && folder.workspaceId !== workspaceId)
        return err(`folder ${folder.id} is in another workspace than this canvas`)
      const moved = () =>
        text({
          id: canvas.id,
          name: canvas.name,
          workspace_id: workspaceId,
          ...(folder ? { folder_id: folder.id, folder_name: folder.name } : {}),
        })
      if (folder?.id === canvas.folderId) return moved()
      if (!(await canManageCanvas(ownerId, canvas)))
        return err('only the canvas owner or a workspace admin can move this canvas')
      if (!(await mayFileIn(ownerId, workspaceId, folder?.id)))
        return err(
          folder
            ? `this account may only view the folder "${folder.name}": it cannot add canvases there`
            : "this account cannot add canvases to the workspace's top level",
        )
      if (!(await store.setFolder(canvas.id, folder?.id))) return err('the canvas could not be moved')
      afterCommit(() => userEvents.notifyUsers(workspaces.workspaceMemberIds(workspaceId), { type: 'canvases' }))
      return moved()
    },
  )

  server.registerTool(
    'delete_canvas',
    {
      title: 'Delete a canvas',
      description: `Permanently delete a canvas (pass exact name to confirm). ${ONLY_WHEN_ASKED}`,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        name: z.string().describe("The canvas's current name, exactly as list_canvases gives it"),
      },
    },
    async ({ canvas_id, name }) => {
      const canvas = await canvasFor(canvas_id, 'view')
      if (!canvas) return noCanvas(canvas_id)
      /* unclaimed (legacy) canvases are claimed in the app before they can be destroyed */
      if (!canvas.ownerId || !(await canManageCanvas(ownerId, canvas)))
        return err('only the canvas owner or an admin of its workspace can delete this canvas. Nothing was deleted.')
      if (name.trim() !== canvas.name.trim())
        return err(
          `canvas ${canvas.id} is named "${canvas.name}", not "${name}". Nothing was deleted: check the id against list_canvases before trying again.`,
        )
      await actions.deleteCanvas(canvas.id)
      return text({ deleted: true, id: canvas.id, name: canvas.name })
    },
  )
}

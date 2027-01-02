import type express from 'express'
import { extensions } from '../../extensions.ts'
import { createImportedWebpageFrame } from '../webpageImport.ts'
import {
  ArchiveAccessError,
  ArchivePaywallError,
  exportCanvasArchive,
  exportWorkspaceArchive,
  importDoopArchive,
} from '../doopArchive.ts'
import { landImportFrame } from '../../canvas/canvasWrites.ts'
import { rateLimiter } from '../../http/rateLimit.ts'
import type { WebsiteImportResult } from '../../../shared/api/imports.ts'
import { refuse, routesOn, SENT, signedIn } from '../../http/apiRoute.ts'
import { InputError } from '../../http/inputError.ts'
import { messageOf } from '../../http/http.ts'
import { requireCanvas } from '../../http/middleware/canvasAccess.ts'
import { canvas } from '../../http/middleware/gates.ts'
import { refuseImport, undoRequestWrites } from '../../http/middleware/errors.ts'
import { loadWholeCanvas } from '../../http/middleware/canvasLoading.ts'
import { planRequired, workspace } from '../../workspaces/workspaces.ts'

/* Import one page immediately, or discover + import a user-reviewed set of
   same-site pages. Discovery and capture are separate requests on purpose:
   nothing gets added to the canvas until the user confirms the page list. */
const imports = rateLimiter({ limit: 5, windowMs: 60_000 })
const archiveExports = rateLimiter({ limit: 15, windowMs: 60_000 })
export const takeImportSlot = (userId: string) => imports.take(userId)
export const TOO_MANY_IMPORTS = refuse(429, 'too many imports — wait a minute')
const TOO_MANY_EXPORTS = refuse(429, 'too many archive exports — wait a minute', { 'Retry-After': '60' })

function sendArchive(res: express.Response, zip: Buffer, fileName: { ascii: string; utf8: string }) {
  res.set('Content-Type', 'application/zip')
  res.set(
    'Content-Disposition',
    `attachment; filename="${fileName.ascii}"; filename*=UTF-8''${encodeURIComponent(fileName.utf8)}`,
  )
  res.set('Cache-Control', 'no-store')
  res.send(zip)
}

export function mountImportRoutes(app: express.Express): void {
  const on = routesOn(app)

  on('GET /api/canvases/:id/export.doop.zip', canvas('view'), async ({ canvas, user, query, res }) => {
    if (!archiveExports.take(user.id)) return TOO_MANY_EXPORTS
    const made = await exportCanvasArchive(canvas.id, {
      includeComments: query.comments !== '0',
      includeVersions: query.versions !== '0',
    })
    if (!made) return refuse(404, 'canvas not found')
    sendArchive(res, made.zip, made.fileName)
    return SENT
  })

  on('GET /api/workspaces/:id/export.doop.zip', workspace(), async ({ workspace: ws, user, query, res }) => {
    if (!archiveExports.take(user.id)) return TOO_MANY_EXPORTS
    const made = await exportWorkspaceArchive(ws.id, user.id, {
      includeComments: query.comments !== '0',
      includeVersions: query.versions !== '0',
    })
    if (!made) return refuse(404, 'workspace not found')
    sendArchive(res, made.zip, made.fileName)
    return SENT
  })

  on('POST /api/import/doop', signedIn, async ({ user, query, file }) => {
    if (!takeImportSlot(user.id)) return TOO_MANY_IMPORTS
    try {
      return await importDoopArchive(file, user, {
        workspaceId: query.workspaceId,
        folderId: query.folderId,
        name: query.name,
        mergeWorkspace: query.mergeWorkspace === '1',
      })
    } catch (error) {
      if (error instanceof ArchivePaywallError) return planRequired(error.workspace)
      if (error instanceof ArchiveAccessError) return refuse(403, error.message)
      if (error instanceof InputError) return refuse(400, error.message)
      throw error
    }
  })

  on('POST /api/canvases/:id/import/discover', canvas('edit'), async ({ user, body: { url } }) => {
    try {
      const { discoverSitePages, assertPublicHttpUrl } = await import('../importer.ts')
      assertPublicHttpUrl(url)
      if (!takeImportSlot(user.id)) return TOO_MANY_IMPORTS
      return await discoverSitePages(url)
    } catch (error) {
      return refuse(400, messageOf(error, 'page discovery failed'))
    }
  })

  /* Extension routes share the canvas gate and import rate slot. */
  for (const extension of extensions) {
    if (extension.canvasRouter) {
      app.use(
        `/api/canvases/:id/${extension.canvasPath ?? extension.id}`,
        loadWholeCanvas,
        extension.canvasRouter({ canvas, requireCanvas, takeImportSlot, undoRequest: undoRequestWrites }),
      )
    }
  }

  /* Imports write through the canvas write entry. Whatever fails (a capture, a file that cannot
     be read, a refused write) goes to `refuseImport`, which undoes the request first */
  on('POST /api/canvases/:id/import', canvas('edit', loadWholeCanvas), async ({ canvas, user, actor, body, res }) => {
    try {
      const { importSitePages, assertPublicHttpUrl, isSameSiteUrl, MAX_SITE_PAGES } = await import('../importer.ts')
      if (!body.urls) {
        const { url = '' } = body
        /* Validate before consuming a rate-limit slot — typos shouldn't burn quota. */
        assertPublicHttpUrl(url)
        if (!takeImportSlot(user.id)) return TOO_MANY_IMPORTS
        const { frame } = await createImportedWebpageFrame({ canvasId: canvas.id, url, actor })
        return frame ?? refuse(404, 'canvas not found')
      }

      if (!body.urls.length) return refuse(400, 'select at least one page')
      if (body.urls.length > MAX_SITE_PAGES)
        return refuse(400, `a website import is limited to ${MAX_SITE_PAGES} pages`)
      /* Validate the whole batch before consuming a slot or opening Chromium. */
      const validated = body.urls.map((url) => assertPublicHttpUrl(url))
      const [first, ...rest] = validated
      if (first && rest.some((url) => !isSameSiteUrl(url, first)))
        return refuse(400, 'all selected pages must belong to the same website')
      if (!takeImportSlot(user.id)) return TOO_MANY_IMPORTS

      const captures = await importSitePages([...new Set(validated.map((url) => url.href))])
      const { frames, failures }: WebsiteImportResult = { frames: [], failures: [] }
      const rightmost = canvas.frames.reduce((right, frame) => Math.max(right, frame.x + frame.width), 0)
      const startX = canvas.frames.length ? rightmost + 80 : 120
      const columns = 3
      let column = 0
      let y = 120
      let rowHeight = 0

      for (const capture of captures) {
        if (!capture.page) {
          failures.push({ url: capture.url, error: capture.error ?? 'import failed' })
          continue
        }
        const imported = capture.page
        /* page by page: one refused is reported like a page that could not be captured, and
           the pages already landed stay */
        const landed = await landImportFrame('website import', canvas.id, {
          type: 'create-frame',
          input: {
            name: imported.title.slice(0, 80),
            x: startX + column * (imported.width + 80),
            y,
            width: imported.width,
            height: imported.height,
            html: imported.html,
          },
          actor,
        })
        if (!landed.ok || !landed.result) {
          failures.push({ url: capture.url, error: landed.ok ? 'canvas not found' : landed.error.message })
          continue
        }
        frames.push(landed.result)
        rowHeight = Math.max(rowHeight, imported.height)
        column++
        if (column === columns) {
          column = 0
          y += rowHeight + 80
          rowHeight = 0
        }
      }
      return { frames, failures }
    } catch (error) {
      return refuseImport(res, error, 'import failed')
    }
  })
}

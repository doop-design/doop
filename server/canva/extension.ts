import express from 'express'
import { z } from 'zod'
import { MAX_CANVA_FRAMES } from '../../shared/canvaLimits.ts'
import type { Actor, Canvas } from '../../shared/types.ts'
import { canvasPages, defaultPageId, pageFrames } from '../../shared/pages.ts'
import { canAccessCanvas, canEditCanvas } from '../access.ts'
import { resolveActor } from '../actions.ts'
import { createAsset, storeAsset } from '../assets.ts'
import { runImportWrite } from '../canvasWrites.ts'
import { env } from '../env.ts'
import type { ServerExtension } from '../extensions.ts'
import { transaction } from '../journal.ts'
import { store } from '../store.ts'
import { CanvaError, canvaDesignId, downloadCanvaDesign, readCanvaPageSizes, uploadCanvaDesign } from './cli.ts'
import { readCanvaPptx } from './readPptx.ts'
import { writeCanvaPptx } from './writePptx.ts'

const id = z.string().min(1).max(100)
const importInput = z.object({
  design: z.string().trim().min(1).max(2048),
  pageId: id.optional(),
  pages: z.array(z.int().positive()).min(1).max(MAX_CANVA_FRAMES).optional(),
})
const exportInput = z.object({
  frameIds: z.array(id).min(1).max(MAX_CANVA_FRAMES),
  title: z.string().trim().min(1).max(100).optional(),
})
const GAP = 80
const COLUMNS = 4
let busy = false

function enabled() {
  // The CLI uses the server OS user's account. Never offer it as shared credentials.
  return Boolean(env.DOOP_CANVA_LOCAL_USER_ID && (env.HOST === '127.0.0.1' || env.HOST === '::1'))
}

function allowed(userId: string | undefined) {
  return enabled() && userId === env.DOOP_CANVA_LOCAL_USER_ID
}

async function transfer<T>(operation: () => Promise<T>): Promise<T> {
  if (busy) throw new CanvaError('A Canva transfer is already running. Try again after it completes.')
  busy = true
  try {
    return await operation()
  } finally {
    busy = false
  }
}

function message(error: unknown) {
  return error instanceof CanvaError
    ? error.message
    : 'Canva conversion failed. The design may use unsupported content.'
}

async function importDesign(canvas: Canvas, input: z.infer<typeof importInput>, actor: Actor, userId: string) {
  const designId = canvaDesignId(input.design)
  const pageId = input.pageId ?? defaultPageId(canvas)
  if (!canvasPages(canvas).some((page) => page.id === pageId)) throw new CanvaError('The Doop page does not exist.')
  const pages = input.pages ? [...new Set(input.pages)].sort((a, b) => a - b) : undefined
  const pageSizes = await readCanvaPageSizes(designId, pages).catch(() => undefined)
  if (pageSizes && pageSizes.length > MAX_CANVA_FRAMES)
    throw new CanvaError(`Select up to ${MAX_CANVA_FRAMES} Canva pages at a time.`)
  const pptx = await downloadCanvaDesign(designId, pages)
  const writable = () => {
    const current = store.getCanvas(canvas.id)
    if (!current || !canEditCanvas(userId, current))
      throw new CanvaError('You no longer have edit access to this canvas.')
    return current
  }
  writable()
  const metadata = { canvasId: canvas.id, ownerId: userId, uploadedBy: actor.name }
  const warnings: string[] = []
  const slides = await readCanvaPptx(pptx, {
    pageSizes,
    onWarning: (warning) => warnings.push(warning),
    storeAsset: async (bytes, mime) => {
      writable()
      const asset =
        mime === 'font/otf' || mime === 'font/ttf'
          ? await storeAsset(bytes, { mime, ext: mime.slice('font/'.length) }, metadata)
          : await createAsset(bytes, metadata)
      return `/a/${asset.id}.${asset.ext}`
    },
  })
  if (!slides.length || slides.length > MAX_CANVA_FRAMES) {
    throw new CanvaError(`Select up to ${MAX_CANVA_FRAMES} Canva pages at a time.`)
  }
  return transaction(async () => {
    const current = writable()
    if (!canvasPages(current).some((page) => page.id === pageId)) {
      throw new CanvaError('The destination page was removed during import.')
    }
    const startX =
      pageFrames(current, pageId).reduce((right, frame) => Math.max(right, frame.x + frame.width), 40) + GAP
    let x = startX
    let y = 120
    let rowHeight = 0
    const frames = []
    for (const [index, slide] of slides.entries()) {
      const frame = await runImportWrite('Canva import', canvas.id, {
        type: 'create-frame',
        actor,
        input: { ...slide, name: `Canva · Page ${pages?.[index] ?? index + 1}`, pageId, x, y },
      })
      if (!frame) throw new CanvaError('Could not create the imported frame.')
      frames.push({ id: frame.id, name: frame.name, pageId })
      x += slide.width + GAP
      rowHeight = Math.max(rowHeight, slide.height)
      if ((index + 1) % COLUMNS === 0) {
        x = startX
        y += rowHeight + GAP
        rowHeight = 0
      }
    }
    return { mode: 'editable', frames, warnings: [...new Set(warnings)] }
  })
}

async function exportDesign(canvas: Canvas, input: z.infer<typeof exportInput>, userId: string) {
  const ids = [...new Set(input.frameIds)]
  const frames = await Promise.all(ids.map((frameId) => store.renderableFrame(frameId)))
  const first = frames[0]
  if (!first || !frames.every((frame) => frame?.canvasId === canvas.id)) {
    throw new CanvaError('Select frames from this canvas.')
  }
  const selected = frames.filter((frame) => frame !== undefined)
  if (selected.some((frame) => frame.width !== first.width || frame.height !== first.height)) {
    throw new CanvaError('All frames in one Canva design must have the same width and height.')
  }
  const warnings: string[] = []
  const pptx = await writeCanvaPptx(selected, (warning) => warnings.push(warning))
  const current = store.getCanvas(canvas.id)
  if (!current || !canAccessCanvas(userId, current)) throw new CanvaError('You no longer have access to this canvas.')
  const result = await uploadCanvaDesign(pptx, input.title ?? (canvas.name.slice(0, 100) || 'Doop design'))
  return { ...result, warnings }
}

export const canvaExtension: ServerExtension = {
  id: 'canva',
  connectionStatus: async (userId) => ({ configured: enabled(), connected: allowed(userId) }),
  canvasRouter: ({ requireCanvas, takeImportSlot, undoRequest }) => {
    const router = express.Router({ mergeParams: true })
    router.use((req, res, next) => {
      if (!allowed(req.user?.id)) return res.status(403).json({ error: 'Canva is not enabled for this Doop account.' })
      next()
    })
    router.post<{ id: string }>('/import', async (req, res) => {
      const canvas = requireCanvas(req, res, req.params.id, 'edit')
      if (!canvas || !req.user) return
      const input = importInput.safeParse(req.body)
      if (!input.success) return res.status(400).json({ error: 'Select a Canva design and up to 40 pages.' })
      if (!takeImportSlot(req.user.id)) return res.status(429).json({ error: 'Too many imports. Wait a minute.' })
      const { id: userId, name } = req.user
      try {
        res.json(await transfer(() => importDesign(canvas, input.data, resolveActor({ name, kind: 'user' }), userId)))
      } catch (error) {
        undoRequest(res)
        res.status(400).json({ error: message(error) })
      }
    })
    router.post<{ id: string }>('/export', async (req, res) => {
      const canvas = requireCanvas(req, res, req.params.id, 'view')
      if (!canvas || !req.user) return
      const input = exportInput.safeParse(req.body)
      if (!input.success) return res.status(400).json({ error: 'Select between 1 and 40 frames.' })
      if (!takeImportSlot(req.user.id)) return res.status(429).json({ error: 'Too many transfers. Wait a minute.' })
      const userId = req.user.id
      try {
        res.json(await transfer(() => exportDesign(canvas, input.data, userId)))
      } catch (error) {
        res.status(400).json({ error: message(error) })
      }
    })
    return router
  },
  registerMcpTools: (server, helpers) => {
    if (!allowed(helpers.ownerId) || !helpers.ownerId) return
    const ownerId = helpers.ownerId
    server.registerTool(
      'import_from_canva',
      {
        description: 'Import editable Canva pages into Doop as frames using the local Canva CLI.',
        inputSchema: importInput.extend({ canvas_id: id, agent_name: helpers.agentName }).shape,
      },
      async ({ canvas_id, agent_name, ...input }) => {
        const canvas = helpers.canvasFor(canvas_id, 'edit')
        if (!canvas) return helpers.noCanvas(canvas_id)
        if (!helpers.takeImportSlot(ownerId)) return helpers.err('Too many imports. Wait a minute.')
        try {
          return helpers.text(await transfer(() => importDesign(canvas, input, helpers.actorFrom(agent_name), ownerId)))
        } catch (error) {
          return helpers.err(message(error))
        }
      },
    )
    server.registerTool(
      'export_to_canva',
      {
        description: 'Send up to 40 same-size Doop frames to a new Canva design using the local Canva CLI.',
        inputSchema: exportInput.extend({ canvas_id: id }).shape,
      },
      async ({ canvas_id, ...input }) => {
        const canvas = helpers.canvasFor(canvas_id, 'view')
        if (!canvas) return helpers.noCanvas(canvas_id)
        if (!helpers.takeImportSlot(ownerId)) return helpers.err('Too many transfers. Wait a minute.')
        try {
          return helpers.text(await transfer(() => exportDesign(canvas, input, ownerId)))
        } catch (error) {
          return helpers.err(message(error))
        }
      },
    )
  },
}

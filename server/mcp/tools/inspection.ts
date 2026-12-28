import * as actions from '../../actions.ts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { frameScreenshotParameters, TOOL_SHAPES } from '../../agentToolShapes.ts'
import { inspectFrame } from '../../screenshot.ts'
import { inspectFrames, problemsOnly } from '../../frameInspections.ts'
import { MAX_INSPECTED_FRAMES, renderedHeight } from '../../renderLimits.ts'
import { stampRender } from '../../frameCompose.ts'
import { renderStamp } from '../../styleVersion.ts'
import { cacheCapture, frameScreenshot } from '../../previews.ts'
import { canvasPages, pageFrames } from '../../../shared/pages.ts'
import type { Frame } from '../../../shared/types.ts'
import { text, err, attachPreview } from '../responses.ts'
import { agentName, type ToolContext } from '../context.ts'

/** Tells the agent a very tall frame's screenshot stops short of its bottom. */
function croppedNote(frame: Frame, scale: number): string {
  const height = renderedHeight(frame, scale)
  return height < Math.round(frame.height) ? ` — cropped to the top ${height}px (pixel budget)` : ''
}

/* inspect_frame's canvas_id is no call context here: it asks for every frame of the canvas */
const CANVAS_TO_INSPECT = z
  .string()
  .optional()
  .describe(
    `Without frame_id or frame_ids: checks every frame of this canvas the same way, ${MAX_INSPECTED_FRAMES} frames a call (next_after says where the next call starts)`,
  )

const NOTHING_TO_INSPECT =
  'name what to inspect: frame_id, frame_ids, or canvas_id for every frame of a canvas (with page_id, of one page)'

export function registerInspectionTools(server: McpServer, ctx: ToolContext): void {
  const { actorFrom, canvasFor, frameFor, noCanvas, noFrame, withFeedbackNotice, arrive, previewMeta, embedsCard } = ctx

  /** The frames a call names without frame_id: the ones it lists, or a canvas's (one page's) from `after` on, as
   *  many as one call renders. `summary` is what the answer says about the frames it left out. */
  const namedFrames = async (named: {
    frame_ids?: string[]
    canvas_id?: string
    page_id?: string
    after?: string
  }): Promise<
    { refused: ReturnType<typeof err> } | { frames: Frame[]; canvasIds: string[]; summary: Record<string, unknown> }
  > => {
    if (named.frame_ids) {
      const frames: Frame[] = []
      const missing: string[] = []
      for (const id of new Set(named.frame_ids)) {
        const frame = await frameFor(id, 'view')
        if (frame) frames.push(frame)
        else missing.push(id)
      }
      if (!frames.length) return { refused: noFrame(named.frame_ids[0] ?? '') }
      const canvasIds = [...new Set(frames.map((frame) => frame.canvasId))]
      return { frames, canvasIds, summary: missing.length ? { missing } : {} }
    }
    if (!named.canvas_id) return { refused: err(NOTHING_TO_INSPECT) }
    const canvas = await canvasFor(named.canvas_id, 'view')
    if (!canvas) return { refused: noCanvas(named.canvas_id) }
    if (named.page_id && !canvasPages(canvas).some((page) => page.id === named.page_id))
      return { refused: err(`No page ${named.page_id} on this canvas. Its pages are listed by get_canvas.`) }
    const all = named.page_id ? pageFrames(canvas, named.page_id) : canvas.frames
    const start = named.after ? all.findIndex((frame) => frame.id === named.after) + 1 : 0
    if (named.after && !start)
      return { refused: err(`no frame ${named.after} among these frames: start again without after`) }
    const frames = all.slice(start, start + MAX_INSPECTED_FRAMES)
    const remaining = all.length - start - frames.length
    return {
      frames,
      canvasIds: [canvas.id],
      summary: { total: all.length, ...(remaining ? { remaining, next_after: frames.at(-1)?.id } : {}) },
    }
  }

  server.registerTool(
    'inspect_frame',
    {
      title: 'Inspect a rendered frame',
      description:
        "Render a frame and read it as data rather than pixels: the design in use (colors, backgrounds, fonts, sizes, radii, shadows, CSS variables), an outline of its key elements with text, box (design px) and computed style, and `problems`: content past the frame's edge, text cut off by its box, and text or controls overlapping. Problems are candidates to check against the screenshot: a deliberate overlap (stacked avatars, a label on a photo) or a clipped preview is fine as it is. Pass selectors to report on those elements instead of the automatic outline (a data-doop-id, a class, any CSS selector). Use it with get_frame_screenshot to pin down what looks wrong, and before editing a large frame.",
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        ...TOOL_SHAPES.inspect_frame,
        canvas_id: CANVAS_TO_INSPECT,
        agent_name: agentName.optional(),
      },
    },
    async ({ frame_id, selectors, problems_only, agent_name, ...many }) => {
      const actor = agent_name ? actorFrom(agent_name) : undefined
      if ((frame_id !== undefined || many.frame_ids) && (many.page_id !== undefined || many.after !== undefined))
        return err('page_id and after apply only to canvas_id, without frame_id or frame_ids')
      if (frame_id === undefined || many.frame_ids) {
        if (frame_id !== undefined) return err('pass frame_id or frame_ids, not both')
        if (selectors?.length) return err('selectors report on one frame: pass them with frame_id')
        const named = await namedFrames(many)
        if ('refused' in named) return named.refused
        for (const canvasId of named.canvasIds) arrive(canvasId, agent_name)
        const report = await inspectFrames(named.frames)
        const result = text(JSON.stringify({ ...report, ...named.summary }))
        for (const canvasId of named.canvasIds) {
          const start = result.content.length
          await withFeedbackNotice(result, canvasId, actor)
          /* A notice says “this canvas”. Identify it when the batch spans more than one. */
          if (named.canvasIds.length > 1)
            for (const block of result.content.slice(start)) block.text = `Canvas ${canvasId} — ${block.text}`
        }
        return result
      }
      const f = await frameFor(frame_id, 'view')
      if (!f) return noFrame(frame_id)
      arrive(f.canvasId, agent_name)
      try {
        const inspection = await inspectFrame({ ...f }, { selectors })
        const status = actions.frameStatusView(f)
        return await withFeedbackNotice(
          problems_only
            ? text(JSON.stringify({ ...problemsOnly(inspection, !!selectors?.length), ...status }))
            : text({ ...inspection, ...status }),
          f.canvasId,
          actor,
        )
      } catch (e) {
        return err(e instanceof Error ? e.message : 'inspection failed')
      }
    },
  )

  server.registerTool(
    'get_frame_screenshot',
    {
      title: 'Screenshot a frame',
      _meta: previewMeta('Rendering the frame…', 'Frame rendered'),
      description:
        'Render a frame and return a screenshot of it (a JPEG) — this is how you SEE your design. Always review your work with this after creating or updating a frame, then fix what looks wrong (spacing, overflow, contrast, alignment) and check again. Iterate until it actually looks good, not just until the HTML seems right.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        ...frameScreenshotParameters.shape,
        scale: z
          .literal([1, 2])
          .optional()
          .describe('Device scale factor: 1 (default) or 2 for a retina-resolution image'),
        agent_name: agentName.optional(),
      },
    },
    async ({ frame_id, scale, delay_ms: delayMs, finish_animations: finishAnimations, agent_name }) => {
      const live = await frameFor(frame_id, 'view')
      if (!live) return noFrame(frame_id)
      arrive(live.canvasId, agent_name)
      /* a snapshot, so the picture and the text beside it are of one version: an edit landing
         while Chromium renders is not in either */
      const f = { ...live }
      try {
        const stamp = embedsCard && delayMs !== undefined ? stampRender(renderStamp(f), f) : undefined
        const image = await frameScreenshot(f, scale ?? 1, { finishAnimations, delayMs })
        const timing = delayMs === undefined ? '' : `, ${delayMs} ms delay`
        const result = await withFeedbackNotice(
          {
            content: [
              { type: 'image' as const, data: image.toString('base64'), mimeType: 'image/jpeg' },
              {
                type: 'text' as const,
                text: `Screenshot of “${f.name}” (${f.width}×${f.height}@${scale ?? 1}x, html ${f.html.length} bytes${timing})${croppedNote(f, scale ?? 1)}`,
              },
            ],
          },
          f.canvasId,
          agent_name ? actorFrom(agent_name) : undefined,
        )
        if (!embedsCard) return result
        const response = attachPreview(result, f.canvasId, [f], finishAnimations === false ? 'link' : 'image')
        if (stamp) response.structuredContent.frames[0]!.image_url = cacheCapture(f, image, stamp)
        return response
      } catch (e) {
        return err(`screenshot failed: ${e instanceof Error ? e.message : String(e)}`)
      }
    },
  )
}

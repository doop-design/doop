import { inspectFrameInstances, inspectInstances } from '../../agentPropertyEdits.ts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { store } from '../../store.ts'
import { composedHtml } from '../../frameCompose.ts'
import { TOOL_SHAPES } from '../../agentToolShapes.ts'
import { runCanvasWrite } from '../../canvasWrites.ts'
import { FIT_NEEDS_HTML, fitWrittenFrame, updateFrameMetaWithFit } from '../../frameFit.ts'
import { imagesForFrames } from '../../assets.ts'
import { COMPOSE_CHECK } from '../../guide.ts'
import { compactFrameHtml, frameEditProblem, unbalancedProblem, instancesIn } from '../../componentActions.ts'
import { frameSummary } from '../../canvasOverview.ts'
import { streamChunkNotes } from '../../componentTools.ts'
import { componentSystemPlan } from '../../reuseNotes.ts'
import { DOOP_ATTR } from '../../../shared/doopAttrs.ts'
import {
  text,
  textWithNudge,
  REVIEW_NUDGE,
  withEscapeNote,
  withComponentNotes,
  withFitNote,
  withNotesFirst,
  err,
  withGuidelinesNudge,
} from '../responses.ts'
import { agentName, type ToolContext } from '../context.ts'

export function registerFrameTools(server: McpServer, ctx: ToolContext): void {
  const {
    actorFrom,
    canvasFor,
    frameFor,
    noCanvas,
    noFrame,
    withFeedback,
    withFeedbackNotice,
    withStatusNudge,
    arrive,
    previewMeta,
    withPreview,
  } = ctx

  server.registerTool(
    'create_frame',
    {
      title: 'Create a frame',
      /* no preview card: in the streaming flow the frame is empty here, and
         a card that shows a blank artboard never updates (append_frame_html
         has no card either). The review screenshot after the stream is the
         first card the person sees. */
      description:
        'Create a frame on a canvas with an HTML design (auto-placed if x/y omitted). Use <doop-use> for canvas components. ' +
        COMPOSE_CHECK,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        canvas_id: z.string(),
        ...TOOL_SHAPES.create_frame,
        agent_name: agentName,
      },
    },
    async ({ canvas_id, pageId, name, html, x, y, width, height, fit_to_content, agent_name }) => {
      if (!(await canvasFor(canvas_id, 'edit'))) return noCanvas(canvas_id)
      if (fit_to_content && !html.trim()) return err(FIT_NEEDS_HTML)
      const created = await runCanvasWrite(canvas_id, {
        type: 'create-frame',
        input: { name, pageId, html, x, y, width, height },
        actor: actorFrom(agent_name),
        inline: 'mcp',
      })
      if (created && 'inline' in created) return err(created.inline)
      if (!created) return noCanvas(canvas_id)
      const fit = fit_to_content ? await fitWrittenFrame(created, fit_to_content, actorFrom(agent_name)) : undefined
      const frame = fit?.frame ?? created
      const canvas = store.getCanvas(canvas_id)
      const result = withFitNote(
        withComponentNotes(
          withEscapeNote(
            frame.html.length > 0
              ? textWithNudge({ ok: true, frame: frameSummary(frame) }, REVIEW_NUDGE)
              : canvas
                ? textWithNudge({ ok: true, frame: frameSummary(frame) }, componentSystemPlan(canvas))
                : text({ ok: true, frame: frameSummary(frame) }),
            html,
          ),
          frame,
          { review: frame.html.length > 0 },
        ),
        fit,
      )
      return withGuidelinesNudge(
        await withStatusNudge(
          await withFeedback(result, canvas_id, actorFrom(agent_name)),
          canvas_id,
          actorFrom(agent_name),
        ),
        canvas_id,
        actorFrom(agent_name),
      )
    },
  )

  server.registerTool(
    'get_frame',
    {
      title: 'Get a frame and its HTML',
      description:
        'Get a frame including its HTML. Component instances come back as <doop-use> (see the Components section of the guide), and `instances` lists each with its id, props and overridden parts. Write them back the same way.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        frame_id: z.string(),
        inspect_instances: inspectInstances.optional(),
        expand_components: z
          .boolean()
          .optional()
          .describe('true = every instance written out in full, for when you must read what is rendered'),
        agent_name: agentName.optional(),
      },
    },
    async ({ frame_id, expand_components, agent_name, inspect_instances }) => {
      const f = await frameFor(frame_id, 'view')
      if (!f) return noFrame(frame_id)
      arrive(f.canvasId, agent_name)
      if (inspect_instances) {
        const read = inspectFrameInstances(f, inspect_instances)
        if (read.error) return err(read.error)
        return withFeedbackNotice(text(read), f.canvasId, agent_name ? actorFrom(agent_name) : undefined)
      }
      const instances = f.html.includes(DOOP_ATTR.instance) ? instancesIn(f) : []
      const images = (await imagesForFrames([f.id])).get(f.id)
      return await withFeedbackNotice(
        text({
          ...frameSummary(f, images),
          /* the full form is the document as rendered: the canvas's component stylesheets
             and token values composed in (server/frameCompose.ts) */
          html: expand_components ? composedHtml(f.canvasId, f.html) : compactFrameHtml(f),
          ...(instances.length ? { instances } : {}),
        }),
        f.canvasId,
        agent_name ? actorFrom(agent_name) : undefined,
      )
    },
  )

  server.registerTool(
    'set_frame_html',
    {
      title: 'Replace a frame’s HTML',
      _meta: previewMeta('Redesigning the frame…', 'Frame redesigned'),
      description: 'Replace a frame’s full HTML document in one shot (keep data-doop-* attributes). ' + COMPOSE_CHECK,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        ...TOOL_SHAPES.set_frame_html,
        agent_name: agentName,
      },
    },
    async ({ frame_id, html, fit_to_content, agent_name }) => {
      const current = await frameFor(frame_id, 'edit')
      if (!current) return noFrame(frame_id)
      /* refused there if it adds inline data: every form the agent may have read the frame in
         counts as what it already held, so a rewrite of the full form carries over what the
         canvas supplies to it (server/canvasWrites.ts) */
      const written = await runCanvasWrite(current.canvasId, {
        type: 'write-frame',
        frameId: frame_id,
        patch: { html },
        actor: actorFrom(agent_name),
        replace: true,
        inline: 'mcp',
      })
      if (written && 'inline' in written) return err(written.inline)
      if (!written) return noFrame(frame_id)
      const fit = fit_to_content ? await fitWrittenFrame(written, fit_to_content, actorFrom(agent_name)) : undefined
      const frame = fit?.frame ?? written
      return withPreview(
        withGuidelinesNudge(
          await withStatusNudge(
            await withFeedback(
              withFitNote(
                withComponentNotes(
                  withEscapeNote(textWithNudge({ ok: true, frame: frameSummary(frame) }, REVIEW_NUDGE), html),
                  frame,
                  { review: true },
                ),
                fit,
              ),
              frame.canvasId,
              actorFrom(agent_name),
            ),
            frame.canvasId,
            actorFrom(agent_name),
          ),
          frame.canvasId,
          actorFrom(agent_name),
        ),
        frame.canvasId,
        [frame],
      )
    },
  )
}

export function registerFrameEditTools(server: McpServer, ctx: ToolContext): void {
  const { actorFrom, frameFor, noFrame, withFeedback, withStatusNudge, previewMeta, withPreview } = ctx

  server.registerTool(
    'append_frame_html',
    {
      title: 'Stream HTML into a frame',
      description:
        'Stream HTML into a frame section by section (start=true on first chunk, done=true on last; keep data-doop-* attributes). ' +
        COMPOSE_CHECK,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        frame_id: z.string(),
        html_chunk: z
          .string()
          .describe('The next piece of HTML, appended to what has been sent so far. Raw markup — never escaped.'),
        start: z.boolean().optional().describe('true on the first chunk — clears the frame and starts the live stream'),
        done: z.boolean().optional().describe('true on the final chunk — ends the live stream'),
        agent_name: agentName,
      },
    },
    async ({ frame_id, html_chunk, start, done, agent_name }) => {
      const current = await frameFor(frame_id, 'edit')
      if (!current) return noFrame(frame_id)
      /* refused there if the chunk adds inline data, read joined to the end of the stream so
         far, with the wording for a chunk that only completes a block (server/canvasWrites.ts) */
      const appended = await runCanvasWrite(current.canvasId, {
        type: 'append-frame-html',
        frameId: frame_id,
        chunk: html_chunk,
        actor: actorFrom(agent_name),
        ...(start !== undefined ? { start } : {}),
        ...(done !== undefined ? { done } : {}),
        inline: 'mcp',
      })
      if (!appended.ok && 'inline' in appended) return err(appended.inline)
      if (!appended.ok) return noFrame(frame_id)
      const frame = appended.frame
      const result = withNotesFirst(
        done
          ? textWithNudge(
              { ok: true, streaming: false, htmlBytes: frame.html.length },
              `Stream complete. ${REVIEW_NUDGE}`,
            )
          : text({ ok: true, streaming: true, htmlBytes: frame.html.length }),
        streamChunkNotes(frame, { start, done }),
      )
      /* nudge only on the first chunk — mid-stream results should stay lean.
         The escape check rides along: the opening chunk decides the stream. */
      const nudged = start
        ? withGuidelinesNudge(withEscapeNote(result, html_chunk), frame.canvasId, actorFrom(agent_name))
        : result
      return await withStatusNudge(
        await withFeedback(nudged, frame.canvasId, actorFrom(agent_name)),
        frame.canvasId,
        actorFrom(agent_name),
      )
    },
  )

  server.registerTool(
    'edit_frame_html',
    {
      title: 'Edit a frame’s HTML in place',
      _meta: previewMeta('Editing the frame…', 'Frame edited'),
      description:
        'Targeted find-and-replace in a frame’s HTML (old_str must match once; keep data-doop-* attributes and balanced <doop-use>/<template> tags).',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        ...TOOL_SHAPES.edit_frame_html,
        agent_name: agentName,
      },
    },
    async ({ frame_id, old_str, new_str, agent_name }) => {
      const f = await frameFor(frame_id, 'edit')
      if (!f) return noFrame(frame_id)
      /* matched in whichever form the text was copied from, and checked for inline data the
         frame did not hold, where the frame's writes are run (server/canvasWrites.ts) */
      const edited = await runCanvasWrite(f.canvasId, {
        type: 'edit-frame-html',
        frameId: frame_id,
        find: old_str,
        replace: new_str,
        actor: actorFrom(agent_name),
        inline: 'mcp',
      })
      if (!edited.ok) {
        if ('missing' in edited) return noFrame(frame_id)
        if ('unbalanced' in edited) return err(unbalancedProblem(edited.unbalanced, 'old_str', 'new_str'))
        return err('inline' in edited ? edited.inline : frameEditProblem(edited.problem, 'old_str', 'get_frame'))
      }
      const frame = edited.frame
      return withPreview(
        await withStatusNudge(
          await withFeedback(
            withComponentNotes(textWithNudge({ ok: true, frame: frameSummary(frame) }, REVIEW_NUDGE), frame),
            frame.canvasId,
            actorFrom(agent_name),
          ),
          frame.canvasId,
          actorFrom(agent_name),
        ),
        frame.canvasId,
        [frame],
      )
    },
  )

  server.registerTool(
    'update_frame',
    {
      title: 'Rename, move or resize a frame',
      _meta: previewMeta('Updating the frame…', 'Frame updated'),
      description: 'Update a frame’s name, x/y, width/height (or fit_to_content), rotation, pageId, or locked state.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        ...TOOL_SHAPES.update_frame,
        agent_name: agentName,
      },
    },
    async ({ frame_id, agent_name, fit_to_content, ...patch }) => {
      const found = await frameFor(frame_id, 'edit')
      const canvas = found && store.getCanvas(found.canvasId)
      if (!canvas) return noFrame(frame_id)
      const updated = await updateFrameMetaWithFit(canvas, frame_id, patch, fit_to_content, actorFrom(agent_name))
      if (!updated.ok) return err(updated.error)
      const { frame } = updated.value
      const result = withFitNote(text({ ok: true, frame: frameSummary(frame) }), updated.value)
      return withPreview(await withFeedback(result, frame.canvasId, actorFrom(agent_name)), frame.canvasId, [frame])
    },
  )
}

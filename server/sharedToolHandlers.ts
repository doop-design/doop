import type { z } from 'zod'
import * as actions from './actions.ts'
import type { SharedToolName, TOOL_SHAPES } from './agentToolShapes.ts'
import { canvasOverview } from './canvasOverview.ts'
import { FrameVersionConflict, runCanvasWrite } from './canvasWrites.ts'
import { captureFeature, captureTokenResults } from './featureEvents.ts'
import type { Surface } from './inlineData.ts'
import { addPage, pageList, savePages } from './pageTools.ts'
import { prototypeReport, prototypeUrl, setPrototypeStart } from './prototypeTools.ts'
import { checkShaderInChrome } from './shaderCheck.ts'
import { customShaderInfo } from '../shared/customShaders.ts'
import { withShaderDef } from '../shared/shaderMarkup.ts'
import { canvasShaders, checkShaderDef, editShader, listShaders, shaderAnswer } from './shaderTools.ts'
import { store } from './store.ts'
import { agentKeyOf } from '../shared/agentIdentity.ts'
import type { CanvasRole } from '../shared/canvasRole.ts'
import {
  describeTokens,
  tokensCss,
  tokensMarkdown,
  tokensNamed,
  tokensTailwind,
  type TokenResult,
} from '../shared/designTokens.ts'
import { samePages } from '../shared/pages.ts'
import type { Actor, Canvas } from '../shared/types.ts'

/**
 * One handler for each simple tool that MCP agents (server/mcp.ts) and the Doop Agent (server/resident.ts) both
 * call: it does the work and says what to answer, so the two get the same answer. Each surface keeps only what it
 * does around any call: MCP checks the account may use the canvas and adds the feedback waiting for the agent; the
 * Doop Agent counts what its run delivered. The input is already checked against the tool's shape
 * (agentToolShapes.ts) on both. Tools that stream, render or keep run state of their own keep a handler per surface.
 */

interface SharedToolContext {
  canvas: Canvas
  actor: Actor
  /** the account the agent works for, whose feature events these are */
  userId: string | undefined
  surface: Surface
  /** the canvas is read for reference while the agent designs on another (a Doop Agent run reading past its own) */
  reference?: boolean
}

type SharedToolOutcome =
  | {
      ok: true
      /** JSON, or text a tool answers in a format of its own (get_tokens as CSS) */
      data: string | Record<string, unknown>
      /** What a run that made the call delivered (server/resident.ts `deliveredWork`): the call changed how the canvas
       *  is organised (its name, its pages), or wrote this many tokens. */
      arranged?: boolean
      tokenWrites?: number
      /** frames whose design the call changed, which a Doop Agent run must look at before it finishes
       *  (server/changeChecks.ts) */
      changedFrames?: string[]
    }
  | { ok: false; error: string }

type SharedToolInput<Name extends SharedToolName> = z.output<z.ZodObject<(typeof TOOL_SHAPES)[Name]>>

interface SharedToolHandler<Name extends SharedToolName> {
  /** what the account needs on the canvas: a read needs only to view it */
  access: CanvasRole
  run(input: SharedToolInput<Name>, context: SharedToolContext): SharedToolOutcome | Promise<SharedToolOutcome>
}

/** The token writes that took: a run that made one delivered work. */
export function tokenWritesIn(results: readonly TokenResult[]): number {
  return results.filter((r) => r.result !== 'error').length
}

/** A frame id given to clear: null, or the empty string the Doop Agent cleared with before it took null. */
const frameIdOrNull = (given: string | null): string | null => given?.trim() || null

const HANDLERS: { [Name in SharedToolName]?: SharedToolHandler<Name> } = {
  update_canvas: {
    access: 'edit',
    run({ name }, { canvas, actor }) {
      const before = canvas.name
      const renamed = actions.renameCanvas(canvas.id, name, actor)
      if (!renamed) return { ok: false, error: `canvas ${canvas.id} not found` }
      return { ok: true, data: { ok: true, id: renamed.id, name: renamed.name }, arranged: renamed.name !== before }
    },
  },
  create_canvas_page: {
    access: 'edit',
    run({ name }, { canvas, actor }) {
      const created = addPage(canvas.id, name, actor)
      if (!created.ok) return created
      return { ok: true, data: { ok: true, ...created.value }, arranged: true }
    },
  },
  set_canvas_pages: {
    access: 'edit',
    run({ expectedPages, pages }, { canvas, actor }) {
      const before = pageList(canvas)
      const saved = savePages(canvas, expectedPages, pages, actor)
      if (!saved.ok) return saved
      return { ok: true, data: { ok: true, pages: saved.value }, arranged: !samePages(before, saved.value) }
    },
  },
  get_prototype: {
    access: 'view',
    run(_input, { canvas }) {
      return { ok: true, data: prototypeReport(canvas) }
    },
  },
  set_canvas_thumbnail: {
    access: 'edit',
    run({ frame_id }, { canvas, actor }) {
      const saved = actions.setCanvasThumbnail(canvas.id, frameIdOrNull(frame_id), actor)
      if (!saved) return { ok: false, error: `no frame ${frame_id} on canvas ${canvas.id}` }
      return { ok: true, data: { ok: true, thumbnailFrameId: saved.thumbnailFrameId ?? null } }
    },
  },
  set_prototype_start: {
    access: 'edit',
    run({ pageId, frame_id }, { canvas, actor, userId, surface }) {
      const frameId = frameIdOrNull(frame_id)
      const result = setPrototypeStart(canvas, pageId || undefined, frameId, actor)
      if (!result.ok) return result
      captureFeature(userId, 'prototype_start_set', surface, { canvas_id: canvas.id, cleared: frameId === null })
      return { ok: true, data: { ok: true, pages: result.pages, prototype_url: prototypeUrl(canvas.id) } }
    },
  },
  list_shaders: {
    access: 'view',
    run({ shader }, { canvas }) {
      return listShaders(shader, canvasShaders(canvas.frames))
    },
  },
  create_shader: {
    access: 'edit',
    async run(input, { canvas, actor, userId, surface }) {
      const frame = store.getFrame(input.frame_id)
      if (!frame || frame.canvasId !== canvas.id)
        return { ok: false, error: `no frame ${input.frame_id} on canvas ${canvas.id}` }
      const def = checkShaderDef(input)
      if (!def.ok) return def
      const existing = canvasShaders(canvas.frames).get(def.id)
      /* the same definition, however a save since has spelled its tag */
      const same =
        existing && JSON.stringify(existing.info) === JSON.stringify(customShaderInfo(def.id, def.meta, def.source))
      if (existing && !same && !input.replace) {
        return {
          ok: false,
          error: `this canvas already has a shader "${def.id}" (in ${existing.frames.length} frame(s)): pass replace: true to change it in every one, or pick another id`,
        }
      }
      const checked = await checkShaderInChrome(frame, def.id, def.tag)
      if (!checked.ok) return { ok: false, error: `the shader did not compile and draw: ${checked.error}` }
      /* the frame named, and with replace every frame carrying the old definition, each at the version it was read */
      const targets = [...new Set([frame.id, ...(input.replace && existing ? existing.frames : [])])]
      const written: string[] = []
      const skipped: string[] = []
      for (const id of targets) {
        const target = store.getFrame(id)
        if (!target || target.canvasId !== canvas.id) continue
        const html = withShaderDef(target.html, def.id, def.tag)
        if (html === target.html) continue
        try {
          const result = await runCanvasWrite(canvas.id, {
            type: 'write-frame',
            frameId: id,
            patch: { html },
            actor,
            ifUpdatedAt: target.updatedAt,
            inline: surface,
          })
          if (result && 'inline' in result) return { ok: false, error: result.inline }
          if (result) written.push(id)
        } catch (e) {
          if (!(e instanceof FrameVersionConflict)) throw e
          skipped.push(id)
        }
      }
      captureFeature(userId, 'shader_created', surface, { canvas_id: canvas.id, replaced: !!existing && !same })
      return {
        ok: true,
        data: {
          ok: true,
          shader: def.id,
          name: def.meta.name,
          checked: checked.checked,
          notes: checked.notes,
          frames: written,
          ...(skipped.length
            ? {
                skipped,
                skipped_note: 'these frames changed while the shader was being written: call create_shader again',
              }
            : {}),
          next: `set_shader with shader "${def.id}" on an element of ${frame.id} (or of any frame on the canvas: set_shader copies the definition in), then get_frame_screenshot`,
        },
        changedFrames: written,
      }
    },
  },
  set_shader: {
    access: 'edit',
    async run({ frame_id, element_id, selector, shader, preset, params, replace }, { canvas, actor, userId, surface }) {
      const frame = store.getFrame(frame_id)
      if (!frame || frame.canvasId !== canvas.id)
        return { ok: false, error: `no frame ${frame_id} on canvas ${canvas.id}` }
      if (!element_id === !selector) return { ok: false, error: 'pass exactly one of element_id or selector' }
      const target = element_id ? { elementId: element_id.trim() } : { selector: selector!.trim() }
      /* a custom shader another frame defines comes along with it */
      const borrowed = shader ? canvasShaders(canvas.frames).get(shader.trim())?.tag : undefined
      const edit = editShader(frame.html, target, { shader, preset, params, replace, borrowed })
      if (!edit.ok) return edit
      const answer = { ok: true, frame_id, ...shaderAnswer(edit.shader, edit.params) }
      if (!edit.changed) return { ok: true, data: { ...answer, unchanged: true } }
      try {
        /* written only while the frame is still the one the edit was made against */
        const written = await runCanvasWrite(canvas.id, {
          type: 'write-frame',
          frameId: frame_id,
          patch: { html: edit.html },
          actor,
          ifUpdatedAt: frame.updatedAt,
          inline: surface,
        })
        if (written && 'inline' in written) return { ok: false, error: written.inline }
        if (!written) return { ok: false, error: `no frame ${frame_id} on canvas ${canvas.id}` }
      } catch (e) {
        if (e instanceof FrameVersionConflict) {
          return { ok: false, error: 'the frame changed while the shader was being set: call set_shader again' }
        }
        throw e
      }
      captureFeature(userId, 'shader_set', surface, { canvas_id: canvas.id, shader: edit.shader?.id ?? null })
      return { ok: true, data: answer, changedFrames: [frame_id] }
    },
  },
  set_status: {
    access: 'edit',
    async run({ status }, { canvas, actor }) {
      await actions.setAgentStatus(canvas.id, actor, status)
      return { ok: true, data: { ok: true, status: status.trim() || null } }
    },
  },
  set_guidelines: {
    access: 'edit',
    run({ name, markdown, title }, { canvas, actor }) {
      try {
        const doc = actions.setGuideline(canvas.id, name, markdown, actor, undefined, title)
        if (doc === undefined) return { ok: false, error: `canvas ${canvas.id} not found` }
        /* it wrote them, so it has read them: only MCP's nudge to read the guidelines first looks (server/mcp.ts) */
        actions.markGuidelinesSeen(canvas.id, agentKeyOf(actor))
        return {
          ok: true,
          data: doc
            ? { ok: true, name: doc.name, title: actions.guidelineTitle(doc), bytes: doc.markdown.length }
            : { ok: true, deleted: true },
        }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : 'invalid guideline doc' }
      }
    },
  },
  get_canvas: {
    access: 'view',
    async run(input, { canvas, surface, reference }) {
      const overview = await canvasOverview(canvas, input, surface, { reference })
      return overview.ok ? { ok: true, data: overview.data } : overview
    },
  },
  get_tokens: {
    access: 'view',
    run({ types, name_pattern, format }, { canvas }) {
      let tokens = store.getTokens(canvas.id)
      const themes = store.getTokenThemes(canvas.id)
      if (types?.length) tokens = tokens.filter((t) => types.includes(t.type))
      if (name_pattern) tokens = tokensNamed(tokens, name_pattern)
      if (!tokens.length)
        return {
          ok: true,
          data: {
            tokens: [],
            note: 'No design tokens match. Add some with create_tokens when a brief names a palette, spacing scale or type ramp, and use them as var(--name).',
          },
        }
      if (format === 'css') return { ok: true, data: tokensCss(tokens, themes) }
      if (format === 'tailwind') return { ok: true, data: tokensTailwind(tokens, themes) }
      if (format === 'markdown') return { ok: true, data: tokensMarkdown(tokens, themes) }
      return { ok: true, data: { tokens: describeTokens(tokens), ...(themes.length ? { themes } : {}) } }
    },
  },
  create_tokens: {
    access: 'edit',
    async run({ tokens }, { canvas, actor, userId, surface }) {
      const written = await runCanvasWrite(canvas.id, { type: 'create-tokens', tokens, actor })
      if (!written) return { ok: false, error: `canvas ${canvas.id} not found` }
      captureTokenResults(userId, canvas.id, surface, written.results)
      return { ok: true, data: { results: written.results }, tokenWrites: tokenWritesIn(written.results) }
    },
  },
  set_tokens: {
    access: 'edit',
    async run({ tokens }, { canvas, actor, userId, surface }) {
      const edits = tokens.map(({ new_name, ...rest }) => ({
        ...rest,
        ...(new_name !== undefined ? { newName: new_name } : {}),
      }))
      const written = await runCanvasWrite(canvas.id, { type: 'set-tokens', edits, actor })
      if (!written) return { ok: false, error: `canvas ${canvas.id} not found` }
      captureTokenResults(userId, canvas.id, surface, written.results)
      return { ok: true, data: { results: written.results }, tokenWrites: tokenWritesIn(written.results) }
    },
  },
  set_token_themes: {
    access: 'edit',
    async run({ themes, renames }, { canvas, actor, userId, surface }) {
      try {
        const set = await runCanvasWrite(canvas.id, { type: 'set-token-themes', themes, renames, actor })
        if (!set) return { ok: false, error: `canvas ${canvas.id} not found` }
        captureFeature(userId, 'token_themes_set', surface, { canvas_id: canvas.id, theme_count: set.themes.length })
        return { ok: true, data: { ok: true, themes: set.themes }, tokenWrites: 1 }
      } catch (e) {
        /* only a refusal of the list; anything else fails the tool call, its writes undone */
        if (e instanceof actions.TokenThemesError) return { ok: false, error: e.message }
        throw e
      }
    },
  },
  resolve_comment: {
    access: 'comment',
    async run({ comment_id }, { canvas, actor }) {
      const missing = { ok: false, error: `no comment with id ${comment_id} on this canvas` } as const
      const found = await actions.comment(comment_id)
      if (!found || found.canvasId !== canvas.id) return missing
      const alreadyResolved = found.resolvedAt !== undefined
      const resolved = await actions.resolveComment(comment_id, actor.name)
      if (!resolved) return missing
      return {
        ok: true,
        data: {
          ok: true,
          id: resolved.id,
          alreadyResolved,
          resolvedBy: resolved.resolvedBy,
          resolvedAt: resolved.resolvedAt ? new Date(resolved.resolvedAt).toISOString() : undefined,
        },
      }
    },
  },
  save_decision: {
    access: 'edit',
    run({ decision }, { canvas, actor }) {
      try {
        const saved = actions.recordChatDecision(canvas.id, decision, actor)
        if (saved === undefined) return { ok: false, error: `no canvas with id ${canvas.id}` }
        return {
          ok: true,
          data: saved
            ? { ok: true, note: 'Saved to the canvas Memory. Recurring preferences become suggested style rules.' }
            : { ok: true, note: 'Already in Memory — this exact decision was recorded before.' },
        }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : 'invalid decision' }
      }
    },
  },
}

/** A handler with its input type erased: the surface checked the input against the tool's shape before calling. */
type CheckedHandler = {
  access: CanvasRole
  run(input: Record<string, unknown>, context: SharedToolContext): SharedToolOutcome | Promise<SharedToolOutcome>
}

/** The shared handler of a tool, if it has one. */
export function sharedToolHandler(name: string): CheckedHandler | undefined {
  return Object.hasOwn(HANDLERS, name) ? (HANDLERS[name as SharedToolName] as CheckedHandler | undefined) : undefined
}

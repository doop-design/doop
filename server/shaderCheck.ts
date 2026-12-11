import type { ShaderReport } from '../shared/customShaders.ts'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import { withShaderScript } from '../shared/shaderMarkup.ts'
import type { Frame } from '../shared/types.ts'
import { settleShaders } from './renderShaders.ts'
import { loadFramePage, rendererAvailable } from './screenshot.ts'

/**
 * A custom shader compiled before it is written (.context/specs/shaders.md, "Custom shaders"): a small document
 * holding the definition and one element drawing it is loaded in the server's Chrome, through the renderer every
 * screenshot uses, so the GLSL meets Paper's own mount and vertex shader exactly as a frame draws it. The
 * loader's report() says whether it compiled and linked (with the compiler's words when not) and what its
 * uniforms say about its parameters.
 */

/** The test draw's size: small, so a heavy shader costs little to check. */
const CHECK_SIZE = 256
/** How long the check waits beyond the page's own load and shader settling. */
const EXTRA_SETTLE_MS = 1000

export type ShaderCheck = { ok: true; checked: boolean; notes: string[] } | { ok: false; error: string }

/** The document the check loads: the definition, the loader, one box drawing the shader at its defaults. */
function checkDocument(id: string, tag: string): string {
  const html = `<!doctype html><html><head>${tag}</head><body style="margin:0"><div ${DOOP_ATTR.shader}="${id}" style="width:${CHECK_SIZE}px;height:${CHECK_SIZE}px"></div></body></html>`
  return withShaderScript(html)
}

/** Compile, link and draw the shader once, in `frame`'s canvas (its tokens resolve `var(--…)` colours). Never
 *  rejects for a shader that fails: the failure is the answer. Without a renderer, or without WebGL there, the
 *  shader is accepted unchecked: the frame's loader reports a failure in the browser either way. */
export async function checkShaderInChrome(frame: Frame, id: string, tag: string): Promise<ShaderCheck> {
  if (!rendererAvailable()) {
    return {
      ok: true,
      checked: false,
      notes: ['not compiled here: this server has no renderer, so check it with a screenshot'],
    }
  }
  const probe: Frame = { ...frame, html: checkDocument(id, tag), width: CHECK_SIZE, height: CHECK_SIZE }
  const loaded = await loadFramePage(probe, { priority: 'interactive' })
  try {
    const page = loaded.page
    const settled = await settleShaders(page.mainFrame(), EXTRA_SETTLE_MS)
    const report = await page.evaluate(
      () => (window as { doopShaders?: { report(): ShaderReport[] } }).doopShaders?.report() ?? null,
    )
    if (!report) {
      return {
        ok: true,
        checked: false,
        notes: ['not compiled here: the server could not load its shader scripts (bun run build:shaders)'],
      }
    }
    const result = report.find((entry) => entry.shader === id)
    if (!result) return { ok: false, error: 'the check found no element drawing the shader' }
    if (result.error && /WebGL is not supported/i.test(result.error)) {
      return { ok: true, checked: false, notes: ["not compiled here: the server's renderer has no WebGL"] }
    }
    if (result.error) return { ok: false, error: result.error }
    if (settled === 'timed out' || !result.ok) {
      return { ok: false, error: `the shader did not finish drawing a ${CHECK_SIZE}px square in time: make it lighter` }
    }
    return { ok: true, checked: true, notes: result.notes }
  } finally {
    await loaded.close()
  }
}

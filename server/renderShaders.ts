import type { Frame as PageFrame } from 'puppeteer-core'

/**
 * Shader readiness for server renders (.context/specs/shaders.md). A frame's shader fills are drawn by its loader
 * script (src/frame-shaders/loader.ts) after the page has loaded: each shader's script is fetched, its images
 * decoded and its first picture drawn on the next frames, so a capture taken at `load` shows the element's own
 * background. `doopShaders.settle({ freeze: true })` waits for every shader and holds each at its `frame`
 * parameter, so a render is the same every time.
 */

/** The longest a render waits for its shaders before capturing what it has. */
const SHADER_SETTLE_MS = 4000

export type ShaderSettlement = 'none' | 'drawn' | 'timed out'

/** Wait, at most `timeoutMs`, for the frame's shaders. Never rejects: a shader that cannot draw (no WebGL, a
 *  picture that does not load) leaves the element's own background, which is the design's fallback. */
export async function settleShaders(
  target: PageFrame,
  timeoutMs: number = SHADER_SETTLE_MS,
): Promise<ShaderSettlement> {
  const settled = target.evaluate(async (deadlineMs: number): Promise<ShaderSettlement> => {
    const shaders = (window as { doopShaders?: { settle(options: { freeze: boolean }): Promise<void> } }).doopShaders
    if (!shaders) return 'none'
    const deadline = new Promise<'timed out'>((resolve) => setTimeout(() => resolve('timed out'), deadlineMs))
    return Promise.race([shaders.settle({ freeze: true }).then(() => 'drawn' as const), deadline])
  }, timeoutMs)
  let timer: ReturnType<typeof setTimeout> | undefined
  const backstop = new Promise<ShaderSettlement>((resolve) => {
    timer = setTimeout(() => resolve('timed out'), timeoutMs + 1000)
  })
  try {
    return await Promise.race([settled.catch((): ShaderSettlement => 'timed out'), backstop])
  } finally {
    clearTimeout(timer)
  }
}

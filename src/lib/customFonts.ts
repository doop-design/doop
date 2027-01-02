import { create } from 'zustand'
import { api } from './api'
import { withFontFaces, type CustomFont } from '../../shared/fonts'
import { withWebFontLinks } from '../../shared/webFonts'
import { composeFrame, frameSource } from './frameCompose'

/** The font library of the canvas being edited (its workspace's, or its
 *  owner's), which the Design panel offers and the frame save path reads to
 *  add the @font-face rules a design starts using. */
interface CanvasFontsState {
  canvasId: string | null
  fonts: CustomFont[]
}

export const useCanvasFonts = create<CanvasFontsState>(() => ({ canvasId: null, fonts: [] }))

const MAX_CACHED_FONT_LIBRARIES = 5
const fontCache = new Map<string, { scope: string | null; fonts: CustomFont[] }>()

let latest = 0

function setCachedFonts(canvasId: string, scope: string | null, fonts: CustomFont[]): void {
  fontCache.delete(canvasId)
  fontCache.set(canvasId, { scope, fonts })
  while (fontCache.size > MAX_CACHED_FONT_LIBRARIES) {
    const oldest = fontCache.keys().next().value
    if (oldest === undefined) break
    fontCache.delete(oldest)
  }
}

export function evictCanvasFonts(canvasId: string): void {
  fontCache.delete(canvasId)
}

export function clearCanvasFonts(): void {
  fontCache.clear()
}

/** Fetch a canvas's library; a failure leaves the canvas with none, which
 *  only hides the Custom group (the server still adds faces on save). */
export function loadCanvasFonts(
  canvasId: string,
  { scope = null, force = false }: { scope?: string | null; force?: boolean } = {},
): void {
  const cached = fontCache.get(canvasId)
  const hit = cached && cached.scope === scope ? cached.fonts : undefined
  if (hit) {
    setCachedFonts(canvasId, scope, hit)
    useCanvasFonts.setState({ canvasId, fonts: hit })
    if (!force) return
  } else if (useCanvasFonts.getState().canvasId !== canvasId) {
    useCanvasFonts.setState({ canvasId, fonts: [] })
  }
  /* only the newest request lands: a reply for the canvas's old workspace
     arriving after the new one must not put the old library back */
  const request = ++latest
  api.canvasFonts(canvasId).then(
    (fonts) => {
      setCachedFonts(canvasId, scope, fonts)
      if (request === latest && useCanvasFonts.getState().canvasId === canvasId) useCanvasFonts.setState({ fonts })
    },
    (e: unknown) => console.error('[fonts] library could not be loaded', e),
  )
}

function canvasFonts(): CustomFont[] {
  return useCanvasFonts.getState().fonts
}

/** A frame's source with the `@font-face` rules and stylesheet links of the fonts it uses. */
export function withUsedFonts(source: string): string {
  const library = canvasFonts()
  /* the scan reads the composed document, so a family named through a font token or a component's rules is seen; only
     the faces stay in the source */
  return frameSource(withWebFontLinks(withFontFaces(composeFrame(source), library), library))
}

import { useMemo } from 'react'
import { useStoreWithEqualityFn } from 'zustand/traditional'
import { useStore, type State } from './store'
import { canvasPages, framePageId, pageFrames } from '../../shared/pages'
import type { ClientCanvas, Frame } from '../../shared/types'

/** The page's frames hold their current HTML here: the page is not stale (the
 *  room keeps it current), or it has no frames. A stale page is not shown, so a
 *  frame never renders from HTML this browser does not have. */
function pageReady(state: Pick<State, 'canvas' | 'stalePages'>, pageId: string): boolean {
  const { canvas } = state
  if (!canvas || !state.stalePages[pageId]) return true
  return !canvas.frames.some((frame) => framePageId(canvas, frame) === pageId)
}

/** The frame's HTML here is current: its page is ready. A frame this canvas
 *  does not hold counts as ready, so a caller with no canvas open is not held up. */
export function frameHtmlReady(
  state: Pick<State, 'canvas' | 'stalePages'> & Partial<Pick<State, 'pendingFrames'>>,
  frameId: string,
): boolean {
  const frame = state.canvas?.frames.find((candidate) => candidate.id === frameId)
  return !frame || (pageReady(state, framePageId(state.canvas!, frame)) && !state.pendingFrames?.[frameId])
}

/** The page is ready and none of its frames waits for its HTML from the canvas's actor
 *  (`pendingFrames`): work on its frames' HTML (an export, an undo) can go ahead. */
export function pageHtmlReady(
  state: Pick<State, 'canvas' | 'stalePages'> & Partial<Pick<State, 'pendingFrames'>>,
  pageId: string,
): boolean {
  if (!pageReady(state, pageId)) return false
  const { canvas, pendingFrames } = state
  if (!canvas || !pendingFrames) return true
  return !canvas.frames.some((frame) => pendingFrames[frame.id] && framePageId(canvas, frame) === pageId)
}

/** The active page's frames, once that page is ready (none while its HTML is
 *  on its way). */
export function activePageFrames(state: Pick<State, 'canvas' | 'stalePages' | 'activePageId'>): Frame[] {
  const { canvas, activePageId } = state
  if (!canvas) return []
  const pageId = activePageId ?? canvasPages(canvas)[0]!.id
  return pageReady(state, pageId) ? pageFrames(canvas, pageId) : []
}

/** The open canvas with the active page's frames (`activePageFrames`). */
function pageCanvas(state: Pick<State, 'canvas' | 'stalePages' | 'activePageId'>): ClientCanvas | null {
  return state.canvas ? { ...state.canvas, frames: activePageFrames(state) } : null
}

/* what a move, a resize or a rotation changes */
const BOX_KEYS: ReadonlySet<string> = new Set(['x', 'y', 'width', 'height', 'rotation'])

/* the same frames in the same order, differing in nothing but their boxes */
export function sameButBoxes(a: readonly Frame[], b: readonly Frame[]): boolean {
  return a === b || (a.length === b.length && a.every((frame, i) => sameButBox(frame, b[i]!)))
}

export function sameButBox(a: Frame, b: Frame): boolean {
  if (a === b) return true
  /* both ways round, so a field one of them lacks counts as a difference; no
     key arrays are built on the drag path */
  for (const key in a) {
    if (!BOX_KEYS.has(key) && a[key as keyof Frame] !== b[key as keyof Frame]) return false
  }
  for (const key in b) {
    if (!(key in a) && !BOX_KEYS.has(key)) return false
  }
  return true
}

/** The active page's frames for a view that shows no frame's box, the Layers
 *  rail: the same array until a frame comes, goes, restacks or changes in
 *  anything but its position, size or rotation, so a drag or a resize does not
 *  draw it again on every step. A frame in it can be from before a move, so
 *  what acts on a frame from there takes the store's (`deleteLayers`, the
 *  frame menus). */
export function usePageFramesIgnoringBoxes(): Frame[] {
  return useStoreWithEqualityFn(useStore, activePageFrames, sameButBoxes)
}

const NO_FRAMES: Frame[] = []

/** Every page's frames, as `usePageFramesIgnoringBoxes` gives the active one's. A page not loaded has none of its
 *  frames' HTML here. */
export function useCanvasFramesIgnoringBoxes(): Frame[] {
  return useStoreWithEqualityFn(useStore, (state) => state.canvas?.frames ?? NO_FRAMES, sameButBoxes)
}

export function usePageCanvas() {
  const canvas = useStore((s) => s.canvas)
  const activePageId = useStore((s) => s.activePageId)
  const stalePages = useStore((s) => s.stalePages)
  return useMemo(() => pageCanvas({ canvas, activePageId, stalePages }), [canvas, activePageId, stalePages])
}

export function currentPageCanvas() {
  return pageCanvas(useStore.getState())
}

/** Waiting for the room's first canvas or for the active page's frames. */
export function usePageLoading(): boolean {
  return useStore((s) => !s.canvas || (!!s.activePageId && !pageReady(s, s.activePageId)))
}

/* The current frame object from a canvas, looked up once per canvas object.
   A drag replaces one frame's object; other frames keep theirs, so a selector
   reading a frame sees a new value only when that frame changed. */
const frameLookup = new WeakMap<ClientCanvas, Map<string, Frame>>()
export function canvasFrame(canvas: ClientCanvas | null, id: string | null): Frame | undefined {
  if (!id) return undefined

  if (!canvas) return undefined
  let byId = frameLookup.get(canvas)
  if (!byId) {
    byId = new Map(canvas.frames.map((frame) => [frame.id, frame]))
    frameLookup.set(canvas, byId)
  }
  return byId.get(id)
}

/** A frame's current object in the open canvas, or `fallback` when no canvas holds it. */
export function useCanvasFrame(id: string, fallback: Frame): Frame {
  return useStore((s) => canvasFrame(s.canvas, id) ?? fallback)
}

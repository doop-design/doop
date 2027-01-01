import { create } from 'zustand'
import type { Frame } from '../../shared/types'
import { api, errorMessage } from './api'
import { trackSave } from './editorMutation'
import { editorSession, type EditorSession } from './editorSession'
import { beginFrameSave, useFrameSaves, whenFrameSaved } from './frameSaves'
import { t as translate } from './i18n'
import { canEditOpenCanvas, useStore } from './store'
import { tellEditFailed } from './tellEditFailed'

type FitAxes = 'width' | 'height' | 'both'
type ModeSnapshot = Pick<Frame, 'width' | 'height' | 'widthMode' | 'heightMode'>

const HUMAN_HUG_FIT_DELAY_MS = 350

interface FitState {
  fitting: Record<string, number>
}

const useFitStore = create<FitState>(() => ({ fitting: {} }))
const inFlight = new Map<string, Promise<unknown>>()
const activeExplicit = new Set<string>()
const scheduled = new Map<string, { timer: number; gen: number }>()
let nextGen = 0

export function useFrameFitting(frameId: string): boolean {
  return useFitStore((s) => !!s.fitting[frameId])
}

export function hugAxesOf(frame: Pick<Frame, 'widthMode' | 'heightMode'>): FitAxes | null {
  const w = frame.widthMode === 'hug'
  const h = frame.heightMode === 'hug'
  if (w && h) return 'both'
  if (w) return 'width'
  if (h) return 'height'
  return null
}

export function needsAutoFit(
  frame: Pick<Frame, 'widthMode' | 'heightMode'> | undefined,
  before: Partial<Frame>,
  after: Partial<Frame>,
): boolean {
  const wHug = frame?.widthMode === 'hug'
  const hHug = frame?.heightMode === 'hug'
  if (!wHug && !hHug) return false
  const htmlChanged = 'html' in after && after.html !== before.html
  const widthChanged = 'width' in after && after.width !== before.width
  const heightChanged = 'height' in after && after.height !== before.height
  return (htmlChanged && (wHug || hHug)) || (widthChanged && hHug) || (heightChanged && wHug)
}

function cancelFrameAutoFit(frameId: string): void {
  const entry = scheduled.get(frameId)
  if (!entry) return
  window.clearTimeout(entry.timer)
  scheduled.delete(frameId)
}

function bumpFitting(frameId: string, delta: 1 | -1): void {
  useFitStore.setState((s) => {
    const count = (s.fitting[frameId] ?? 0) + delta
    const next = { ...s.fitting }
    if (count > 0) next[frameId] = count
    else delete next[frameId]
    return { fitting: next }
  })
}

/** Measure and resize `frame` on the server, serialized per frame and tracked for undo ordering. */
export function runFrameFit(
  frame: Frame,
  axes: FitAxes,
  opts: {
    setMode?: boolean
    silent?: boolean
    session?: EditorSession
    onApplied?: (before: ModeSnapshot, after: ModeSnapshot) => void
  } = {},
): Promise<Frame | null> {
  const session = opts.session ?? editorSession()
  const canvasId = frame.canvasId
  if (!opts.silent && activeExplicit.has(frame.id)) return Promise.resolve(null)
  cancelFrameAutoFit(frame.id)
  if (!opts.silent) activeExplicit.add(frame.id)
  bumpFitting(frame.id, 1)
  const previous = inFlight.get(frame.id)
  const slot: { pending?: Promise<Frame | null> } = {}

  const task = (async (): Promise<Frame | null> => {
    try {
      if (previous) await previous.catch(() => {})
      if (useFrameSaves.getState().pending[frame.id]) await whenFrameSaved(frame.id)
      if (session.disposed || useStore.getState().canvas?.id !== canvasId) return null
      const live = useStore.getState().canvas?.frames.find((f) => f.id === frame.id)
      if (!live) return null
      const before: ModeSnapshot = {
        width: live.width,
        height: live.height,
        widthMode: live.widthMode,
        heightMode: live.heightMode,
      }
      const finishSave = beginFrameSave(frame.id)
      const result = await api.fitFrame(frame.id, axes, { setMode: opts.setMode }).finally(finishSave)
      const next = result.frame
      const state = useStore.getState()
      if (session.disposed || state.canvas?.id !== canvasId) return null
      if (!state.canvas?.frames.some((f) => f.id === frame.id)) return null
      state.patchFrameLocal(frame.id, {
        width: next.width,
        height: next.height,
        widthMode: next.widthMode ?? 'fixed',
        heightMode: next.heightMode ?? 'fixed',
        updatedAt: next.updatedAt,
        updatedBy: next.updatedBy,
      })
      const changed =
        next.width !== before.width ||
        next.height !== before.height ||
        next.widthMode !== before.widthMode ||
        next.heightMode !== before.heightMode
      if (changed) {
        opts.onApplied?.(before, {
          width: next.width,
          height: next.height,
          widthMode: next.widthMode,
          heightMode: next.heightMode,
        })
      }
      return next
    } catch (error) {
      if (!opts.silent) {
        const what = translate('inspector.fitFailed')
        tellEditFailed(what, {
          error,
          frameId: frame.id,
          canvasId,
          says: errorMessage(error, what),
          shown: !session.disposed && useStore.getState().canvas?.id === canvasId,
        })
      }
      return null
    } finally {
      if (!opts.silent) activeExplicit.delete(frame.id)
      if (inFlight.get(frame.id) === slot.pending) inFlight.delete(frame.id)
      bumpFitting(frame.id, -1)
    }
  })()

  slot.pending = task
  inFlight.set(frame.id, task)
  trackSave(task, session)
  return task
}

/** Debounce a silent Hug refit after a human edit, waiting for any in-flight save before measuring. */
export function scheduleFrameAutoFit(frameId: string): void {
  if (typeof window === 'undefined') return
  const session = editorSession()
  const state = useStore.getState()
  const canvasId = state.canvas?.id
  if (session.disposed || !canvasId || !canEditOpenCanvas(state) || state.streams[frameId]) return
  const current = state.canvas?.frames.find((f) => f.id === frameId)
  if (!current || !hugAxesOf(current)) return
  cancelFrameAutoFit(frameId)
  const gen = ++nextGen
  const timer = window.setTimeout(() => {
    void (async () => {
      if (scheduled.get(frameId)?.gen !== gen) return
      await whenFrameSaved(frameId)
      if (scheduled.get(frameId)?.gen !== gen) return
      scheduled.delete(frameId)
      const now = useStore.getState()
      if (session.disposed || now.canvas?.id !== canvasId || now.streams[frameId] || !canEditOpenCanvas(now)) return
      const live = now.canvas.frames.find((f) => f.id === frameId)
      const axes = live && hugAxesOf(live)
      if (!live || !axes) return
      await runFrameFit(live, axes, { setMode: false, silent: true, session })
    })()
  }, HUMAN_HUG_FIT_DELAY_MS)
  scheduled.set(frameId, { timer, gen })
}

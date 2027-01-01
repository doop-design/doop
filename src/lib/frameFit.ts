import { create } from 'zustand'
import type { Frame } from '../../shared/types'
import { api, errorMessage } from './api'
import { recordUpdate } from './history'
import { t as translate } from './i18n'
import { useStore } from './store'
import { tellEditFailed } from './tellEditFailed'

type FitAxes = 'width' | 'height' | 'both'

interface FitState {
  fitting: Record<string, boolean>
}

const useFitStore = create<FitState>(() => ({ fitting: {} }))

export function useFrameFitting(frameId: string): boolean {
  return useFitStore((s) => !!s.fitting[frameId])
}

/** Measure and resize `frame` on the server, optionally persisting Hug mode and recording undo. */
export async function fitFrameTracked(
  frame: Frame,
  axes: FitAxes,
  opts: { setMode?: boolean; silent?: boolean } = {},
): Promise<Frame | null> {
  if (useFitStore.getState().fitting[frame.id]) return null
  useFitStore.setState((s) => ({ fitting: { ...s.fitting, [frame.id]: true } }))
  const before = {
    width: frame.width,
    height: frame.height,
    widthMode: frame.widthMode,
    heightMode: frame.heightMode,
  }
  try {
    const result = await api.fitFrame(frame.id, axes, { setMode: opts.setMode })
    const next = result.frame
    useStore.getState().patchFrameLocal(frame.id, {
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
    if (!opts.silent && changed) {
      recordUpdate(
        frame.id,
        before,
        {
          width: next.width,
          height: next.height,
          widthMode: next.widthMode,
          heightMode: next.heightMode,
        },
        true,
      )
    }
    return next
  } catch (error) {
    if (!opts.silent) {
      const what = translate('inspector.fitFailed')
      tellEditFailed(what, {
        error,
        frameId: frame.id,
        canvasId: frame.canvasId,
        says: errorMessage(error, what),
      })
    }
    return null
  } finally {
    useFitStore.setState((s) => {
      const next = { ...s.fitting }
      delete next[frame.id]
      return { fitting: next }
    })
  }
}

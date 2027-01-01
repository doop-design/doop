import { create } from 'zustand'
import type { FrameContentSize } from '../frame-runtime/protocol'

interface ContentSizeStore {
  byFrame: Record<string, FrameContentSize>
}

const useContentSizeStore = create<ContentSizeStore>(() => ({ byFrame: {} }))

export function setFrameContentSize(frameId: string, size: FrameContentSize): void {
  const prev = useContentSizeStore.getState().byFrame[frameId]
  if (
    prev &&
    prev.width === size.width &&
    prev.height === size.height &&
    prev.overflowsX === size.overflowsX &&
    prev.overflowsY === size.overflowsY
  )
    return
  useContentSizeStore.setState((s) => ({ byFrame: { ...s.byFrame, [frameId]: size } }))
}

export function clearFrameContentSize(frameId: string): void {
  if (!(frameId in useContentSizeStore.getState().byFrame)) return
  useContentSizeStore.setState((s) => {
    const next = { ...s.byFrame }
    delete next[frameId]
    return { byFrame: next }
  })
}

export function useFrameContentSize(frameId: string): FrameContentSize | undefined {
  return useContentSizeStore((s) => s.byFrame[frameId])
}

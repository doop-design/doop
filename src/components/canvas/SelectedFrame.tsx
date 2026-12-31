import type { ReactNode } from 'react'
import type { Frame } from '../../../shared/types'
import { useStore } from '../../lib/store'
import { canvasFrame } from '../../lib/pages'

/* The selected frame, read here and not in CanvasPage: a drag or resize
   replaces it on every step, and only the panel showing it should redraw. */
export function SelectedFrame({ children }: { children: (frame: Frame) => ReactNode }) {
  const frame = useStore((s) => canvasFrame(s.canvas, s.selectedId))
  return frame ? children(frame) : null
}

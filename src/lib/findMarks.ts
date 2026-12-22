import { create } from 'zustand'
import type { TextPlace } from '../../shared/textMatch'

/** What ⌘F is looking for, for the canvas to dim around and the frames to highlight
 *  (components/FindOverlay.tsx); null while the find bar is closed. */
export interface FindMarks {
  query: string
  matchCase: boolean
  /** the match the find bar is on: its frame and its place in that frame's text */
  current: { frameId: string; place: TextPlace } | null
}

export const useFindMarks = create<{ marks: FindMarks | null }>(() => ({ marks: null }))

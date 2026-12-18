import { create } from 'zustand'

/** What ⌘F is looking for, for the canvas to dim around and the frames to highlight
 *  (components/FindOverlay.tsx); null while the find bar is closed. */
export interface FindMarks {
  query: string
  matchCase: boolean
  /** the match the find bar is on: its frame and its place among that frame's matches */
  current: { frameId: string; n: number } | null
}

export const useFindMarks = create<{ marks: FindMarks | null }>(() => ({ marks: null }))

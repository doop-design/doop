import { create } from 'zustand'
import type { FindOptions, TextPlace } from '../../shared/textMatch'

/** What Find is looking for, for the canvas to dim around and the frames to highlight
 *  (components/FindOverlay.tsx); null while it lists no text. */
export interface FindMarks {
  query: string
  options: FindOptions
  /** the result Find is on: its frame and, for text, its place in that frame's text */
  current: { frameId: string; place: TextPlace | null } | null
}

export const useFindMarks = create<{ marks: FindMarks | null }>(() => ({ marks: null }))

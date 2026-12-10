/* The Text tool over a text layer: the frame under the pointer outlines the
   text layer there (FrameView's hover), and a press on it edits that text
   instead of drawing a new one. The tool stays Text while the text is edited
   and goes back to Select when the edit ends. The press is the Stage's (it
   captures every press under a drawing tool, CanvasDrawing.tsx), so each
   frame that can open a text edit leaves word here, and the press asks. */

import { useStore } from './store'
import { requestFrame } from './frameBridge'
import { clientToWorld, frameAtPoint } from './commentMove'
import { frameDesignPoint } from '../../shared/frameRotation'

type Point = { x: number; y: number }

interface TextTarget {
  frameId: string
  /** the design point a press at this screen point edits, or null when it misses the layer */
  pointAt: (clientX: number, clientY: number) => Point | null
  edit: (at: Point) => void
}

/* the text layer the hover outlines: a press on it edits at once */
let target: TextTarget | null = null

export function setTextTarget(next: TextTarget): void {
  target = next
}

/** Drops the frame's word, unless another frame has spoken since. */
export function clearTextTarget(frameId: string): void {
  if (target?.frameId === frameId) target = null
}

/* every frame a text edit can open in, by id: a press no hover answered yet
   (a first tap, a click quicker than the hover's reply) asks the frame */
const editors = new Map<string, (at: Point) => void>()

export function setTextEditor(frameId: string, edit: ((at: Point) => void) | null): void {
  if (edit) editors.set(frameId, edit)
  else editors.delete(frameId)
}

/* the text edit a frame has open, so a Text tool press outside it ends the
   edit rather than draw a new text beside it */
let openEdit: { frameId: string; end: () => void } | null = null

export function setOpenTextEdit(frameId: string, end: (() => void) | null): void {
  if (end) openEdit = { frameId, end }
  else if (openEdit?.frameId === frameId) openEdit = null
}

/** Ends the open text edit, if there is one: true when it did. */
export function endOpenTextEdit(): boolean {
  const current = openEdit
  if (!current) return false
  openEdit = null
  current.end()
  return true
}

/** What a Text tool press at this screen point does instead of drawing, from
 *  the hover's outline: the edit of the outlined text layer, or null. */
export function textEditAt(clientX: number, clientY: number): (() => void) | null {
  const current = target
  const at = current?.pointAt(clientX, clientY)
  return current && at ? () => current.edit(at) : null
}

/* how long a press waits on the frame before it draws after all */
const ASK_TIMEOUT_MS = 300

/** The same, asked of the frame under the point when no hover has answered:
 *  null where there is no text layer, no frame that can edit, or no answer in time. */
export async function textEditUnder(clientX: number, clientY: number): Promise<(() => void) | null> {
  const s = useStore.getState()
  if (!s.canvas) return null
  const world = clientToWorld(clientX, clientY)
  const frame = frameAtPoint(s.canvas, s.activePageId ?? null, world)
  if (!frame || !editors.has(frame.id)) return null
  const at = frameDesignPoint(world, frame)
  const reply = await requestFrame(frame.id, 'doop:hover', { ...at, selected: [], text: true }, ASK_TIMEOUT_MS)
  /* the frame is looked up again when the edit runs: one locked, made
     read-only or gone since the press has taken its word back */
  return reply?.hit ? () => editors.get(frame.id)?.(at) : null
}

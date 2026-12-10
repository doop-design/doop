/* The Text tool over a text layer: the frame under the pointer
   outlines the text layer there (FrameView's hover), and a press on it edits
   that text instead of drawing a new one. The tool stays Text while the text
   is edited and goes back to Select when the edit ends. The press is the Stage's (it
   captures every press under a drawing tool, CanvasDrawing.tsx), so the
   frame leaves word here of the layer it outlines, and the press asks. */

interface TextTarget {
  frameId: string
  /** the design point a press at this screen point edits, or null when it misses the layer */
  pointAt: (clientX: number, clientY: number) => { x: number; y: number } | null
  edit: (at: { x: number; y: number }) => void
}

let target: TextTarget | null = null

export function setTextTarget(next: TextTarget): void {
  target = next
}

/** Drops the frame's word, unless another frame has spoken since. */
export function clearTextTarget(frameId: string): void {
  if (target?.frameId === frameId) target = null
}

/* the text edit a frame has open, so a Text tool press outside it ends the
   edit rather than draw a new
   text beside it */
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

/** What a Text tool press at this screen point does instead of drawing: the
 *  edit of the outlined text layer, or null to draw. */
export function textEditAt(clientX: number, clientY: number): (() => void) | null {
  const current = target
  const at = current?.pointAt(clientX, clientY)
  return current && at ? () => current.edit(at) : null
}

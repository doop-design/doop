/** Standalone elements use the same persistence, layers and export as frames,
 *  with transparent chrome. The marker stays in HTML through undo and copying. */
export function isCanvasElement(html: string): boolean {
  return /<body\b[^>]*\bdata-doop-canvas-element=/i.test(html)
}

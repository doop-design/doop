import { editorSession, type EditorSession } from './editorSession'
import { prepareCaptureStyles } from './captureStyleAssets'
import type { Frame } from '../../shared/types'
import { api } from './api'
import { commitVersionedFrame } from './frameMutations'
import { recordCreate, recordFrameAround, trackSave } from './history'
import { framedShapesDocument, saveWrappedShells, shapesInside } from './canvasGroups'
import { currentPageCanvas } from './pages'
import { useStore } from './store'
import { tellEditFailed } from './tellEditFailed'
import { bodyPlacementOrigin, showFrameDocument } from './frameBridge'
import { currentPaper } from './paper'
import type { ResolvedTheme } from './theme'
import type { DrawingTool } from './tools'
import { paddedBounds, subpathsData } from './svgPath'
import { isCanvasElementHtml } from '../../shared/canvasPreview'
import { DOOP_ATTR } from '../../shared/doopAttrs'

export interface Point {
  x: number
  y: number
}

/** A pen drag sets a tangent vector; the incoming handle mirrors it. */
export interface PathPoint extends Point {
  handle?: Point
  handleIn?: Point
  handleOut?: Point
}

/** A constant screen-space radius makes anchors equally easy to hit at any zoom. */
export function nearestPathAnchor(points: Point[], at: Point, zoom: number, exclude = -1): number | null {
  let nearest: number | null = null
  let distance = 8
  points.forEach((point, index) => {
    const next = Math.hypot(point.x - at.x, point.y - at.y) * zoom
    if (index !== exclude && (next < distance || (nearest === null && next <= distance))) {
      nearest = index
      distance = next
    }
  })
  return nearest
}

export const DEFAULT_POLYGON_SIDES = 5
export const DEFAULT_STAR_POINTS = 5
export const DEFAULT_STAR_INNER_RATIO = 0.45
export const ARROW_MARKER_PATH = 'M 2 2 L 10 6 L 2 10'
const SVG_NS = 'http://www.w3.org/2000/svg'
const LINE_PAD = 2
const ARROW_PAD = 6

export interface Drawing {
  tool: DrawingTool
  x: number
  y: number
  width: number
  height: number
  points?: PathPoint[]
  closed?: boolean
  text?: string
  /** Endpoint coordinates in world (or frame-local) space for line and arrow tools. */
  x1?: number
  y1?: number
  x2?: number
  y2?: number
  /** Side count for regular polygon tool (default 5). */
  sides?: number
  /** Outer point count for star tool (default 5). */
  starPoints?: number
  /** Inner-to-outer radius ratio for star tool in [0.05, 0.95] (default 0.45). */
  innerRatio?: number
}

export function isLineTool(tool: DrawingTool): tool is 'line' | 'arrow' {
  return tool === 'line' || tool === 'arrow'
}

function isSvgTool(tool: DrawingTool): boolean {
  return tool === 'path' || tool === 'line' || tool === 'arrow' || tool === 'polygon' || tool === 'star'
}

export interface DrawingTarget {
  canvasId: string
  pageId: string | null
  frameId?: string
}

export const DRAWING_FILL = '#d9d9d9'
export const DRAWING_INK = '#202124'
/** The dark theme's `--ink`, so text on bare canvas reads against its paper. */
export const DRAWING_INK_ON_DARK = '#f2f2f2'

/** A standalone element sits on the canvas paper, so its ink inverts with the
 *  paper's tone (the theme, or the page's own color). Inside a frame the
 *  document's own background applies, and the frame cannot know the viewer's
 *  theme, so it keeps the dark ink. */
export function drawingInk(target: DrawingTarget, tone: ResolvedTheme): string {
  return !target.frameId && tone === 'dark' ? DRAWING_INK_ON_DARK : DRAWING_INK
}
const names: Record<DrawingTool, string> = {
  rectangle: 'Rectangle',
  circle: 'Circle',
  line: 'Line',
  arrow: 'Arrow',
  polygon: 'Polygon',
  star: 'Star',
  path: 'Vector path',
  text: 'Text',
  frame: 'Frame',
}

/** Standalone elements use the same persistence, layers and export as frames,
 *  with transparent chrome. The marker stays in HTML through undo and copying. */
export function isCanvasElement(html: string): boolean {
  return isCanvasElementHtml(html)
}

export function drawingTarget(point: Point, tool: DrawingTool): DrawingTarget | null {
  const canvas = currentPageCanvas()
  if (!canvas) return null
  const hit = [...canvas.frames]
    .reverse()
    .find((f) => !f.hidden && point.x >= f.x && point.y >= f.y && point.x <= f.x + f.width && point.y <= f.y + f.height)
  return {
    canvasId: canvas.id,
    pageId: useStore.getState().activePageId,
    frameId: tool !== 'frame' && hit && !hit.locked && !isCanvasElement(hit.html) ? hit.id : undefined,
  }
}

/** Snap a line endpoint to the nearest angle increment around `start` (default 45°: 0°, 45°, 90°, ...). */
export function snapLineEnd(start: Point, end: Point, stepRadians = Math.PI / 4): Point {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const length = Math.hypot(dx, dy)
  if (length === 0) return { x: start.x, y: start.y }
  const angle = Math.round(Math.atan2(dy, dx) / stepRadians) * stepRadians
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return {
    x: start.x + (Math.abs(cos) < 1e-12 ? 0 : cos * length),
    y: start.y + (Math.abs(sin) < 1e-12 ? 0 : sin * length),
  }
}

/** Build a padded bounding box and endpoints for a line or arrow primitive. */
export function lineDrawing(tool: 'line' | 'arrow', start: Point, end: Point, snap = false): Drawing {
  const to = snap ? snapLineEnd(start, end) : end
  const pad = tool === 'arrow' ? ARROW_PAD : LINE_PAD
  const x = Math.min(start.x, to.x) - pad
  const y = Math.min(start.y, to.y) - pad
  const width = Math.max(1, Math.max(start.x, to.x) + pad - x)
  const height = Math.max(1, Math.max(start.y, to.y) + pad - y)
  return { tool, x, y, width, height, x1: start.x, y1: start.y, x2: to.x, y2: to.y }
}

/** Local endpoints inside a line/arrow drawing's SVG viewBox. */
export function lineLocalEndpoints(drawing: Drawing): { x1: number; y1: number; x2: number; y2: number } {
  if (drawing.x1 === undefined || drawing.y1 === undefined || drawing.x2 === undefined || drawing.y2 === undefined) {
    return { x1: 0, y1: round(drawing.height / 2), x2: round(drawing.width), y2: round(drawing.height / 2) }
  }
  return {
    x1: round(drawing.x1 - drawing.x),
    y1: round(drawing.y1 - drawing.y),
    x2: round(drawing.x2 - drawing.x),
    y2: round(drawing.y2 - drawing.y),
  }
}

/** Regular N-sided polygon vertices inscribed in `(x, y, width, height)`, starting at top center (-90°). */
export function polygonPoints(width: number, height: number, sides = DEFAULT_POLYGON_SIDES, x = 0, y = 0): Point[] {
  const n = Math.max(3, Math.round(sides))
  const rx = width / 2
  const ry = height / 2
  const cx = x + rx
  const cy = y + ry
  const pts: Point[] = []
  for (let i = 0; i < n; i++) {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n
    pts.push({ x: round(cx + Math.cos(angle) * rx), y: round(cy + Math.sin(angle) * ry) })
  }
  return pts
}

/** N-point star vertices inscribed in `(x, y, width, height)` with configurable inner radius ratio. */
export function starPoints(
  width: number,
  height: number,
  points = DEFAULT_STAR_POINTS,
  innerRatio = DEFAULT_STAR_INNER_RATIO,
  x = 0,
  y = 0,
): Point[] {
  const n = Math.max(3, Math.round(points))
  const ratio = Math.min(0.95, Math.max(0.05, innerRatio))
  const rx = width / 2
  const ry = height / 2
  const cx = x + rx
  const cy = y + ry
  const pts: Point[] = []
  const total = n * 2
  for (let i = 0; i < total; i++) {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / total
    const scale = i % 2 === 0 ? 1 : ratio
    pts.push({ x: round(cx + Math.cos(angle) * rx * scale), y: round(cy + Math.sin(angle) * ry * scale) })
  }
  return pts
}

/** Serialize vertices for an SVG `<polygon points="...">` attribute. */
export function formatPolygonPoints(points: Point[]): string {
  return points.map((p) => `${round(p.x)},${round(p.y)}`).join(' ')
}

/** Normalize reverse drags; circles stay round, lines angle-snap on Shift, and Shift constrains boxes. */
export function drawingBounds(tool: DrawingTool, start: Point, end: Point, square = false): Drawing {
  if (isLineTool(tool)) return lineDrawing(tool, start, end, square)
  let dx = end.x - start.x
  let dy = end.y - start.y
  if (tool === 'circle' || square) {
    const size = Math.max(Math.abs(dx), Math.abs(dy))
    dx = (dx < 0 ? -1 : 1) * size
    dy = (dy < 0 ? -1 : 1) * size
  }
  const base: Drawing = {
    tool,
    x: start.x + Math.min(0, dx),
    y: start.y + Math.min(0, dy),
    width: Math.abs(dx),
    height: Math.abs(dy),
  }
  if (tool === 'polygon') base.sides = DEFAULT_POLYGON_SIDES
  if (tool === 'star') {
    base.starPoints = DEFAULT_STAR_POINTS
    base.innerRatio = DEFAULT_STAR_INNER_RATIO
  }
  return base
}

export function defaultDrawing(tool: DrawingTool, at: Point): Drawing {
  if (isLineTool(tool)) return lineDrawing(tool, at, { x: at.x + 120, y: at.y })
  const size =
    tool === 'frame'
      ? { width: 640, height: 480 }
      : tool === 'text'
        ? { width: 240, height: 40 }
        : { width: 120, height: 120 }
  const base: Drawing = { tool, ...at, ...size }
  if (tool === 'polygon') base.sides = DEFAULT_POLYGON_SIDES
  if (tool === 'star') {
    base.starPoints = DEFAULT_STAR_POINTS
    base.innerRatio = DEFAULT_STAR_INNER_RATIO
  }
  return base
}

/** A little padding keeps horizontal/vertical paths and their stroke visible. */
export function pathDrawing(points: PathPoint[], closed = false): Drawing {
  return { tool: 'path', ...paddedBounds([{ points, closed }], 2), points, closed }
}

export function pathData(drawing: Drawing): string {
  const points = drawing.points ?? []
  if (!points.length) return ''
  return subpathsData([{ points, closed: !!drawing.closed }], drawing)
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

/** A layer lands on whole pixels, as in Figma: the pointer's world position at
 *  a fractional zoom is never what a person means. A box rounds its corner and
 *  its size apart, so a circle or a Shift-squared box stays square; a path's
 *  box grows out to the next whole pixel on every side, so the ink stays
 *  exactly where it was drawn. */
export function onPixelGrid(drawing: Drawing): Drawing {
  if (drawing.tool !== 'path' && !isLineTool(drawing.tool)) {
    const width = Math.max(1, Math.round(drawing.width))
    const height = Math.max(1, Math.round(drawing.height))
    return { ...drawing, x: Math.round(drawing.x), y: Math.round(drawing.y), width, height }
  }
  const x = Math.floor(drawing.x)
  const y = Math.floor(drawing.y)
  const width = Math.max(1, Math.ceil(drawing.x + drawing.width) - x)
  const height = Math.max(1, Math.ceil(drawing.y + drawing.height) - y)
  return { ...drawing, x, y, width, height }
}

/** DOM creation keeps typed text literal, including HTML-looking strings. */
export function drawingElement(doc: Document, drawing: Drawing, standalone: boolean, ink = DRAWING_INK): Element {
  const svg = isSvgTool(drawing.tool)
  const el = svg ? doc.createElementNS(SVG_NS, 'svg') : doc.createElement(drawing.tool === 'text' ? 'p' : 'div')
  el.setAttribute(DOOP_ATTR.drawing, drawing.tool)
  el.setAttribute('data-name', names[drawing.tool])
  // Placed the way a design tool places a layer: absolute, by left and top
  // from the frame's corner, so moves rewrite those and groups can lay the
  // layers out as flex. Standalone elements fill, and scale with, their frame.
  el.setAttribute(
    'style',
    `position:absolute;left:${standalone ? 0 : round(drawing.x)}px;top:${standalone ? 0 : round(drawing.y)}px;width:${standalone ? '100%' : `${round(drawing.width)}px`};height:${standalone ? '100%' : `${round(drawing.height)}px`};margin:0;`,
  )
  if (svg) {
    el.setAttribute('viewBox', `0 0 ${round(drawing.width)} ${round(drawing.height)}`)
    if (drawing.tool === 'path') {
      el.setAttribute('preserveAspectRatio', 'none')
      const path = doc.createElementNS(SVG_NS, 'path')
      path.setAttribute('d', pathData(drawing))
      path.setAttribute('fill', 'none')
      path.setAttribute('stroke', ink)
      path.setAttribute('stroke-width', '2')
      path.setAttribute('stroke-linecap', 'round')
      path.setAttribute('stroke-linejoin', 'round')
      el.append(path)
    } else if (isLineTool(drawing.tool)) {
      el.setAttribute('preserveAspectRatio', 'none')
      el.setAttribute('overflow', 'visible')
      const { x1, y1, x2, y2 } = lineLocalEndpoints(drawing)
      const line = doc.createElementNS(SVG_NS, 'line')
      line.setAttribute('x1', String(x1))
      line.setAttribute('y1', String(y1))
      line.setAttribute('x2', String(x2))
      line.setAttribute('y2', String(y2))
      line.setAttribute('stroke', ink)
      line.setAttribute('stroke-width', '2')
      line.setAttribute('stroke-linecap', 'round')
      if (drawing.tool === 'arrow') {
        const markerId = `doop-arrow-${crypto.randomUUID().slice(0, 8)}`
        const defs = doc.createElementNS(SVG_NS, 'defs')
        const marker = doc.createElementNS(SVG_NS, 'marker')
        marker.setAttribute('id', markerId)
        marker.setAttribute('viewBox', '0 0 12 12')
        marker.setAttribute('markerWidth', '6')
        marker.setAttribute('markerHeight', '6')
        marker.setAttribute('refX', '10')
        marker.setAttribute('refY', '6')
        marker.setAttribute('orient', 'auto')
        marker.setAttribute('markerUnits', 'strokeWidth')
        const head = doc.createElementNS(SVG_NS, 'path')
        head.setAttribute('d', ARROW_MARKER_PATH)
        head.setAttribute('fill', 'none')
        head.setAttribute('stroke', 'context-stroke')
        head.setAttribute('stroke-width', '2')
        head.setAttribute('stroke-linecap', 'round')
        head.setAttribute('stroke-linejoin', 'round')
        marker.append(head)
        defs.append(marker)
        el.append(defs)
        line.setAttribute('marker-end', `url(#${markerId})`)
      }
      el.append(line)
    } else {
      el.setAttribute('preserveAspectRatio', 'none')
      const polygon = doc.createElementNS(SVG_NS, 'polygon')
      const pts =
        drawing.tool === 'polygon'
          ? polygonPoints(drawing.width, drawing.height, drawing.sides)
          : starPoints(drawing.width, drawing.height, drawing.starPoints, drawing.innerRatio)
      polygon.setAttribute('points', formatPolygonPoints(pts))
      polygon.setAttribute('fill', DRAWING_FILL)
      el.append(polygon)
    }
  } else {
    const style = (el as HTMLElement).style
    if (drawing.tool === 'text') {
      style.cssText += `font:24px/1.4 Arial,sans-serif;color:${ink};white-space:pre-wrap;overflow-wrap:anywhere;`
      el.textContent = drawing.text ?? ''
    } else {
      style.backgroundColor = DRAWING_FILL
      if (drawing.tool === 'circle') style.borderRadius = '50%'
    }
  }
  return el
}

export function drawingDocument(drawing: Drawing, ink = DRAWING_INK): string {
  const doc = new DOMParser().parseFromString('<!doctype html><html><head></head><body></body></html>', 'text/html')
  doc.documentElement.style.cssText = 'width:100%;height:100%;margin:0;'
  doc.body.style.cssText = 'width:100%;height:100%;margin:0;'
  if (drawing.tool === 'frame') doc.body.style.background = '#ffffff'
  else {
    doc.body.setAttribute(DOOP_ATTR.canvasElement, 'true')
    doc.body.append(drawingElement(doc, drawing, true, ink))
  }
  return '<!doctype html>\n' + doc.documentElement.outerHTML
}

/** Read the current document when committing, so edits received during the
 *  gesture survive. Use the normal API for collaboration and tracked history.
 *  `wrap` (frames dragged out, not the click-placed one) takes in the
 *  standalone shapes the new frame encloses, where they showed. `onPlaced`
 *  is told the frame holding the drawing once the open canvas has it, with
 *  the drawing's id in a frame that was there before, and nothing when it
 *  was not saved or the person has left. */
export function saveDrawing(
  drawing: Drawing,
  target: DrawingTarget,
  options?: { wrap?: boolean; name?: string; onPlaced?: (frameId: string, elementId?: string) => void },
): Promise<void> {
  // Read now, not when the queue reaches this save: the ink matches the paper the person drew on.
  const ink = drawingInk(target, currentPaper(target.pageId).tone)
  // So is the frame's corner: a frame moved before the save takes the drawing along.
  const drawnIn = useStore.getState().canvas?.frames.find((f) => f.id === target.frameId)
  const save = async (session: EditorSession) => {
    // This gesture is complete. Navigation only cancels drafts; queued saves
    // still belong to their recorded canvas/page, not the current viewport.
    if (target.frameId) {
      /* absolute from the corner the body places its layers from, which a
         positioned body with a margin moves off the frame's own; asked
         before the frame is read, so no edit lands between the two */
      const asked = bodyPlacementOrigin(target.frameId)
      const at = asked instanceof Promise ? await asked : asked
      /* the store as it is after that wait: an edit made meanwhile is the
         document this drawing goes into */
      const live = useStore.getState().canvas
      const canvas = !session.disposed && live?.id === target.canvasId ? live : await api.getCanvas(target.canvasId)
      const frame = canvas.frames.find((f) => f.id === target.frameId)
      if (!frame || frame.locked || frame.hidden) {
        tellEditFailed('Couldn’t add the drawing: its frame was deleted, locked, or hidden.', {
          frameId: target.frameId,
          canvasId: target.canvasId,
          shown: !session.disposed,
        })
        return
      }
      const doc = new DOMParser().parseFromString(frame.html, 'text/html')
      const corner = drawnIn ?? frame
      const dx = corner.x + at.x
      const dy = corner.y + at.y
      // Path points and line endpoints must use the same coordinate system as bounds.
      const local = onPixelGrid({
        ...drawing,
        x: drawing.x - dx,
        y: drawing.y - dy,
        points: drawing.points?.map((p) => ({ ...p, x: p.x - dx, y: p.y - dy })),
        x1: drawing.x1 !== undefined ? drawing.x1 - dx : undefined,
        y1: drawing.y1 !== undefined ? drawing.y1 - dy : undefined,
        x2: drawing.x2 !== undefined ? drawing.x2 - dx : undefined,
        y2: drawing.y2 !== undefined ? drawing.y2 - dy : undefined,
      })
      const el = drawingElement(doc, local, false)
      el.id = `doop-drawing-${crypto.randomUUID()}`
      doc.body.append(el)
      const html = '<!doctype html>\n' + doc.documentElement.outerHTML
      /* An earlier visit or a peer may have saved a new document before
         its broadcast reached us. Never replace that document with this one. */
      await commitVersionedFrame(frame, { html }, session)
      if (session.disposed || useStore.getState().canvas?.id !== target.canvasId) return
      options?.onPlaced?.(frame.id, el.id)
      if (useStore.getState().activePageId === target.pageId) {
        useStore.getState().select(frame.id)
        useStore.getState().pickElement({ frameId: frame.id, selector: `#${el.id}` })
      }
    } else {
      const placed = onPixelGrid(drawing)
      const bounds = { x: placed.x, y: placed.y, width: placed.width, height: placed.height }
      /* a frame dragged out around standalone shapes takes them in where
         they showed — the store as the queue reaches this save, so shapes
         drawn or moved meanwhile are judged then */
      let wrapped: { shapes: Frame[]; scopes: Map<string, string> } | null = null
      let skipped: { frame: Frame; reason: string }[] = []
      let html = drawingDocument(placed, ink)
      if (drawing.tool === 'frame' && options?.wrap) {
        const live = useStore.getState().canvas
        const canvas = !session.disposed && live?.id === target.canvasId ? live : await api.getCanvas(target.canvasId)
        const found = shapesInside(canvas.frames, bounds, target.pageId)
        skipped = found.skipped
        const ready = prepareCaptureStyles(...found.shapes.map((f) => f.html))
        if (ready) await ready
        const built = found.shapes.length ? framedShapesDocument(html, bounds, found.shapes) : null
        if (built) {
          html = built.html
          wrapped = { shapes: found.shapes, scopes: built.scopes }
        }
      }
      const frame: Frame = await api.createFrame(target.canvasId, {
        name: options?.name ?? names[drawing.tool],
        pageId: target.pageId ?? undefined,
        ...bounds,
        html,
      })
      if (wrapped) {
        /* the transfer finishes on the server wherever the person went:
           the shells' deletes run either way, but only a canvas still open
           gets the guarded step, the local move and the notices */
        const entry =
          !session.disposed && useStore.getState().canvas?.id === target.canvasId
            ? recordFrameAround(frame, wrapped.shapes)
            : null
        if (entry) {
          const store = useStore.getState()
          store.upsertFrame(frame)
          for (const f of wrapped.shapes) store.removeFrame(f.id)
          options?.onPlaced?.(frame.id)
          if (store.activePageId === target.pageId) store.select(frame.id)
          for (const skip of skipped) tellEditFailed(skip.reason, { frameId: skip.frame.id })
        }
        /* awaited inside the queue, not tracked beside it: the next
           queued drawing must read the frame after a kept shell's copy
           was stripped from it, not before */
        await saveWrappedShells(frame, wrapped.shapes, wrapped.scopes, entry, session)
        return
      }
      if (session.disposed || useStore.getState().canvas?.id !== target.canvasId) return
      const store = useStore.getState()
      recordCreate(frame)
      store.upsertFrame(frame)
      options?.onPlaced?.(frame.id)
      for (const skip of skipped) tellEditFailed(skip.reason, { frameId: skip.frame.id })
      if (store.activePageId === target.pageId) store.select(frame.id)
    }
  }
  return queueDrawingSave(target.canvasId, save, 'Couldn’t save the drawing. Please try again.')
}

/* how long a drawing waits for its frame: one that fails to open must not keep it for good */
const SHOWN_WITHIN_MS = 30_000

/** Until the frame a drawing went into shows it, however slowly it loads, or there is nothing to wait for: the frame is
 *  gone or left behind with its canvas, one made for the drawing was hidden, moved or resized meanwhile, or
 *  `elementId`, the drawing in a frame that was there before, was taken out again. */
export function drawingShown(frameId: string, elementId?: string): Promise<void> {
  const find = () => useStore.getState().canvas?.frames.find((f) => f.id === frameId)
  const drawn = find()
  if (!drawn) return Promise.resolve()
  return new Promise((resolve) => {
    let over = false
    let { html } = drawn
    const unsubscribe = useStore.subscribe(() => {
      const now = find()
      if (!now) return done()
      if (!elementId) {
        if (now.hidden || (['x', 'y', 'width', 'height'] as const).some((key) => now[key] !== drawn[key])) done()
        return
      }
      /* the text is searched only when it is another one: the store tells of every pointer move */
      if (now.html === html) return
      html = now.html
      if (!html.includes(elementId)) done()
    })
    function done() {
      over = true
      unsubscribe()
      resolve()
    }
    async function shows() {
      const until = Date.now() + SHOWN_WITHIN_MS
      /* false when the frame has not answered in time, not when it never will */
      while (!over && Date.now() < until && !(await showFrameDocument(frameId)));
      /* the runtime answers as the document changes; its paint is up to two frames behind that */
      requestAnimationFrame(() => requestAnimationFrame(done))
    }
    void shows()
  })
}

/* Only server ordering crosses visits. A fresh session waits on an old
   drawing only when submitting another drawing to the same canvas. */
const drawingTails = new Map<string, Promise<void>>()

/** Creation and reparenting share a queue so consecutive gestures compose
 *  on the last saved document, even while the network is slow. */
export function queueDrawingSave(
  canvasId: string,
  save: (session: EditorSession) => Promise<void>,
  fallback: string,
): Promise<void> {
  const session = editorSession()
  const prior = drawingTails.get(canvasId) ?? Promise.resolve()
  const pending = prior
    .then(() => save(session))
    .catch((err: unknown) => {
      const shown = !session.disposed && useStore.getState().canvas?.id === canvasId
      tellEditFailed(fallback, { error: err, canvasId, shown })
    })
    .finally(() => {
      if (drawingTails.get(canvasId) === pending) drawingTails.delete(canvasId)
    })
  drawingTails.set(canvasId, pending)
  trackSave(pending)
  return pending
}

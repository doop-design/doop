/**
 * Zero-dependency pure TypeScript SVG boolean operations, path flattening,
 * and non-destructive `<clipPath>` masking. Runs identically in Node, Bun,
 * happy-dom, and browsers (no DOMParser required).
 */
import type { Point } from './drawing'
import {
  IDENTITY,
  multiply,
  parseLength,
  parsePathData,
  parseTransform,
  pointOnSegment,
  subpathsData,
  transformSubpaths,
  type Box,
  type Matrix,
  type Subpath,
  type Viewport,
} from './svgPath'
import { isVectorShapeTag, isVectorSkipTag } from './vectorShapes'

export type BooleanOp = 'union' | 'subtract' | 'intersect' | 'exclude'
export type FillRule = 'nonzero' | 'evenodd'

export type VectorPrimitiveInput =
  | {
      type: 'rect'
      x: number
      y: number
      width: number
      height: number
      rx?: number
      ry?: number
      transform?: string
    }
  | { type: 'circle'; cx: number; cy: number; r: number; transform?: string }
  | { type: 'ellipse'; cx: number; cy: number; rx: number; ry: number; transform?: string }
  | { type: 'polygon'; points: string | Point[]; transform?: string }
  | { type: 'polyline'; points: string | Point[]; transform?: string }
  | { type: 'line'; x1: number; y1: number; x2: number; y2: number; transform?: string }
  | { type: 'path'; d: string; fillRule?: FillRule; transform?: string }
  | string

export interface BooleanResult {
  op: BooleanOp
  d: string
  fillRule: FillRule
  bounds: Box
  /** Wraps the resulting path in a standalone `<svg>` document string. */
  toSvg: (options?: { fill?: string; stroke?: string; strokeWidth?: number; padding?: number }) => string
}

interface ParsedShape {
  subpaths: Subpath[]
  fillRule: FillRule
}

interface RingRegion {
  rings: Point[][]
  fillRule: FillRule
}

interface Segment {
  a: Point
  b: Point
  minX: number
  minY: number
  maxX: number
  maxY: number
}

interface DirectedEdge {
  from: number
  to: number
  used: boolean
}

const COORD_EPS = 1e-6
const MERGE_EPS = 1e-5
const T_EPS = 1e-7
const AREA_EPS = 1e-6
const FLATNESS_TOLERANCE = 0.25
const MAX_FLATTEN_DEPTH = 8
const KAPPA = 0.5522847498
const DEFAULT_VIEWPORT: Viewport = { width: 100, height: 100 }
const NUMBER_RE = /[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g
const ATTR_RE = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

function roundOut(value: number, precision = 1000): number {
  const rounded = Math.round(value * precision) / precision
  return rounded === 0 ? 0 : rounded
}

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  ATTR_RE.lastIndex = 0
  for (let match = ATTR_RE.exec(raw); match; match = ATTR_RE.exec(raw)) {
    attrs[match[1]!.toLowerCase()] = match[2] ?? match[3] ?? ''
  }
  return attrs
}

function parseViewBox(raw: string | undefined): [number, number, number, number] | null {
  if (!raw) return null
  const nums = raw.match(NUMBER_RE)?.map(Number)
  if (!nums || nums.length !== 4 || !nums.every(Number.isFinite) || nums[2]! <= 0 || nums[3]! <= 0) {
    return null
  }
  return nums as [number, number, number, number]
}

function resolveViewport(attrs: Record<string, string>, parent: Viewport): Viewport {
  const vb = parseViewBox(attrs.viewbox)
  if (vb) return { width: vb[2], height: vb[3] }
  const width = parseLength(attrs.width, parent.width)
  const height = parseLength(attrs.height, parent.height)
  return {
    width: width !== null && width > 0 ? width : parent.width,
    height: height !== null && height > 0 ? height : parent.height,
  }
}

function viewportReference(name: string, viewport: Viewport): number {
  if (/^(x\d?|cx|width|rx)$/.test(name)) return viewport.width
  if (/^(y\d?|cy|height|ry)$/.test(name)) return viewport.height
  return Math.hypot(viewport.width, viewport.height) / Math.SQRT2
}

function numAttr(attrs: Record<string, string>, name: string, viewport: Viewport, fallback = 0): number {
  const raw = attrs[name]
  if (raw === undefined || raw.trim() === '') return fallback
  return parseLength(raw, viewportReference(name, viewport)) ?? fallback
}

function parseStyleDeclaration(style: string | undefined, property: string): string | undefined {
  if (!style) return undefined
  let value: string | undefined
  const target = property.toLowerCase()
  for (const part of style.split(';')) {
    const colon = part.indexOf(':')
    if (colon === -1) continue
    const key = part.slice(0, colon).trim().toLowerCase()
    if (key !== target) continue
    const rawVal = part
      .slice(colon + 1)
      .trim()
      .toLowerCase()
      .replace(/\s*!important\s*$/, '')
    if (rawVal === 'evenodd' || rawVal === 'nonzero' || rawVal === 'inherit') value = rawVal
  }
  return value
}

function resolveFillRule(attrs: Record<string, string>, inherited: FillRule): FillRule {
  const fromStyle = parseStyleDeclaration(attrs.style, 'fill-rule')
  if (fromStyle === 'inherit') return inherited
  if (fromStyle === 'evenodd' || fromStyle === 'nonzero') return fromStyle
  const fromAttr = attrs['fill-rule']?.trim().toLowerCase()
  if (fromAttr === 'evenodd' || fromAttr === 'nonzero') return fromAttr
  return inherited
}

function parsePointsList(raw: string | Point[]): Point[] {
  if (Array.isArray(raw)) return raw.map((p) => ({ x: p.x, y: p.y }))
  const nums = raw.match(NUMBER_RE)?.map(Number) ?? []
  const points: Point[] = []
  for (let i = 0; i + 1 < nums.length; i += 2) {
    const x = nums[i]!
    const y = nums[i + 1]!
    if (Number.isFinite(x) && Number.isFinite(y)) points.push({ x, y })
  }
  return points
}

function ellipseSubpath(cx: number, cy: number, rx: number, ry: number): Subpath {
  return {
    closed: true,
    points: [
      { x: cx + rx, y: cy, handleIn: { x: 0, y: -ry * KAPPA }, handleOut: { x: 0, y: ry * KAPPA } },
      { x: cx, y: cy + ry, handleIn: { x: rx * KAPPA, y: 0 }, handleOut: { x: -rx * KAPPA, y: 0 } },
      { x: cx - rx, y: cy, handleIn: { x: 0, y: ry * KAPPA }, handleOut: { x: 0, y: -ry * KAPPA } },
      { x: cx, y: cy - ry, handleIn: { x: -rx * KAPPA, y: 0 }, handleOut: { x: rx * KAPPA, y: 0 } },
    ],
  }
}

function rectSubpath(x: number, y: number, width: number, height: number, rxRaw = 0, ryRaw = 0): Subpath | null {
  if (width <= 0 || height <= 0) return null
  let rx = rxRaw > 0 ? rxRaw : 0
  let ry = ryRaw > 0 ? ryRaw : 0
  if (rx === 0 && ry > 0) rx = ry
  else if (ry === 0 && rx > 0) ry = rx
  rx = Math.min(rx, width / 2)
  ry = Math.min(ry, height / 2)
  if (rx <= 0 || ry <= 0) {
    return {
      closed: true,
      points: [
        { x, y },
        { x: x + width, y },
        { x: x + width, y: y + height },
        { x, y: y + height },
      ],
    }
  }
  const hx = { x: rx * KAPPA, y: 0 }
  const hy = { x: 0, y: ry * KAPPA }
  const raw = [
    { x: x + rx, y, handleIn: { x: -hx.x, y: 0 } },
    { x: x + width - rx, y, handleOut: hx },
    { x: x + width, y: y + ry, handleIn: { x: 0, y: -hy.y } },
    { x: x + width, y: y + height - ry, handleOut: hy },
    { x: x + width - rx, y: y + height, handleIn: hx },
    { x: x + rx, y: y + height, handleOut: { x: -hx.x, y: 0 } },
    { x, y: y + height - ry, handleIn: hy },
    { x, y: y + ry, handleOut: { x: 0, y: -hy.y } },
  ]
  const points = raw.filter((pt, index) => {
    const prev = raw[(index + raw.length - 1) % raw.length]!
    if (Math.abs(pt.x - prev.x) > COORD_EPS || Math.abs(pt.y - prev.y) > COORD_EPS) return true
    prev.handleOut = pt.handleOut
    return false
  })
  return { closed: true, points }
}

function applyOptionalTransform(subpaths: Subpath[], transform?: string): Subpath[] {
  if (!transform) return subpaths
  const matrix = parseTransform(transform)
  return matrix ? transformSubpaths(subpaths, matrix) : subpaths
}

function parseElementAttributes(
  tag: string,
  attrs: Record<string, string>,
  parentMatrix: Matrix,
  inheritedFillRule: FillRule,
  viewport: Viewport,
): ParsedShape | null {
  const local = parseTransform(attrs.transform) ?? IDENTITY
  const matrix = multiply(parentMatrix, local)
  const fillRule = resolveFillRule(attrs, inheritedFillRule)
  let subpaths: Subpath[] | null = null

  switch (tag) {
    case 'path':
      subpaths = attrs.d ? parsePathData(attrs.d) : null
      break
    case 'rect': {
      const hasRx = attrs.rx !== undefined && attrs.rx.trim() !== ''
      const hasRy = attrs.ry !== undefined && attrs.ry.trim() !== ''
      const rx = hasRx ? numAttr(attrs, 'rx', viewport) : hasRy ? numAttr(attrs, 'ry', viewport) : 0
      const ry = hasRy ? numAttr(attrs, 'ry', viewport) : hasRx ? numAttr(attrs, 'rx', viewport) : 0
      const sp = rectSubpath(
        numAttr(attrs, 'x', viewport),
        numAttr(attrs, 'y', viewport),
        numAttr(attrs, 'width', viewport),
        numAttr(attrs, 'height', viewport),
        rx,
        ry,
      )
      subpaths = sp ? [sp] : null
      break
    }
    case 'circle': {
      const r = numAttr(attrs, 'r', viewport)
      subpaths = r > 0 ? [ellipseSubpath(numAttr(attrs, 'cx', viewport), numAttr(attrs, 'cy', viewport), r, r)] : null
      break
    }
    case 'ellipse': {
      const rx = numAttr(attrs, 'rx', viewport)
      const ry = numAttr(attrs, 'ry', viewport)
      subpaths =
        rx > 0 && ry > 0
          ? [ellipseSubpath(numAttr(attrs, 'cx', viewport), numAttr(attrs, 'cy', viewport), rx, ry)]
          : null
      break
    }
    case 'polygon':
    case 'polyline': {
      const points = parsePointsList(attrs.points ?? '')
      subpaths = points.length >= 2 ? [{ points, closed: tag === 'polygon' }] : null
      break
    }
    case 'line':
      subpaths = [
        {
          points: [
            { x: numAttr(attrs, 'x1', viewport), y: numAttr(attrs, 'y1', viewport) },
            { x: numAttr(attrs, 'x2', viewport), y: numAttr(attrs, 'y2', viewport) },
          ],
          closed: false,
        },
      ]
      break
    default:
      return null
  }
  if (!subpaths?.length) return null
  return { subpaths: transformSubpaths(subpaths, matrix), fillRule }
}

/** Parse shape elements from an SVG markup string without a DOM, skipping definition subtrees. */
function parseSvgMarkup(svg: string): ParsedShape[] {
  const shapes: ParsedShape[] = []
  const tagRe = /<!--[\s\S]*?-->|<\/?([a-zA-Z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>/g
  const transformStack: Matrix[] = [IDENTITY]
  const fillRuleStack: FillRule[] = ['nonzero']
  const viewportStack: Viewport[] = [DEFAULT_VIEWPORT]
  const skipStack: string[] = []
  const groupTags: string[] = []

  for (let match = tagRe.exec(svg); match; match = tagRe.exec(svg)) {
    const token = match[0]
    if (token.startsWith('<!--')) continue
    const isClose = token.startsWith('</')
    const rawTag = match[1]!.toLowerCase()
    const tag = rawTag.includes(':') ? rawTag.split(':').pop()! : rawTag
    const attrText = match[2] ?? ''
    const selfClosing = match[3] === '/'

    if (isClose) {
      if (skipStack.length > 0) {
        if (skipStack.at(-1) === tag) skipStack.pop()
      } else if (groupTags.length > 0 && groupTags.at(-1) === tag) {
        groupTags.pop()
        transformStack.pop()
        fillRuleStack.pop()
        viewportStack.pop()
      }
      continue
    }

    if (skipStack.length > 0) {
      if (!selfClosing && isVectorSkipTag(tag)) skipStack.push(tag)
      continue
    }

    if (isVectorSkipTag(tag)) {
      if (!selfClosing) skipStack.push(tag)
      continue
    }

    const attrs = parseAttributes(attrText)
    if (isVectorShapeTag(tag)) {
      const parsed = parseElementAttributes(
        tag,
        attrs,
        transformStack.at(-1)!,
        fillRuleStack.at(-1)!,
        viewportStack.at(-1)!,
      )
      if (parsed) shapes.push(parsed)
    } else if (!selfClosing && (tag === 'g' || tag === 'svg' || tag === 'a')) {
      const local = parseTransform(attrs.transform) ?? IDENTITY
      transformStack.push(multiply(transformStack.at(-1)!, local))
      fillRuleStack.push(resolveFillRule(attrs, fillRuleStack.at(-1)!))
      viewportStack.push(tag === 'svg' ? resolveViewport(attrs, viewportStack.at(-1)!) : viewportStack.at(-1)!)
      groupTags.push(tag)
    }
  }
  return shapes
}

function parsePrimitive(input: VectorPrimitiveInput): ParsedShape[] {
  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (!trimmed) return []
    if (trimmed.startsWith('<')) return parseSvgMarkup(trimmed)
    const subpaths = parsePathData(trimmed)
    return subpaths ? [{ subpaths, fillRule: 'nonzero' }] : []
  }

  let subpaths: Subpath[] | null = null
  let fillRule: FillRule = 'nonzero'
  switch (input.type) {
    case 'rect': {
      const sp = rectSubpath(input.x, input.y, input.width, input.height, input.rx, input.ry)
      subpaths = sp ? [sp] : null
      break
    }
    case 'circle':
      subpaths = input.r > 0 ? [ellipseSubpath(input.cx, input.cy, input.r, input.r)] : null
      break
    case 'ellipse':
      subpaths = input.rx > 0 && input.ry > 0 ? [ellipseSubpath(input.cx, input.cy, input.rx, input.ry)] : null
      break
    case 'polygon': {
      const points = parsePointsList(input.points)
      subpaths = points.length >= 3 ? [{ points, closed: true }] : null
      break
    }
    case 'polyline': {
      const points = parsePointsList(input.points)
      subpaths = points.length >= 2 ? [{ points, closed: false }] : null
      break
    }
    case 'line':
      subpaths = [
        {
          points: [
            { x: input.x1, y: input.y1 },
            { x: input.x2, y: input.y2 },
          ],
          closed: false,
        },
      ]
      break
    case 'path':
      subpaths = parsePathData(input.d)
      fillRule = input.fillRule ?? 'nonzero'
      break
  }
  if (!subpaths?.length) return []
  return [{ subpaths: applyOptionalTransform(subpaths, input.transform), fillRule }]
}

/* ---- Curve flattening & ring geometry ---- */

function pointDist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

function pointToLineDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy)
  if (len <= COORD_EPS) return pointDist(p, a)
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len
}

function flattenCubic(p0: Point, c1: Point, c2: Point, p3: Point, out: Point[], depth = 0): void {
  if (
    depth >= MAX_FLATTEN_DEPTH ||
    (pointToLineDist(c1, p0, p3) <= FLATNESS_TOLERANCE && pointToLineDist(c2, p0, p3) <= FLATNESS_TOLERANCE)
  ) {
    out.push({ x: p3.x, y: p3.y })
    return
  }
  const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  const p01 = mid(p0, c1)
  const p12 = mid(c1, c2)
  const p23 = mid(c2, p3)
  const p012 = mid(p01, p12)
  const p123 = mid(p12, p23)
  const p0123 = mid(p012, p123)
  flattenCubic(p0, p01, p012, p0123, out, depth + 1)
  flattenCubic(p0123, p123, p23, p3, out, depth + 1)
}

function isNonDegenerateRing(ring: Point[]): boolean {
  if (ring.length < 3) return false
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let perimeter = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!
    const b = ring[(i + 1) % ring.length]!
    if (a.x < minX) minX = a.x
    if (a.y < minY) minY = a.y
    if (a.x > maxX) maxX = a.x
    if (a.y > maxY) maxY = a.y
    perimeter += pointDist(a, b)
  }
  return perimeter > MERGE_EPS && maxX - minX > MERGE_EPS && maxY - minY > MERGE_EPS
}

function subpathToRing(subpath: Subpath): Point[] | null {
  if (!subpath.closed || subpath.points.length < 2) return null
  const pts: Point[] = []
  const count = subpath.points.length
  const first = subpath.points[0]!
  pts.push({ x: first.x, y: first.y })

  for (let i = 1; i <= count; i++) {
    const from = subpath.points[i - 1]!
    const to = subpath.points[i % count]!
    const curved = !!(from.handle || to.handle || from.handleOut || to.handleIn)
    if (curved) {
      const c1 = {
        x: from.x + (from.handleOut?.x ?? from.handle?.x ?? 0),
        y: from.y + (from.handleOut?.y ?? from.handle?.y ?? 0),
      }
      const c2 = {
        x: to.x + (to.handleIn?.x ?? -(to.handle?.x ?? 0)),
        y: to.y + (to.handleIn?.y ?? -(to.handle?.y ?? 0)),
      }
      /* Sanity-sample midpoint when handles collapse close to endpoints. */
      if (pointDist(from, c1) <= COORD_EPS && pointDist(to, c2) <= COORD_EPS) {
        pts.push({ x: to.x, y: to.y })
      } else {
        flattenCubic(from, c1, c2, to, pts)
      }
    } else if (i < count) {
      pts.push({ x: to.x, y: to.y })
    }
  }

  /* Fallback: ensure at least 3 distinct vertices even for tiny curves. Do not
     filter by total signed area here: self-crossing shapes (e.g. bowties) sum
     to zero before subdivision splits their lobes. */
  const cleaned = dedupeAndSimplifyRing(pts)
  if (cleaned.length < 3) {
    const sampled: Point[] = []
    for (let i = 0; i < count; i++) {
      const from = subpath.points[i]!
      const to = subpath.points[(i + 1) % count]!
      sampled.push({ x: from.x, y: from.y })
      if (from.handle || to.handle || from.handleOut || to.handleIn) {
        sampled.push(pointOnSegment(from, to, 0.5))
      }
    }
    const retry = dedupeAndSimplifyRing(sampled)
    return isNonDegenerateRing(retry) ? retry : null
  }
  return isNonDegenerateRing(cleaned) ? cleaned : null
}

function dedupeAndSimplifyRing(raw: Point[], collinearEps = 1e-7): Point[] {
  const deduped: Point[] = []
  for (const pt of raw) {
    const prev = deduped.at(-1)
    if (!prev || pointDist(prev, pt) > MERGE_EPS) deduped.push({ x: pt.x, y: pt.y })
  }
  while (deduped.length > 1 && pointDist(deduped[0]!, deduped.at(-1)!) <= MERGE_EPS) {
    deduped.pop()
  }
  if (deduped.length < 3) return deduped

  const out: Point[] = []
  const n = deduped.length
  for (let i = 0; i < n; i++) {
    const prev = deduped[(i - 1 + n) % n]!
    const curr = deduped[i]!
    const next = deduped[(i + 1) % n]!
    if (pointToLineDist(curr, prev, next) <= collinearEps) {
      const dot = (curr.x - prev.x) * (next.x - curr.x) + (curr.y - prev.y) * (next.y - curr.y)
      if (dot >= 0) continue
    }
    out.push(curr)
  }
  return out
}

function signedArea(ring: Point[]): number {
  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!
    const b = ring[(i + 1) % ring.length]!
    sum += a.x * b.y - b.x * a.y
  }
  return sum / 2
}

function ringToSegments(ring: Point[]): Segment[] {
  const segs: Segment[] = []
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!
    const b = ring[(i + 1) % ring.length]!
    if (pointDist(a, b) <= MERGE_EPS) continue
    segs.push({
      a,
      b,
      minX: Math.min(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxX: Math.max(a.x, b.x),
      maxY: Math.max(a.y, b.y),
    })
  }
  return segs
}

function pointInRegion(p: Point, region: RingRegion): boolean {
  if (!region.rings.length) return false
  if (region.fillRule === 'evenodd') {
    let inside = false
    for (const ring of region.rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j]!
        const b = ring[i]!
        if (a.y > p.y !== b.y > p.y) {
          const xAtY = a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y)
          if (p.x < xAtY) inside = !inside
        }
      }
    }
    return inside
  }
  let winding = 0
  for (const ring of region.rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!
      const b = ring[(i + 1) % ring.length]!
      if (a.y <= p.y) {
        if (b.y > p.y && (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y) > 0) winding++
      } else {
        if (b.y <= p.y && (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y) < 0) winding--
      }
    }
  }
  return winding !== 0
}

/* ---- Planar arrangement boolean engine ---- */

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx
}

function recordSplit(splits: number[], t: number): void {
  if (t <= T_EPS || t >= 1 - T_EPS) return
  for (const existing of splits) {
    if (Math.abs(existing - t) <= T_EPS) return
  }
  splits.push(t)
}

function projectParam(p: Point, seg: Segment): number {
  const dx = seg.b.x - seg.a.x
  const dy = seg.b.y - seg.a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq <= COORD_EPS * COORD_EPS) return -1
  return ((p.x - seg.a.x) * dx + (p.y - seg.a.y) * dy) / lenSq
}

function collectSegmentSplits(s1: Segment, s2: Segment, splits1: number[], splits2: number[]): void {
  if (
    s1.maxX + COORD_EPS < s2.minX ||
    s2.maxX + COORD_EPS < s1.minX ||
    s1.maxY + COORD_EPS < s2.minY ||
    s2.maxY + COORD_EPS < s1.minY
  ) {
    return
  }
  const d1x = s1.b.x - s1.a.x
  const d1y = s1.b.y - s1.a.y
  const d2x = s2.b.x - s2.a.x
  const d2y = s2.b.y - s2.a.y
  const len1 = Math.hypot(d1x, d1y)
  const len2 = Math.hypot(d2x, d2y)
  const denom = cross(d1x, d1y, d2x, d2y)

  if (Math.abs(denom) <= 1e-9 * len1 * len2) {
    /* Parallel: check collinearity and split on any overlapping endpoints. */
    if (pointToLineDist(s2.a, s1.a, s1.b) > COORD_EPS) return
    recordSplit(splits1, projectParam(s2.a, s1))
    recordSplit(splits1, projectParam(s2.b, s1))
    recordSplit(splits2, projectParam(s1.a, s2))
    recordSplit(splits2, projectParam(s1.b, s2))
    return
  }

  const rx = s2.a.x - s1.a.x
  const ry = s2.a.y - s1.a.y
  const t = cross(rx, ry, d2x, d2y) / denom
  const u = cross(rx, ry, d1x, d1y) / denom
  if (t < -T_EPS || t > 1 + T_EPS || u < -T_EPS || u > 1 + T_EPS) return
  recordSplit(splits1, Math.min(1, Math.max(0, t)))
  recordSplit(splits2, Math.min(1, Math.max(0, u)))
}

class VertexInterner {
  readonly points: Point[] = []
  private readonly buckets = new Map<string, number[]>()
  private readonly cellSize = 1e-3

  intern(p: Point): number {
    const cx = Math.floor(p.x / this.cellSize)
    const cy = Math.floor(p.y / this.cellSize)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = this.buckets.get(`${cx + dx},${cy + dy}`)
        if (!list) continue
        for (const id of list) {
          if (pointDist(this.points[id]!, p) <= MERGE_EPS) return id
        }
      }
    }
    const id = this.points.length
    this.points.push({ x: p.x, y: p.y })
    const key = `${cx},${cy}`
    const list = this.buckets.get(key)
    if (list) list.push(id)
    else this.buckets.set(key, [id])
    return id
  }
}

function pointToSegmentDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq <= COORD_EPS * COORD_EPS) return pointDist(p, a)
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

function opPredicate(op: BooleanOp, inA: boolean, inB: boolean): boolean {
  switch (op) {
    case 'union':
      return inA || inB
    case 'intersect':
      return inA && inB
    case 'subtract':
      return inA && !inB
    case 'exclude':
      return inA !== inB
  }
}

function positiveAngle(radians: number): number {
  const twoPi = Math.PI * 2
  let a = radians % twoPi
  if (a <= 1e-12) a += twoPi
  return a
}

function traceLoops(points: Point[], edges: DirectedEdge[]): Point[][] {
  const outgoing = new Map<number, DirectedEdge[]>()
  for (const edge of edges) {
    const list = outgoing.get(edge.from)
    if (list) list.push(edge)
    else outgoing.set(edge.from, [edge])
  }

  const loops: Point[][] = []
  for (const startEdge of edges) {
    if (startEdge.used) continue
    const ring: Point[] = []
    let current = startEdge
    let guard = 0
    while (!current.used && guard++ <= edges.length) {
      current.used = true
      ring.push(points[current.from]!)
      if (current.to === startEdge.from) break
      const candidates = outgoing.get(current.to)?.filter((e) => !e.used) ?? []
      if (!candidates.length) break
      if (candidates.length === 1) {
        current = candidates[0]!
        continue
      }
      /* Hug the interior on the left at pinch vertices so touching corners stay separate loops. */
      const prev = points[current.from]!
      const here = points[current.to]!
      const revAngle = Math.atan2(prev.y - here.y, prev.x - here.x)
      let best = candidates[0]!
      let bestTurn = Infinity
      for (const candidate of candidates) {
        const next = points[candidate.to]!
        const outAngle = Math.atan2(next.y - here.y, next.x - here.x)
        const turn = positiveAngle(revAngle - outAngle)
        if (turn < bestTurn) {
          bestTurn = turn
          best = candidate
        }
      }
      current = best
    }
    const simplified = dedupeAndSimplifyRing(ring)
    if (simplified.length >= 3 && Math.abs(signedArea(simplified)) > AREA_EPS) {
      loops.push(simplified)
    }
  }
  return loops
}

function binaryBoolean(op: BooleanOp, regionA: RingRegion, regionB: RingRegion): RingRegion {
  const allSegs: Segment[] = []
  for (const ring of regionA.rings) allSegs.push(...ringToSegments(ring))
  for (const ring of regionB.rings) allSegs.push(...ringToSegments(ring))
  if (!allSegs.length) return { rings: [], fillRule: 'nonzero' }

  const splits: number[][] = allSegs.map(() => [0, 1])
  for (let i = 0; i < allSegs.length; i++) {
    for (let j = i + 1; j < allSegs.length; j++) {
      collectSegmentSplits(allSegs[i]!, allSegs[j]!, splits[i]!, splits[j]!)
    }
  }

  const interner = new VertexInterner()
  const uniqueEdges = new Set<string>()
  const atomic: { u: number; v: number; minX: number; minY: number; maxX: number; maxY: number }[] = []

  for (let i = 0; i < allSegs.length; i++) {
    const seg = allSegs[i]!
    const ts = splits[i]!.sort((a, b) => a - b)
    for (let k = 0; k + 1 < ts.length; k++) {
      const t0 = ts[k]!
      const t1 = ts[k + 1]!
      if (t1 - t0 <= T_EPS) continue
      const p0 = { x: seg.a.x + (seg.b.x - seg.a.x) * t0, y: seg.a.y + (seg.b.y - seg.a.y) * t0 }
      const p1 = { x: seg.a.x + (seg.b.x - seg.a.x) * t1, y: seg.a.y + (seg.b.y - seg.a.y) * t1 }
      const u = interner.intern(p0)
      const v = interner.intern(p1)
      if (u === v) continue
      const key = u < v ? `${u}:${v}` : `${v}:${u}`
      if (uniqueEdges.has(key)) continue
      uniqueEdges.add(key)
      const a = interner.points[u]!
      const b = interner.points[v]!
      atomic.push({
        u,
        v,
        minX: Math.min(a.x, b.x),
        minY: Math.min(a.y, b.y),
        maxX: Math.max(a.x, b.x),
        maxY: Math.max(a.y, b.y),
      })
    }
  }

  const boundary: DirectedEdge[] = []
  for (let i = 0; i < atomic.length; i++) {
    const edge = atomic[i]!
    const a = interner.points[edge.u]!
    const b = interner.points[edge.v]!
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len = Math.hypot(dx, dy)
    if (len <= MERGE_EPS) continue
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const nx = -dy / len
    const ny = dx / len

    let minOtherDist = Infinity
    const searchPad = 1e-2
    for (let j = 0; j < atomic.length; j++) {
      if (i === j) continue
      const other = atomic[j]!
      if (
        mid.x + searchPad < other.minX ||
        mid.x - searchPad > other.maxX ||
        mid.y + searchPad < other.minY ||
        mid.y - searchPad > other.maxY
      ) {
        continue
      }
      const dist = pointToSegmentDist(mid, interner.points[other.u]!, interner.points[other.v]!)
      if (dist < minOtherDist) minOtherDist = dist
    }

    const probe = Math.max(1e-7, Math.min(1e-3, len * 0.25, minOtherDist * 0.25))
    const leftPt = { x: mid.x + nx * probe, y: mid.y + ny * probe }
    const rightPt = { x: mid.x - nx * probe, y: mid.y - ny * probe }
    const leftIn = opPredicate(op, pointInRegion(leftPt, regionA), pointInRegion(leftPt, regionB))
    const rightIn = opPredicate(op, pointInRegion(rightPt, regionA), pointInRegion(rightPt, regionB))

    if (leftIn === rightIn) continue
    boundary.push(leftIn ? { from: edge.u, to: edge.v, used: false } : { from: edge.v, to: edge.u, used: false })
  }

  return { rings: traceLoops(interner.points, boundary), fillRule: 'nonzero' }
}

function ringsToPathData(rings: Point[][]): string {
  return rings
    .map((ring) => {
      if (ring.length < 3) return ''
      const commands = [`M ${roundOut(ring[0]!.x)} ${roundOut(ring[0]!.y)}`]
      for (let i = 1; i < ring.length; i++) {
        commands.push(`L ${roundOut(ring[i]!.x)} ${roundOut(ring[i]!.y)}`)
      }
      commands.push('Z')
      return commands.join(' ')
    })
    .filter(Boolean)
    .join(' ')
}

function ringsBounds(rings: Point[][]): Box {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const ring of rings) {
    for (const pt of ring) {
      if (pt.x < minX) minX = pt.x
      if (pt.y < minY) minY = pt.y
      if (pt.x > maxX) maxX = pt.x
      if (pt.y > maxY) maxY = pt.y
    }
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 }
  return {
    x: roundOut(minX),
    y: roundOut(minY),
    width: roundOut(maxX - minX),
    height: roundOut(maxY - minY),
  }
}

function buildBooleanResult(op: BooleanOp, region: RingRegion): BooleanResult {
  const d = ringsToPathData(region.rings)
  const bounds = ringsBounds(region.rings)
  const fillRule = region.fillRule
  return {
    op,
    d,
    fillRule,
    bounds,
    toSvg(options = {}) {
      const pad = options.padding ?? 0
      const vx = roundOut(bounds.x - pad)
      const vy = roundOut(bounds.y - pad)
      const vw = roundOut(bounds.width + pad * 2)
      const vh = roundOut(bounds.height + pad * 2)
      const fill = escapeXmlAttr(options.fill ?? 'currentColor')
      const strokeAttr = options.stroke ? ` stroke="${escapeXmlAttr(options.stroke)}"` : ''
      const strokeWidthAttr =
        options.stroke && options.strokeWidth !== undefined ? ` stroke-width="${options.strokeWidth}"` : ''
      const path = d ? `<path d="${d}" fill="${fill}" fill-rule="${fillRule}"${strokeAttr}${strokeWidthAttr}/>` : ''
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}">${path}</svg>`
    },
  }
}

function shapesToRegion(input: VectorPrimitiveInput): RingRegion {
  const parsed = parsePrimitive(input)
  let acc: RingRegion = { rings: [], fillRule: 'nonzero' }
  for (const shape of parsed) {
    const rings = shape.subpaths.map(subpathToRing).filter((r): r is Point[] => r !== null)
    if (!rings.length) continue
    const next: RingRegion = { rings, fillRule: shape.fillRule }
    acc = acc.rings.length ? binaryBoolean('union', acc, next) : next
  }
  return acc
}

/** Perform an SVG boolean operation across one or more shape/path primitives.
 *  - `union`: combines all shapes
 *  - `intersect`: keeps the area common to all shapes
 *  - `subtract`: subtracts subsequent shapes from the first
 *  - `exclude`: symmetric difference (XOR) folded left-to-right
 *  Open primitives (`line`, `polyline`, open `path`) have zero area and are skipped. */
export function booleanOp(op: BooleanOp, shapes: VectorPrimitiveInput[]): BooleanResult {
  const regions = shapes.map(shapesToRegion)
  if (!regions.length) return buildBooleanResult(op, { rings: [], fillRule: 'nonzero' })
  if (op === 'intersect' && regions.some((r) => r.rings.length === 0)) {
    return buildBooleanResult(op, { rings: [], fillRule: 'nonzero' })
  }
  let acc = regions[0]!
  for (let i = 1; i < regions.length; i++) {
    acc = binaryBoolean(op, acc, regions[i]!)
  }
  /* Normalize single-shape input so winding and collinear vertices match multi-shape output. */
  if (regions.length === 1 && acc.rings.length) {
    acc = binaryBoolean('union', acc, { rings: [], fillRule: 'nonzero' })
  }
  return buildBooleanResult(op, acc)
}

/** Flatten any mix of shapes and paths (preserving curves and open segments) into one compound path `d`. */
export function flattenShapes(shapes: VectorPrimitiveInput[]): string {
  const all: Subpath[] = []
  for (const input of shapes) {
    for (const shape of parsePrimitive(input)) all.push(...shape.subpaths)
  }
  return all.length ? subpathsData(all) : ''
}

/* ---- Clip masking ---- */

function svgWrapperTransform(attrs: Record<string, string>): string {
  const parts: string[] = []
  const outer = attrs.transform?.trim()
  if (outer && outer !== 'none') parts.push(outer)

  const vb = parseViewBox(attrs.viewbox)
  if (vb) {
    const [minX, minY, vbW, vbH] = vb
    const rawW = attrs.width !== undefined ? parseLength(attrs.width) : null
    const rawH = attrs.height !== undefined ? parseLength(attrs.height) : null
    const hasW = rawW !== null && rawW > 0
    const hasH = rawH !== null && rawH > 0
    let sx = 1
    let sy = 1
    if (hasW && hasH) {
      sx = rawW / vbW
      sy = rawH / vbH
    } else if (hasW) {
      sx = rawW / vbW
      sy = sx
    } else if (hasH) {
      sy = rawH / vbH
      sx = sy
    }
    if (Math.abs(sx - 1) > COORD_EPS || Math.abs(sy - 1) > COORD_EPS) {
      parts.push(`scale(${roundOut(sx, 1e6)} ${roundOut(sy, 1e6)})`)
    }
    if (Math.abs(minX) > COORD_EPS || Math.abs(minY) > COORD_EPS) {
      parts.push(`translate(${roundOut(-minX)} ${roundOut(-minY)})`)
    }
  }
  return parts.join(' ')
}

function primitiveToClipMarkup(maskShape: VectorPrimitiveInput): string {
  if (typeof maskShape === 'string') {
    const trimmed = maskShape.trim()
    if (!trimmed) return ''
    if (trimmed.startsWith('<')) {
      /* Strip an outer <svg> wrapper while preserving its transform and viewBox mapping. */
      const match = /^<svg\b((?:"[^"]*"|'[^']*'|[^'">])*?)>([\s\S]*)<\/svg>$/i.exec(trimmed)
      if (!match) return /^<svg\b(?:"[^"]*"|'[^']*'|[^'">])*?\/>$/i.test(trimmed) ? '' : trimmed
      const inner = match[2]!.trim()
      if (!inner) return ''
      const wrapperTransform = svgWrapperTransform(parseAttributes(match[1]!))
      return wrapperTransform ? `<g transform="${escapeXmlAttr(wrapperTransform)}">${inner}</g>` : inner
    }
    return `<path d="${escapeXmlAttr(trimmed)}"/>`
  }

  const tf = maskShape.transform ? ` transform="${escapeXmlAttr(maskShape.transform)}"` : ''
  switch (maskShape.type) {
    case 'rect': {
      const rx = maskShape.rx !== undefined ? ` rx="${maskShape.rx}"` : ''
      const ry = maskShape.ry !== undefined ? ` ry="${maskShape.ry}"` : ''
      return `<rect x="${maskShape.x}" y="${maskShape.y}" width="${maskShape.width}" height="${maskShape.height}"${rx}${ry}${tf}/>`
    }
    case 'circle':
      return `<circle cx="${maskShape.cx}" cy="${maskShape.cy}" r="${maskShape.r}"${tf}/>`
    case 'ellipse':
      return `<ellipse cx="${maskShape.cx}" cy="${maskShape.cy}" rx="${maskShape.rx}" ry="${maskShape.ry}"${tf}/>`
    case 'polygon':
      return `<polygon points="${escapeXmlAttr(
        Array.isArray(maskShape.points) ? maskShape.points.map((p) => `${p.x},${p.y}`).join(' ') : maskShape.points,
      )}"${tf}/>`
    case 'polyline':
      return `<polyline points="${escapeXmlAttr(
        Array.isArray(maskShape.points) ? maskShape.points.map((p) => `${p.x},${p.y}`).join(' ') : maskShape.points,
      )}"${tf}/>`
    case 'line':
      return `<line x1="${maskShape.x1}" y1="${maskShape.y1}" x2="${maskShape.x2}" y2="${maskShape.y2}"${tf}/>`
    case 'path': {
      const fr = maskShape.fillRule ? ` clip-rule="${maskShape.fillRule}"` : ''
      return `<path d="${escapeXmlAttr(maskShape.d)}"${fr}${tf}/>`
    }
  }
}

function collectExistingIds(svg: string): Set<string> {
  const ids = new Set<string>()
  const tagRe = /<!--[\s\S]*?-->|<[a-zA-Z][\w:.-]*((?:"[^"]*"|'[^']*'|[^'">])*?)>/g
  for (let match = tagRe.exec(svg); match; match = tagRe.exec(svg)) {
    if (match[0].startsWith('<!--')) continue
    const attrs = parseAttributes(match[1] ?? '')
    if (attrs.id) ids.add(attrs.id)
  }
  return ids
}

function rewriteUrlRefs(value: string, renames: Map<string, string>): string {
  return value.replace(/url\(\s*(["']?)#([^)"'\s]+)\1\s*\)/gi, (full, quote: string, refId: string) => {
    const next = renames.get(refId)
    return next ? `url(${quote}#${next}${quote})` : full
  })
}

function rewriteTagIds(tag: string, renames: Map<string, string>): string {
  return tag.replace(
    /(\s)([a-zA-Z_:][\w:.-]*)(\s*=\s*)(?:"([^"]*)"|'([^']*)')/g,
    (full, ws: string, name: string, eq: string, dq: string | undefined, sq: string | undefined) => {
      const quote = dq !== undefined ? '"' : "'"
      const value = dq ?? sq ?? ''
      const lower = name.toLowerCase()
      if (lower === 'id') {
        const next = renames.get(value)
        return next ? `${ws}${name}${eq}${quote}${next}${quote}` : full
      }
      if (lower === 'href' || lower === 'xlink:href') {
        const match = /^(\s*)#([^\s]+)(\s*)$/.exec(value)
        if (!match) return full
        const next = renames.get(match[2]!)
        return next ? `${ws}${name}${eq}${quote}${match[1]}#${next}${match[3]}${quote}` : full
      }
      const replaced = rewriteUrlRefs(value, renames)
      return replaced === value ? full : `${ws}${name}${eq}${quote}${replaced}${quote}`
    },
  )
}

function rewriteMaskIds(markup: string, renames: Map<string, string>): string {
  if (!renames.size) return markup
  let inStyle = false
  return markup.replace(
    /<!--[\s\S]*?-->|<\/?[a-zA-Z][\w:.-]*(?:"[^"]*"|'[^']*'|[^'">])*?>|url\(\s*(["']?)#([^)"'\s]+)\1\s*\)/gi,
    (token, quote: string | undefined, refId: string | undefined) => {
      if (token.startsWith('<!--')) return token
      if (token.startsWith('<')) {
        if (/^<style\b/i.test(token) && !token.endsWith('/>')) inStyle = true
        else if (/^<\/style\b/i.test(token)) inStyle = false
        if (token.startsWith('</')) return token
        return rewriteTagIds(token, renames)
      }
      if (!inStyle || !refId) return token
      const next = renames.get(refId)
      return next ? `url(${quote ?? ''}#${next}${quote ?? ''})` : token
    },
  )
}

function uniqueId(requested: string | undefined, existing: Set<string>): string {
  const sanitized = (requested ?? 'doop-clip').replace(/[^a-zA-Z0-9_-]/g, '').replace(/^[^a-zA-Z_]+/, '') || 'doop-clip'
  if (!existing.has(sanitized)) return sanitized
  let suffix = 1
  while (existing.has(`${sanitized}-${suffix}`)) suffix++
  return `${sanitized}-${suffix}`
}

/** Find a top-level `<defs>` element range inside an SVG's inner markup (skipping nested defs). */
function findTopLevelDefs(inner: string): { start: number; end: number; selfClosing: boolean; openEnd: number } | null {
  const tagRe = /<!--[\s\S]*?-->|<\/?([a-zA-Z][\w:.-]*)(?:"[^"]*"|'[^']*'|[^'">])*?(\/?)>/g
  let depth = 0
  let defsStart = -1
  let defsOpenEnd = -1
  let defsDepth = -1

  for (let match = tagRe.exec(inner); match; match = tagRe.exec(inner)) {
    const token = match[0]
    if (token.startsWith('<!--')) continue
    const isClose = token.startsWith('</')
    const tag = match[1]!.toLowerCase()
    const selfClosing = match[2] === '/'

    if (defsStart === -1) {
      if (tag === 'defs' && depth === 0 && !isClose) {
        if (selfClosing) {
          return {
            start: match.index,
            end: match.index + token.length,
            selfClosing: true,
            openEnd: match.index + token.length,
          }
        }
        defsStart = match.index
        defsOpenEnd = match.index + token.length
        defsDepth = depth
      }
      if (!isClose && !selfClosing) depth++
      else if (isClose && depth > 0) depth--
    } else {
      if (isClose && tag === 'defs' && depth === defsDepth + 1) {
        return { start: defsStart, end: match.index + token.length, selfClosing: false, openEnd: defsOpenEnd }
      }
      if (!isClose && !selfClosing) depth++
      else if (isClose && depth > 0) depth--
    }
  }
  return null
}

/** Wrap `targetSvg` content in `<g clip-path="url(#id)">` backed by a `<clipPath>` in `<defs>`,
 *  preserving existing `<defs>` entries and avoiding ID collisions. */
export function createClipMask(maskShape: string | VectorPrimitiveInput, targetSvg: string, maskId?: string): string {
  const rawClipMarkup = primitiveToClipMarkup(maskShape)
  if (!rawClipMarkup) return targetSvg

  const targetIds = collectExistingIds(targetSvg)
  const maskIds = collectExistingIds(rawClipMarkup)
  const reserved = new Set<string>([...targetIds, ...maskIds])
  const renames = new Map<string, string>()
  for (const existingMaskId of maskIds) {
    if (!targetIds.has(existingMaskId)) continue
    const renamed = uniqueId(existingMaskId, reserved)
    reserved.add(renamed)
    renames.set(existingMaskId, renamed)
  }

  const clipMarkup = rewriteMaskIds(rawClipMarkup, renames)
  const id = uniqueId(maskId, reserved)
  const clipDef = `<clipPath id="${id}">${clipMarkup}</clipPath>`
  const trimmed = targetSvg.trim()

  const selfClosingRoot = /^<svg\b((?:"[^"]*"|'[^']*'|[^'">])*?)\/>$/i.exec(trimmed)
  if (selfClosingRoot) {
    return `<svg${selfClosingRoot[1]}><defs>${clipDef}</defs><g clip-path="url(#${id})"></g></svg>`
  }

  const openMatch = /^<svg\b(?:"[^"]*"|'[^']*'|[^'">])*?>/i.exec(trimmed)
  const closeIndex = openMatch ? trimmed.toLowerCase().lastIndexOf('</svg>') : -1
  if (!openMatch || closeIndex < openMatch[0].length) {
    return `<svg xmlns="http://www.w3.org/2000/svg"><defs>${clipDef}</defs><g clip-path="url(#${id})">${trimmed}</g></svg>`
  }

  const openTag = openMatch[0]
  const inner = trimmed.slice(openTag.length, closeIndex)
  const closeTag = trimmed.slice(closeIndex)
  const defs = findTopLevelDefs(inner)

  if (!defs) {
    return `${openTag}<defs>${clipDef}</defs><g clip-path="url(#${id})">${inner}</g>${closeTag}`
  }

  let updatedDefs: string
  if (defs.selfClosing) {
    const rawSelf = inner.slice(defs.start, defs.end)
    const attrs = rawSelf.replace(/^<defs\b/i, '').replace(/\/>$/, '')
    updatedDefs = `<defs${attrs}>${clipDef}</defs>`
  } else {
    const beforeClose = inner.slice(defs.start, defs.end).replace(/<\/defs\s*>$/i, '')
    updatedDefs = `${beforeClose}${clipDef}</defs>`
  }

  const rest = `${inner.slice(0, defs.start)}${inner.slice(defs.end)}`
  return `${openTag}${updatedDefs}<g clip-path="url(#${id})">${rest}</g>${closeTag}`
}

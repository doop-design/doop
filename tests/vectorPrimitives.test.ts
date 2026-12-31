// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_POLYGON_SIDES,
  DEFAULT_STAR_INNER_RATIO,
  DEFAULT_STAR_POINTS,
  DRAWING_INK_ON_DARK,
  defaultDrawing,
  drawingBounds,
  drawingDocument,
  lineDrawing,
  onPixelGrid,
  polygonPoints,
  snapLineEnd,
  starPoints,
} from '../src/lib/drawing'
import { TOOLS, isDrawingTool, resolvePointerAction, toolForKey, toolForKeyEvent } from '../src/lib/tools'
import { vectorShapes } from '../src/lib/vectorShapes'

const parseHtml = (html: string) => new DOMParser().parseFromString(html, 'text/html')

describe('vector primitive tools metadata & shortcuts', () => {
  it('recognizes line, arrow, polygon, and star as drawing tools', () => {
    for (const tool of ['line', 'arrow', 'polygon', 'star'] as const) {
      expect(isDrawingTool(tool)).toBe(true)
      expect(
        resolvePointerAction({ tool, target: 'background', button: 0, pointerType: 'mouse', spaceHeld: false }),
      ).toBe('draw')
      expect(resolvePointerAction({ tool, target: 'frame', button: 0, pointerType: 'touch', spaceHeld: false })).toBe(
        'draw',
      )
    }
  })

  it('keeps unique shortcut keys across TOOLS and dispatches Shift+L vs L cleanly', () => {
    expect(new Set(TOOLS.map((t) => t.key)).size).toBe(TOOLS.length)
    expect(toolForKey('l')).toBe('line')
    expect(toolForKey('L')).toBe('line')
    expect(toolForKeyEvent('l', false)).toBe('line')
    expect(toolForKeyEvent('l', true)).toBe('arrow')
    expect(toolForKeyEvent('L', true)).toBe('arrow')
    expect(toolForKey('Shift+L')).toBe('arrow')
    expect(toolForKey('shift+l')).toBe('arrow')
    /* Non-tool Shift combos must return null so action registry shortcuts (e.g. Shift+R rulers) still work. */
    expect(toolForKeyEvent('r', true)).toBeNull()
    expect(toolForKeyEvent('h', true)).toBeNull()
    expect(toolForKey('g')).toBe('polygon')
    expect(toolForKey('s')).toBe('star')
    expect(toolForKey('Shift+')).toBeNull()
    /* Passing toolForKey directly to Array.map must never interpret the index as Shift. */
    expect(['f', 'R', 'o', 'L', 'g', 's'].map(toolForKey)).toEqual([
      'frame',
      'rectangle',
      'circle',
      'line',
      'polygon',
      'star',
    ])
  })
})

describe('line & arrow primitives', () => {
  it('snaps endpoints to 45° increments on Shift', () => {
    const start = { x: 100, y: 100 }
    /* Nearly horizontal -> 0° */
    const horiz = snapLineEnd(start, { x: 200, y: 105 })
    expect(horiz.y).toBeCloseTo(100, 6)
    expect(horiz.x).toBeGreaterThan(199)
    /* Nearly 45° -> exact 45° */
    const diag = snapLineEnd(start, { x: 170, y: 168 })
    expect(diag.x - start.x).toBeCloseTo(diag.y - start.y, 6)
    /* Nearly vertical -> 90° */
    const vert = snapLineEnd(start, { x: 103, y: 200 })
    expect(vert.x).toBeCloseTo(100, 6)
    expect(vert.y).toBeGreaterThan(199)
    /* Zero-length line stays at start */
    expect(snapLineEnd(start, start)).toEqual(start)
  })

  it('builds line SVG with angle snapping via drawingBounds and onPixelGrid', () => {
    const d = drawingBounds('line', { x: 10, y: 20 }, { x: 110, y: 24 }, true)
    expect(d.tool).toBe('line')
    expect(d.x1).toBe(10)
    expect(d.y1).toBe(20)
    expect(d.y2).toBeCloseTo(20, 6)
    expect(d.x2).toBeGreaterThan(109)

    const grid = onPixelGrid(d)
    const svg = parseHtml(drawingDocument(grid, DRAWING_INK_ON_DARK)).querySelector('svg')!
    expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg')
    expect(svg.getAttribute('data-doop-drawing')).toBe('line')
    expect(svg.getAttribute('preserveAspectRatio')).toBe('none')
    const line = svg.querySelector('line')!
    expect(line).not.toBeNull()
    expect(line.getAttribute('stroke')).toBe(DRAWING_INK_ON_DARK)
    expect(line.getAttribute('marker-end')).toBeNull()
    expect(svg.querySelector('defs')).toBeNull()
  })

  it('builds arrow SVG with <defs><marker> referenced by marker-end', () => {
    const arrow = lineDrawing('arrow', { x: 20, y: 30 }, { x: 140, y: 90 })
    const svg = parseHtml(drawingDocument(arrow)).querySelector('svg')!
    expect(svg.getAttribute('data-doop-drawing')).toBe('arrow')
    expect(svg.getAttribute('preserveAspectRatio')).toBe('none')
    const marker = svg.querySelector('defs marker')!
    expect(marker).not.toBeNull()
    expect(marker.getAttribute('markerUnits')).toBe('strokeWidth')
    expect(marker.getAttribute('viewBox')).toBe('0 0 12 12')
    expect(marker.getAttribute('markerWidth')).toBe('6')
    expect(marker.getAttribute('markerHeight')).toBe('6')
    expect(marker.getAttribute('refX')).toBe('10')
    expect(marker.getAttribute('refY')).toBe('6')
    const markerId = marker.getAttribute('id')
    expect(markerId).toBeTruthy()
    const line = svg.querySelector('line')!
    expect(line.getAttribute('marker-end')).toBe(`url(#${markerId})`)
    const head = marker.querySelector('path')!
    expect(head.getAttribute('d')).toBeTruthy()
    expect(head.getAttribute('fill')).toBe('none')
    expect(head.getAttribute('stroke')).toBe('context-stroke')
    expect(head.getAttribute('stroke-width')).toBe('2')
    /* Marker definitions stay excluded from paint targets. */
    expect(vectorShapes(svg)).toEqual([line])

    /* Default click placement creates a 120px horizontal arrow. */
    const clicked = defaultDrawing('arrow', { x: 50, y: 50 })
    expect(clicked.x1).toBe(50)
    expect(clicked.y1).toBe(50)
    expect(clicked.x2).toBe(170)
    expect(clicked.y2).toBe(50)
  })
})

describe('polygon & star primitives', () => {
  it('generates configurable N-sided polygons with default 5 sides', () => {
    expect(polygonPoints(100, 100)).toHaveLength(DEFAULT_POLYGON_SIDES)
    expect(polygonPoints(100, 100, 6)).toHaveLength(6)
    /* Clamps degenerate side counts below 3 up to a triangle. */
    expect(polygonPoints(100, 100, 1)).toHaveLength(3)
    /* Top vertex sits at center-top (50, 0). */
    const top = polygonPoints(100, 100, 4)[0]!
    expect(top).toEqual({ x: 50, y: 0 })

    const d = defaultDrawing('polygon', { x: 0, y: 0 })
    expect(d.sides).toBe(5)
    const svg = parseHtml(drawingDocument({ ...d, sides: 6 })).querySelector('svg')!
    expect(svg.getAttribute('data-doop-drawing')).toBe('polygon')
    const poly = svg.querySelector('polygon')!
    expect(poly.getAttribute('points')!.trim().split(/\s+/)).toHaveLength(6)
  })

  it('generates configurable N-point stars with default 5 points and innerRatio 0.45', () => {
    const def = starPoints(100, 100)
    expect(def).toHaveLength(DEFAULT_STAR_POINTS * 2)
    expect(DEFAULT_STAR_INNER_RATIO).toBe(0.45)

    /* Outer vertex at radius 50, inner vertex at radius 50 * innerRatio. */
    const custom = starPoints(100, 100, 4, 0.3)
    expect(custom).toHaveLength(8)
    const outerDist = Math.hypot(custom[0]!.x - 50, custom[0]!.y - 50)
    const innerDist = Math.hypot(custom[1]!.x - 50, custom[1]!.y - 50)
    expect(outerDist).toBeCloseTo(50, 1)
    expect(innerDist).toBeCloseTo(15, 1)

    const d = defaultDrawing('star', { x: 10, y: 10 })
    expect(d.starPoints).toBe(5)
    expect(d.innerRatio).toBe(0.45)
    const svg = parseHtml(drawingDocument({ ...d, starPoints: 8, innerRatio: 0.4 })).querySelector('svg')!
    expect(svg.getAttribute('data-doop-drawing')).toBe('star')
    const poly = svg.querySelector('polygon')!
    expect(poly.getAttribute('points')!.trim().split(/\s+/)).toHaveLength(16)
  })
})

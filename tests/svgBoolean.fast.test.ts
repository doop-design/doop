import { describe, expect, it } from 'vitest'
import { booleanOp, createClipMask, flattenShapes, type VectorPrimitiveInput } from '../src/lib/svgBoolean'
import { parsePathData } from '../src/lib/svgPath'

/** Compute total signed area of all closed straight-segment loops in an SVG path `d` string. */
function pathArea(d: string): number {
  const subpaths = parsePathData(d)
  if (!subpaths) return 0
  let total = 0
  for (const sp of subpaths) {
    if (!sp.closed || sp.points.length < 3) continue
    let area = 0
    for (let i = 0; i < sp.points.length; i++) {
      const a = sp.points[i]!
      const b = sp.points[(i + 1) % sp.points.length]!
      area += a.x * b.y - b.x * a.y
    }
    total += area / 2
  }
  return total
}

function subpathCount(d: string): number {
  if (!d.trim()) return 0
  return parsePathData(d)?.length ?? 0
}

const rectA: VectorPrimitiveInput = { type: 'rect', x: 0, y: 0, width: 100, height: 100 }
const rectB: VectorPrimitiveInput = { type: 'rect', x: 50, y: 0, width: 100, height: 100 }

describe('booleanOp on convex shapes', () => {
  it('computes union of overlapping rectangles', () => {
    const res = booleanOp('union', [rectA, rectB])
    expect(res.op).toBe('union')
    expect(res.fillRule).toBe('nonzero')
    expect(res.bounds).toEqual({ x: 0, y: 0, width: 150, height: 100 })
    expect(subpathCount(res.d)).toBe(1)
    expect(pathArea(res.d)).toBeCloseTo(15000, 1)
    const svg = res.toSvg({ fill: '#112233', padding: 4 })
    expect(svg).toContain('viewBox="-4 -4 158 108"')
    expect(svg).toContain('fill="#112233"')
    expect(svg).toContain('fill-rule="nonzero"')
  })

  it('computes subtract (A \\ B) of overlapping rectangles', () => {
    const res = booleanOp('subtract', [rectA, rectB])
    expect(res.bounds).toEqual({ x: 0, y: 0, width: 50, height: 100 })
    expect(subpathCount(res.d)).toBe(1)
    expect(pathArea(res.d)).toBeCloseTo(5000, 1)
  })

  it('computes intersect (A ∩ B) of overlapping rectangles', () => {
    const res = booleanOp('intersect', [rectA, rectB])
    expect(res.bounds).toEqual({ x: 50, y: 0, width: 50, height: 100 })
    expect(subpathCount(res.d)).toBe(1)
    expect(pathArea(res.d)).toBeCloseTo(5000, 1)
  })

  it('computes exclude (A ⊕ B) of overlapping rectangles', () => {
    const res = booleanOp('exclude', [rectA, rectB])
    expect(res.bounds).toEqual({ x: 0, y: 0, width: 150, height: 100 })
    expect(subpathCount(res.d)).toBe(2)
    expect(pathArea(res.d)).toBeCloseTo(10000, 1)
  })

  it('folds across more than two shapes', () => {
    const rectC: VectorPrimitiveInput = { type: 'rect', x: 100, y: 0, width: 100, height: 100 }
    expect(pathArea(booleanOp('union', [rectA, rectB, rectC]).d)).toBeCloseTo(20000, 1)
    expect(
      pathArea(
        booleanOp('subtract', [
          rectA,
          { type: 'rect', x: 0, y: 0, width: 20, height: 100 },
          { type: 'rect', x: 80, y: 0, width: 20, height: 100 },
        ]).d,
      ),
    ).toBeCloseTo(6000, 1)
    expect(
      pathArea(booleanOp('intersect', [rectA, rectB, { type: 'rect', x: 60, y: 20, width: 100, height: 40 }]).d),
    ).toBeCloseTo(1600, 1)
  })

  it('handles circles and ellipses via curve flattening', () => {
    const c1: VectorPrimitiveInput = { type: 'circle', cx: 50, cy: 50, r: 50 }
    const c2: VectorPrimitiveInput = { type: 'circle', cx: 50, cy: 50, r: 25 }
    const ring = booleanOp('subtract', [c1, c2])
    expect(subpathCount(ring.d)).toBe(2)
    const expected = Math.PI * (50 * 50 - 25 * 25)
    expect(Math.abs(pathArea(ring.d) - expected) / expected).toBeLessThan(0.02)
  })
})

describe('booleanOp edge cases', () => {
  const farRect: VectorPrimitiveInput = { type: 'rect', x: 200, y: 0, width: 50, height: 50 }
  const innerRect: VectorPrimitiveInput = { type: 'rect', x: 25, y: 25, width: 50, height: 50 }
  const touchingRect: VectorPrimitiveInput = { type: 'rect', x: 100, y: 0, width: 100, height: 100 }

  it('handles disjoint shapes', () => {
    const u = booleanOp('union', [rectA, farRect])
    expect(subpathCount(u.d)).toBe(2)
    expect(pathArea(u.d)).toBeCloseTo(12500, 1)

    const i = booleanOp('intersect', [rectA, farRect])
    expect(i.d).toBe('')
    expect(i.bounds).toEqual({ x: 0, y: 0, width: 0, height: 0 })
    expect(i.toSvg()).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0 0"></svg>')

    const s = booleanOp('subtract', [rectA, farRect])
    expect(subpathCount(s.d)).toBe(1)
    expect(pathArea(s.d)).toBeCloseTo(10000, 1)

    const x = booleanOp('exclude', [rectA, farRect])
    expect(subpathCount(x.d)).toBe(2)
    expect(pathArea(x.d)).toBeCloseTo(12500, 1)
  })

  it('handles identical shapes cleanly', () => {
    const u = booleanOp('union', [rectA, rectA])
    expect(subpathCount(u.d)).toBe(1)
    expect(pathArea(u.d)).toBeCloseTo(10000, 1)

    const i = booleanOp('intersect', [rectA, rectA])
    expect(subpathCount(i.d)).toBe(1)
    expect(pathArea(i.d)).toBeCloseTo(10000, 1)

    expect(booleanOp('subtract', [rectA, rectA]).d).toBe('')
    expect(booleanOp('exclude', [rectA, rectA]).d).toBe('')
  })

  it('handles nested/contained shapes creating holes on subtract and exclude', () => {
    const u = booleanOp('union', [rectA, innerRect])
    expect(subpathCount(u.d)).toBe(1)
    expect(pathArea(u.d)).toBeCloseTo(10000, 1)

    const i = booleanOp('intersect', [rectA, innerRect])
    expect(subpathCount(i.d)).toBe(1)
    expect(pathArea(i.d)).toBeCloseTo(2500, 1)
    expect(i.bounds).toEqual({ x: 25, y: 25, width: 50, height: 50 })

    const s = booleanOp('subtract', [rectA, innerRect])
    expect(subpathCount(s.d)).toBe(2)
    expect(pathArea(s.d)).toBeCloseTo(7500, 1)

    const x = booleanOp('exclude', [rectA, innerRect])
    expect(subpathCount(x.d)).toBe(2)
    expect(pathArea(x.d)).toBeCloseTo(7500, 1)
  })

  it('handles edge-touching shapes without leaving internal slits', () => {
    const u = booleanOp('union', [rectA, touchingRect])
    expect(subpathCount(u.d)).toBe(1)
    expect(pathArea(u.d)).toBeCloseTo(20000, 1)
    expect(u.bounds).toEqual({ x: 0, y: 0, width: 200, height: 100 })

    const i = booleanOp('intersect', [rectA, touchingRect])
    expect(i.d).toBe('')

    const s = booleanOp('subtract', [rectA, touchingRect])
    expect(subpathCount(s.d)).toBe(1)
    expect(pathArea(s.d)).toBeCloseTo(10000, 1)

    const x = booleanOp('exclude', [rectA, touchingRect])
    expect(subpathCount(x.d)).toBe(1)
    expect(pathArea(x.d)).toBeCloseTo(20000, 1)
  })

  it('handles corner-touching (pinch vertex) shapes as two separate loops', () => {
    const diag: VectorPrimitiveInput = { type: 'rect', x: 100, y: 100, width: 50, height: 50 }
    const u = booleanOp('union', [rectA, diag])
    expect(subpathCount(u.d)).toBe(2)
    expect(pathArea(u.d)).toBeCloseTo(12500, 1)
  })

  it('handles concave shapes (U-shape cut and L-shape intersection)', () => {
    const uShape: VectorPrimitiveInput = {
      type: 'polygon',
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 75, y: 100 },
        { x: 75, y: 30 },
        { x: 25, y: 30 },
        { x: 25, y: 100 },
        { x: 0, y: 100 },
      ],
    }
    const bar: VectorPrimitiveInput = { type: 'rect', x: 10, y: 50, width: 80, height: 20 }
    /* Bar overlaps left leg (15x20 = 300) and right leg (15x20 = 300). */
    const inter = booleanOp('intersect', [uShape, bar])
    expect(subpathCount(inter.d)).toBe(2)
    expect(pathArea(inter.d)).toBeCloseTo(600, 1)

    const sub = booleanOp('subtract', [uShape, bar])
    /* U-shape area = 10000 - 50*70 = 6500; minus 600 = 5900. */
    expect(pathArea(sub.d)).toBeCloseTo(5900, 1)
  })

  it('parses SVG markup strings, ignores defs, applies transforms, and skips open shapes', () => {
    const svgSnippet =
      '<svg><defs><rect x="0" y="0" width="999" height="999"/></defs><g transform="translate(50, 0)"><rect x="0" y="0" width="100" height="100"/></g></svg>'
    const line: VectorPrimitiveInput = { type: 'line', x1: 0, y1: 0, x2: 100, y2: 100 }
    const u = booleanOp('union', [rectA, svgSnippet, line])
    expect(u.bounds).toEqual({ x: 0, y: 0, width: 150, height: 100 })
    expect(pathArea(u.d)).toBeCloseTo(15000, 1)
  })

  it('handles raw path strings and empty inputs safely', () => {
    expect(booleanOp('union', []).d).toBe('')
    expect(booleanOp('intersect', [rectA, [] as unknown as string]).d).toBe('')
    const res = booleanOp('subtract', ['M 0 0 L 100 0 L 100 100 L 0 100 Z', 'M 50 0 H 150 V 100 H 50 Z'])
    expect(pathArea(res.d)).toBeCloseTo(5000, 1)
  })

  it('preserves self-crossing shapes whose signed area cancels to zero', () => {
    const bowtie = 'M0 0 L100 100 L0 100 L100 0 Z'
    for (const fillRule of ['nonzero', 'evenodd'] as const) {
      const res = booleanOp('union', [{ type: 'path', d: bowtie, fillRule }])
      expect(subpathCount(res.d)).toBe(2)
      expect(res.bounds).toEqual({ x: 0, y: 0, width: 100, height: 100 })
      expect(pathArea(res.d)).toBeCloseTo(5000, 1)
    }
    const topHalf = booleanOp('intersect', [bowtie, { type: 'rect', x: 0, y: 0, width: 100, height: 50 }])
    expect(subpathCount(topHalf.d)).toBe(1)
    expect(pathArea(topHalf.d)).toBeCloseTo(2500, 1)
    /* Zero-extent collinear rings remain dropped. */
    expect(booleanOp('union', ['M 0 0 L 100 0 L 50 0 Z']).d).toBe('')
  })

  it('inherits fill-rule across svg/g and prioritizes inline style over presentation attributes', () => {
    const concentric = 'M0 0 H100 V100 H0 Z M25 25 H75 V75 H25 Z'

    const fromGroup = booleanOp('union', [`<svg><g fill-rule="evenodd"><path d="${concentric}"/></g></svg>`])
    expect(subpathCount(fromGroup.d)).toBe(2)
    expect(pathArea(fromGroup.d)).toBeCloseTo(7500, 1)

    const fromSvgStyle = booleanOp('union', [`<svg style="fill-rule: evenodd"><g><path d="${concentric}"/></g></svg>`])
    expect(subpathCount(fromSvgStyle.d)).toBe(2)
    expect(pathArea(fromSvgStyle.d)).toBeCloseTo(7500, 1)

    const styleBeatsAttr = booleanOp('union', [
      `<svg><path fill-rule="nonzero" style="fill:#000; fill-rule: evenodd" d="${concentric}"/></svg>`,
    ])
    expect(subpathCount(styleBeatsAttr.d)).toBe(2)
    expect(pathArea(styleBeatsAttr.d)).toBeCloseTo(7500, 1)

    const attrOverridesParent = booleanOp('union', [
      `<svg fill-rule="evenodd"><path fill-rule="nonzero" d="${concentric}"/></svg>`,
    ])
    expect(subpathCount(attrOverridesParent.d)).toBe(1)
    expect(pathArea(attrOverridesParent.d)).toBeCloseTo(10000, 1)

    const styleOverridesAll = booleanOp('union', [
      `<svg fill-rule="evenodd"><path fill-rule="evenodd" style="fill-rule: nonzero" d="${concentric}"/></svg>`,
    ])
    expect(subpathCount(styleOverridesAll.d)).toBe(1)
    expect(pathArea(styleOverridesAll.d)).toBeCloseTo(10000, 1)

    /* Sibling outside <g fill-rule="evenodd"> reverts to nonzero. */
    const scoped = booleanOp('union', [
      `<svg><g fill-rule="evenodd"><path d="${concentric}"/></g><path d="M200 0 H300 V100 H200 Z M225 25 H275 V75 H225 Z"/></svg>`,
    ])
    expect(subpathCount(scoped.d)).toBe(3)
    expect(pathArea(scoped.d)).toBeCloseTo(17500, 1)
  })

  it('resolves percentage dimensions against viewBox, numeric width/height, or 100x100 default', () => {
    const fromViewBox = booleanOp('union', ['<svg viewBox="0 0 200 100"><rect width="50%" height="50%"/></svg>'])
    expect(fromViewBox.bounds).toEqual({ x: 0, y: 0, width: 100, height: 50 })
    expect(pathArea(fromViewBox.d)).toBeCloseTo(5000, 1)

    const fromSize = booleanOp('union', [
      '<svg width="240" height="120"><rect x="25%" y="25%" width="50%" height="50%"/></svg>',
    ])
    expect(fromSize.bounds).toEqual({ x: 60, y: 30, width: 120, height: 60 })
    expect(pathArea(fromSize.d)).toBeCloseTo(7200, 1)

    const fromDefault = booleanOp('union', ['<svg><rect width="50%" height="50%"/></svg>'])
    expect(fromDefault.bounds).toEqual({ x: 0, y: 0, width: 50, height: 50 })
    expect(pathArea(fromDefault.d)).toBeCloseTo(2500, 1)

    const circle = booleanOp('union', ['<svg viewBox="0 0 200 100"><circle cx="50%" cy="50%" r="25%"/></svg>'])
    const expectedRadius = (0.25 * Math.hypot(200, 100)) / Math.SQRT2
    expect(circle.bounds.x).toBeCloseTo(100 - expectedRadius, 1)
    expect(circle.bounds.y).toBeCloseTo(50 - expectedRadius, 1)
    expect(circle.bounds.width).toBeCloseTo(expectedRadius * 2, 1)
    expect(circle.bounds.height).toBeCloseTo(expectedRadius * 2, 1)
  })
})

describe('flattenShapes', () => {
  it('combines rects, circles, ellipses, polygons, polylines, lines, and paths into one compound d', () => {
    const d = flattenShapes([
      { type: 'rect', x: 0, y: 0, width: 20, height: 10 },
      { type: 'circle', cx: 50, cy: 50, r: 10 },
      { type: 'ellipse', cx: 80, cy: 50, rx: 12, ry: 6 },
      { type: 'polygon', points: '0,0 10,0 5,10' },
      { type: 'polyline', points: '0,20 10,30 20,20' },
      { type: 'line', x1: 0, y1: 40, x2: 30, y2: 40 },
      { type: 'path', d: 'M 100 0 L 120 0 L 110 20 Z' },
    ])
    const subpaths = parsePathData(d)
    expect(subpaths).toHaveLength(7)
    expect(subpaths?.filter((s) => s.closed)).toHaveLength(5)
    expect(subpaths?.filter((s) => !s.closed)).toHaveLength(2)
  })

  it('returns empty string for empty or invalid inputs', () => {
    expect(flattenShapes([])).toBe('')
    expect(flattenShapes([''])).toBe('')
  })
})

describe('createClipMask', () => {
  it('adds defs and wraps inner shapes when target svg has no defs', () => {
    const out = createClipMask(
      { type: 'circle', cx: 50, cy: 50, r: 40 },
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="red"/></svg>',
      'avatar',
    )
    expect(out).toContain('<defs><clipPath id="avatar"><circle cx="50" cy="50" r="40"/></clipPath></defs>')
    expect(out).toContain('<g clip-path="url(#avatar)"><rect width="100" height="100" fill="red"/></g>')
  })

  it('preserves existing defs and avoids ID collisions', () => {
    const target =
      '<svg viewBox="0 0 100 100"><defs><linearGradient id="clip"><stop offset="0%"/></linearGradient><clipPath id="clip-1"><rect width="10" height="10"/></clipPath></defs><rect width="100" height="100" fill="url(#clip)"/></svg>'
    const out = createClipMask('M 0 0 L 50 0 L 50 50 Z', target, 'clip')
    expect(out).toContain('<linearGradient id="clip"><stop offset="0%"/></linearGradient>')
    expect(out).toContain('<clipPath id="clip-1"><rect width="10" height="10"/></clipPath>')
    expect(out).toContain('<clipPath id="clip-2"><path d="M 0 0 L 50 0 L 50 50 Z"/></clipPath>')
    expect(out).toContain('<g clip-path="url(#clip-2)"><rect width="100" height="100" fill="url(#clip)"/></g>')
  })

  it('handles self-closing defs, self-closing svg root, svg mask strings, and bare fragments', () => {
    const selfDefs = createClipMask(
      { type: 'rect', x: 5, y: 5, width: 20, height: 20, rx: 4 },
      '<svg viewBox="0 0 100 100"><defs/><rect width="100" height="100"/></svg>',
      'm',
    )
    expect(selfDefs).toContain(
      '<defs><clipPath id="m"><rect x="5" y="5" width="20" height="20" rx="4"/></clipPath></defs>',
    )

    const selfRoot = createClipMask({ type: 'circle', cx: 10, cy: 10, r: 5 }, '<svg viewBox="0 0 20 20"/>', 'c')
    expect(selfRoot).toBe(
      '<svg viewBox="0 0 20 20"><defs><clipPath id="c"><circle cx="10" cy="10" r="5"/></clipPath></defs><g clip-path="url(#c)"></g></svg>',
    )

    const fragment = createClipMask(
      '<svg><rect width="10" height="10"/></svg>',
      '<circle cx="5" cy="5" r="5"/>',
      'frag',
    )
    expect(fragment).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg"><defs><clipPath id="frag"><rect width="10" height="10"/></clipPath></defs><g clip-path="url(#frag)"><circle cx="5" cy="5" r="5"/></g></svg>',
    )
  })

  it('returns target unchanged when mask is empty', () => {
    const target = '<svg><rect width="10" height="10"/></svg>'
    expect(createClipMask('   ', target, 'x')).toBe(target)
  })

  it('preserves wrapper transform and maps viewBox to width/height for svg mask strings', () => {
    const target = '<svg viewBox="0 0 200 100"><rect width="200" height="100"/></svg>'

    const translated = createClipMask(
      '<svg transform="translate(20,0)"><rect width="50" height="50"/></svg>',
      target,
      't',
    )
    expect(translated).toContain(
      '<clipPath id="t"><g transform="translate(20,0)"><rect width="50" height="50"/></g></clipPath>',
    )

    const scaled = createClipMask(
      '<svg viewBox="10 20 100 50" width="200" height="100"><rect x="10" y="20" width="100" height="50"/></svg>',
      target,
      's',
    )
    expect(scaled).toContain(
      '<clipPath id="s"><g transform="scale(2 2) translate(-10 -20)"><rect x="10" y="20" width="100" height="50"/></g></clipPath>',
    )

    const combined = createClipMask(
      '<svg transform="translate(20,0)" viewBox="10 0 50 50" width="100" height="100"><rect x="10" y="0" width="50" height="50"/></svg>',
      target,
      'c',
    )
    expect(combined).toContain(
      '<clipPath id="c"><g transform="translate(20,0) scale(2 2) translate(-10 0)"><rect x="10" y="0" width="50" height="50"/></g></clipPath>',
    )

    const shiftedOnly = createClipMask(
      '<svg viewBox="10 20 100 100"><rect x="10" y="20" width="50" height="50"/></svg>',
      target,
      'o',
    )
    expect(shiftedOnly).toContain(
      '<clipPath id="o"><g transform="translate(-10 -20)"><rect x="10" y="20" width="50" height="50"/></g></clipPath>',
    )
  })

  it('renames colliding mask IDs and rewrites only mask references while reserving all IDs', () => {
    const target =
      '<svg viewBox="0 0 100 100"><defs><path id="shape" d="M0 0 H10 V10 H0 Z"/></defs><use href="#shape" fill="url(#shape)"/></svg>'
    const mask =
      '<svg><!-- id="shape" --><style>.x{fill:url(#shape)}</style><path id="shape" data-id="shape" d="M0 0 H50 V50 H0 Z"/><use href="#shape"/><use xlink:href="#shape"/><rect id="mask-only" width="10" height="10" fill="url(#shape)"/></svg>'

    const out = createClipMask(mask, target, 'shape')
    /* Target markup and references stay unchanged. */
    expect(out).toContain('<path id="shape" d="M0 0 H10 V10 H0 Z"/>')
    expect(out).toContain('<g clip-path="url(#shape-2)"><use href="#shape" fill="url(#shape)"/></g>')
    /* Colliding mask ID and all its references inside the mask are renamed to shape-1. */
    expect(out).toContain('<clipPath id="shape-2">')
    expect(out).toContain('<!-- id="shape" -->')
    expect(out).toContain('<style>.x{fill:url(#shape-1)}</style>')
    expect(out).toContain('<path id="shape-1" data-id="shape" d="M0 0 H50 V50 H0 Z"/>')
    expect(out).toContain('<use href="#shape-1"/>')
    expect(out).toContain('<use xlink:href="#shape-1"/>')
    expect(out).toContain('<rect id="mask-only" width="10" height="10" fill="url(#shape-1)"/>')

    /* Requesting a non-colliding ID that already exists in the mask also avoids collision. */
    const out2 = createClipMask(mask, target, 'mask-only')
    expect(out2).toContain('<clipPath id="mask-only-1">')
    expect(out2).toContain('<g clip-path="url(#mask-only-1)">')
  })
})

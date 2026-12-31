import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SECTION_COLOR,
  DEFAULT_SECTION_PADDING,
  DEFAULT_SECTION_STATUS,
  DEFAULT_SECTION_TITLE,
  SECTION_ATTR,
  SECTION_COLOR_PRESETS,
  SECTION_STATUS_STYLES,
  createSectionHtml,
  expandDragSelectionWithSections,
  framesInsideSection,
  isSectionFrame,
  moveSectionDelta,
  parseSectionMeta,
  updateSectionMeta,
  wrapSelectionInSection,
  type SectionFrameLike,
} from '../src/lib/sections'

function makeFrame(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  extra: Partial<SectionFrameLike> = {},
): SectionFrameLike {
  return {
    id,
    x,
    y,
    width,
    height,
    html: '<!doctype html><html><head></head><body><p>Hello</p></body></html>',
    ...extra,
  }
}

function makeSection(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  meta: Parameters<typeof createSectionHtml>[0] = {},
  extra: Partial<SectionFrameLike> = {},
): SectionFrameLike {
  return makeFrame(id, x, y, width, height, {
    html: createSectionHtml(meta),
    name: meta.title ?? DEFAULT_SECTION_TITLE,
    ...extra,
  })
}

describe('isSectionFrame and parseSectionMeta', () => {
  it('recognizes generated section HTML and parses all metadata', () => {
    const html = createSectionHtml({ title: 'Checkout Flow', color: 'blue', status: 'review' })
    const frame = makeFrame('sec-1', 0, 0, 800, 600, { html, name: 'Fallback' })
    expect(isSectionFrame(frame)).toBe(true)
    expect(parseSectionMeta(frame)).toEqual({
      title: 'Checkout Flow',
      color: 'blue',
      status: 'review',
    })
  })

  it('supports body, section, and div hosts plus truthy marker variants', () => {
    expect(isSectionFrame({ html: `<body ${SECTION_ATTR.marker}="true"></body>` })).toBe(true)
    expect(isSectionFrame({ html: `<section ${SECTION_ATTR.marker}></section>` })).toBe(true)
    expect(isSectionFrame({ html: `<div ${SECTION_ATTR.marker}='1'></div>` })).toBe(true)
    expect(isSectionFrame({ html: `<html ${SECTION_ATTR.marker}="0"><body></body></html>` })).toBe(false)
    expect(isSectionFrame({ html: `<html ${SECTION_ATTR.marker}="false"><body></body></html>` })).toBe(false)
  })

  it('ignores marker text inside comments, scripts, styles, and body prose', () => {
    const html = [
      '<!doctype html><html><head>',
      `<!-- <html ${SECTION_ATTR.marker}="1"> -->`,
      `<style>/* ${SECTION_ATTR.marker}="1" */</style>`,
      `<script>const x = '<div ${SECTION_ATTR.marker}="1">'</script>`,
      `</head><body><p>Use ${SECTION_ATTR.marker}="1" on a root tag.</p></body></html>`,
    ].join('\n')
    expect(isSectionFrame({ html })).toBe(false)
    expect(parseSectionMeta({ html })).toBeNull()
  })

  it('escapes and unescapes entities and preserves Unicode titles', () => {
    const title = 'Онбординг & "Auth" <v2> \'Fluxo\' 分区'
    const html = createSectionHtml({ title, color: 'violet', status: 'ready' })
    expect(parseSectionMeta({ html })).toEqual({
      title,
      color: 'violet',
      status: 'ready',
    })
  })

  it('falls back to frame name and defaults when attributes are missing or invalid', () => {
    const html = `<html ${SECTION_ATTR.marker}="1" ${SECTION_ATTR.color}="neon" ${SECTION_ATTR.status}="unknown"><body></body></html>`
    expect(parseSectionMeta({ html, name: 'Mobile Flows' })).toEqual({
      title: 'Mobile Flows',
      color: DEFAULT_SECTION_COLOR,
      status: DEFAULT_SECTION_STATUS,
    })
    expect(parseSectionMeta({ html: `<html ${SECTION_ATTR.marker}="1"></html>` })).toEqual({
      title: DEFAULT_SECTION_TITLE,
      color: DEFAULT_SECTION_COLOR,
      status: DEFAULT_SECTION_STATUS,
    })
  })
})

describe('createSectionHtml and updateSectionMeta', () => {
  it('renders self-contained styling for the requested preset and status', () => {
    const html = createSectionHtml({ title: 'Billing', color: 'emerald', status: 'ready' })
    expect(html).toContain(SECTION_COLOR_PRESETS.emerald.bg)
    expect(html).toContain(SECTION_COLOR_PRESETS.emerald.border)
    expect(html).toContain(SECTION_STATUS_STYLES.ready.label)
    expect(html).toContain('data-status="ready"')
    expect(html).toContain('<main class="doop-section-body"></main>')
  })

  it('updates title, color, and status without clobbering user content or custom styles', () => {
    const base = createSectionHtml({ title: 'Initial', color: 'slate', status: 'draft' })
    const withUserContent = base
      .replace('</head>', () => '<style>.custom-note { color: crimson; }</style></head>')
      .replace(
        '<main class="doop-section-body"></main>',
        () => '<main class="doop-section-body"><p class="custom-note">Keep $1 and $& intact</p></main>',
      )

    const updated = updateSectionMeta(withUserContent, {
      title: 'Pricing $100 $& Review',
      color: 'amber',
      status: 'review',
    })

    expect(parseSectionMeta({ html: updated })).toEqual({
      title: 'Pricing $100 $& Review',
      color: 'amber',
      status: 'review',
    })
    expect(updated).toContain('.custom-note { color: crimson; }')
    expect(updated).toContain('<p class="custom-note">Keep $1 and $& intact</p>')
    expect(updated).toContain(SECTION_COLOR_PRESETS.amber.bg)
    expect(updated).toContain(`>${SECTION_STATUS_STYLES.review.label}</span>`)
    expect(updated).toContain('data-status="review"')
    expect(updated).toContain('Pricing $100 $&amp; Review')
  })

  it('returns the exact same string when nothing changes and ignores non-sections', () => {
    const section = createSectionHtml({ title: 'Alpha', color: 'blue', status: 'ready' })
    expect(updateSectionMeta(section, { title: 'Alpha', color: 'blue', status: 'ready' })).toBe(section)
    expect(updateSectionMeta(section, {})).toBe(section)

    const ordinary = '<!doctype html><html><body><p>Normal frame</p></body></html>'
    expect(updateSectionMeta(ordinary, { title: 'Oops', color: 'rose' })).toBe(ordinary)
  })

  it('updates minimal hand-crafted section HTML without a managed header', () => {
    const minimal = `<html ${SECTION_ATTR.marker}="1"><body><div>User markup</div></body></html>`
    const updated = updateSectionMeta(minimal, { title: 'Handcrafted', color: 'rose', status: 'archived' })
    expect(parseSectionMeta({ html: updated })).toEqual({
      title: 'Handcrafted',
      color: 'rose',
      status: 'archived',
    })
    expect(updated).toContain('<div>User markup</div>')
  })
})

describe('wrapSelectionInSection', () => {
  it('computes a padded bounding box and z-order strictly behind wrapped frames', () => {
    const frames = [
      makeFrame('a', 100, 200, 300, 400, { z: 10 }),
      makeFrame('b', 480, 150, 220, 500, { z: 5 }),
      makeFrame('outside', 1200, 100, 300, 300, { z: 1 }),
    ]

    const wrapped = wrapSelectionInSection(frames, ['a', 'b', 'a'], {
      title: 'Onboarding',
      color: 'blue',
      status: 'review',
    })

    expect(wrapped).not.toBeNull()
    expect(wrapped!.x).toBe(100 - DEFAULT_SECTION_PADDING.left)
    expect(wrapped!.y).toBe(150 - DEFAULT_SECTION_PADDING.top)
    expect(wrapped!.width).toBe(700 - 100 + DEFAULT_SECTION_PADDING.left + DEFAULT_SECTION_PADDING.right)
    expect(wrapped!.height).toBe(650 - 150 + DEFAULT_SECTION_PADDING.top + DEFAULT_SECTION_PADDING.bottom)
    expect(wrapped!.z).toBe(4)
    expect(wrapped!.frameIds).toEqual(['a', 'b'])
    expect(wrapped!.meta).toEqual({ title: 'Onboarding', color: 'blue', status: 'review' })
    expect(isSectionFrame({ html: wrapped!.html })).toBe(true)
  })

  it('supports custom numeric padding, negative coordinates, and createdAt fallback', () => {
    const frames = [makeFrame('f1', -100, -50, 200, 100, { createdAt: 20 })]
    const wrapped = wrapSelectionInSection(frames, ['f1'], { padding: 24 })
    expect(wrapped).toMatchObject({ x: -124, y: -74, width: 248, height: 148, z: 19 })
  })

  it('returns null when no selected IDs match', () => {
    const frames = [makeFrame('a', 0, 0, 100, 100)]
    expect(wrapSelectionInSection(frames, [])).toBeNull()
    expect(wrapSelectionInSection(frames, ['missing'])).toBeNull()
  })
})

describe('framesInsideSection', () => {
  it('checks center-point containment and excludes self and outside frames', () => {
    const section = makeSection('s', 0, 0, 500, 400)
    const inside = makeFrame('in', 50, 50, 100, 100)
    const overhanging = makeFrame('over', -20, 100, 120, 100) // center at (40, 150) -> inside
    const barelyOut = makeFrame('out', 460, 100, 120, 100) // center at (520, 150) -> outside
    const all = [section, inside, overhanging, barelyOut]

    expect(framesInsideSection(section, all).map((f) => f.id)).toEqual(['in', 'over'])
  })

  it('returns empty for degenerate section dimensions', () => {
    const flat = makeSection('flat', 0, 0, 0, 200)
    expect(framesInsideSection(flat, [flat, makeFrame('a', 0, 0, 10, 10)])).toEqual([])
  })

  it('handles nested sections without pulling enclosing sections along', () => {
    const outer = makeSection('outer', 0, 0, 1000, 800, { title: 'Outer' }, { z: 1 })
    const inner = makeSection('inner', 50, 80, 500, 500, { title: 'Inner' }, { z: 2 })
    const deepChild = makeFrame('deep', 100, 160, 150, 150, { z: 3 })
    const outerChild = makeFrame('outer-child', 700, 200, 200, 200, { z: 3 })
    const all = [outer, inner, deepChild, outerChild]

    expect(framesInsideSection(outer, all).map((f) => f.id)).toEqual(['inner', 'deep', 'outer-child'])
    expect(framesInsideSection(outer, all, { includeNested: false }).map((f) => f.id)).toEqual(['inner', 'outer-child'])
    expect(framesInsideSection(inner, all).map((f) => f.id)).toEqual(['deep'])
  })

  it('transitively includes frames inside an overhanging nested section', () => {
    const outer = makeSection('outer', 0, 0, 600, 600, {}, { z: 1 })
    const inner = makeSection('inner', 300, 50, 500, 400, {}, { z: 2 }) // center (550, 250) -> inside outer
    const overhangingChild = makeFrame('over-child', 650, 150, 120, 120, { z: 3 }) // center (710, 210) -> outside outer, inside inner
    const all = [outer, inner, overhangingChild]

    expect(framesInsideSection(outer, all).map((f) => f.id)).toEqual(['inner', 'over-child'])
    expect(framesInsideSection(outer, all, { includeNested: false }).map((f) => f.id)).toEqual(['inner'])
  })

  it('breaks equal-area section ties by stack order', () => {
    const lower = makeSection('lower', 0, 0, 400, 400, {}, { z: 1 })
    const upper = makeSection('upper', 0, 0, 400, 400, {}, { z: 2 })
    expect(framesInsideSection(lower, [lower, upper]).map((f) => f.id)).toEqual(['upper'])
    expect(framesInsideSection(upper, [lower, upper])).toEqual([])
  })
})

describe('moveSectionDelta', () => {
  it('moves the section and nested unlocked children synchronously without mutating inputs', () => {
    const outer = makeSection('outer', 0, 0, 1000, 800, {}, { z: 1 })
    const inner = makeSection('inner', 100, 100, 400, 400, {}, { z: 2 })
    const child = makeFrame('child', 150, 150, 100, 100, { z: 3 })
    const locked = makeFrame('locked', 600, 150, 100, 100, { z: 3, locked: true })
    const outside = makeFrame('outside', 1400, 100, 100, 100, { z: 3 })
    const all = [outer, inner, child, locked, outside]

    const moved = moveSectionDelta(outer, all, 50, -25.5)
    expect(moved).toEqual([
      { id: 'outer', x: 50, y: -25.5 },
      { id: 'inner', x: 150, y: 74.5 },
      { id: 'child', x: 200, y: 124.5 },
    ])
    expect(outer.x).toBe(0)
    expect(child.y).toBe(150)

    const withLocked = moveSectionDelta(outer, all, 10, 20, { skipLocked: false })
    expect(withLocked.map((p) => p.id)).toEqual(['outer', 'inner', 'child', 'locked'])
  })

  it('returns empty when delta is zero or the section itself is locked', () => {
    const section = makeSection('s', 0, 0, 500, 500)
    const child = makeFrame('c', 50, 50, 100, 100)
    expect(moveSectionDelta(section, [section, child], 0, 0)).toEqual([])
    expect(moveSectionDelta({ ...section, locked: true }, [section, child], 40, 40)).toEqual([])
  })
})

describe('expandDragSelectionWithSections', () => {
  it('includes unlocked children of an unlocked selected section while excluding locked children and outside frames', () => {
    const section = makeSection('sec', 0, 0, 600, 500, {}, { z: 1 })
    const childA = makeFrame('a', 50, 50, 120, 100, { z: 2 })
    const lockedChild = makeFrame('locked', 220, 50, 120, 100, { z: 2, locked: true })
    const childB = makeFrame('b', 50, 220, 120, 100, { z: 2 })
    const outside = makeFrame('outside', 900, 50, 120, 100, { z: 2 })
    const all = [section, childA, lockedChild, childB, outside]

    expect(expandDragSelectionWithSections(all, ['sec'])).toEqual(['sec', 'a', 'b'])
  })

  it('does not expand a locked selected section', () => {
    const lockedSection = makeSection('sec', 0, 0, 600, 500, {}, { z: 1, locked: true })
    const child = makeFrame('child', 50, 50, 120, 100, { z: 2 })
    expect(expandDragSelectionWithSections([lockedSection, child], ['sec'])).toEqual(['sec'])
  })

  it('expands nested sections transitively and skips locked nested children', () => {
    const outer = makeSection('outer', 0, 0, 1000, 800, {}, { z: 1 })
    const inner = makeSection('inner', 600, 100, 600, 400, {}, { z: 2 }) // center (900, 300) -> inside outer
    const deep = makeFrame('deep', 1050, 150, 120, 120, { z: 3 }) // center (1110, 210) -> outside outer, inside inner
    const deepLocked = makeFrame('deep-locked', 1050, 300, 120, 120, { z: 3, locked: true })
    const outerSibling = makeFrame('outer-child', 100, 150, 120, 120, { z: 2 })
    const outside = makeFrame('outside', 1400, 100, 100, 100, { z: 2 })
    const all = [outer, inner, deep, deepLocked, outerSibling, outside]

    expect(expandDragSelectionWithSections(all, ['outer'])).toEqual(['outer', 'inner', 'outer-child', 'deep'])
  })

  it('leaves non-section selections untouched and preserves unknown IDs', () => {
    const a = makeFrame('a', 0, 0, 200, 200, { z: 1 })
    const b = makeFrame('b', 40, 40, 80, 80, { z: 2 })
    expect(expandDragSelectionWithSections([a, b], ['a', 'missing'])).toEqual(['a', 'missing'])
    expect(expandDragSelectionWithSections([a, b], [])).toEqual([])
  })

  it('deduplicates selected IDs and already-selected children while preserving order', () => {
    const section = makeSection('sec', 0, 0, 600, 500, {}, { z: 1 })
    const childA = makeFrame('a', 50, 50, 120, 100, { z: 2 })
    const childB = makeFrame('b', 250, 50, 120, 100, { z: 2 })
    const solo = makeFrame('solo', 800, 50, 120, 100, { z: 2 })
    const all = [section, childA, childB, solo]

    expect(expandDragSelectionWithSections(all, ['child-missing', 'b', 'sec', 'b', 'sec', 'solo'])).toEqual([
      'child-missing',
      'b',
      'sec',
      'solo',
      'a',
    ])
  })
})

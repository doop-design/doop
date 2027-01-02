import { describe, expect, it } from 'vitest'
import { spacingPatch, spacingValue, type SpacingInfo } from '../src/lib/spacing'

const info = (over: Partial<SpacingInfo> = {}): SpacingInfo => ({
  inline: {},
  padding: [8, 8, 8, 8],
  rowGap: 8,
  columnGap: 8,
  spacingVars: {},
  ...over,
})
/* how the runtime reports a shorthand holding a var(): the sides are there, and empty */
const pendingPadding = { 'padding-top': '', 'padding-right': '', 'padding-bottom': '', 'padding-left': '' }

describe('spacingValue', () => {
  it('reads a side written on its own', () => {
    expect(spacingValue(info({ inline: { 'padding-top': 'var(--sm)' } }), 'padding-top')).toBe('var(--sm)')
  })

  it.each([
    ['var(--a)', ['var(--a)', 'var(--a)', 'var(--a)', 'var(--a)']],
    ['var(--a) var(--b)', ['var(--a)', 'var(--b)', 'var(--a)', 'var(--b)']],
    ['var(--a) 4px 10%', ['var(--a)', '4px', '10%', '4px']],
    ['var(--a) 1px calc(2px + 3px) var(--b, 4px)', ['var(--a)', '1px', 'calc(2px + 3px)', 'var(--b, 4px)']],
  ])('reads each side of padding: %s', (padding, sides) => {
    const el = info({ inline: { ...pendingPadding, padding } })
    expect(
      (['padding-top', 'padding-right', 'padding-bottom', 'padding-left'] as const).map((side) =>
        spacingValue(el, side),
      ),
    ).toEqual(sides)
  })

  it('reads rows and columns out of gap', () => {
    const el = info({ inline: { 'row-gap': '', 'column-gap': '', gap: 'var(--a) var(--b)' } })
    expect([spacingValue(el, 'row-gap'), spacingValue(el, 'column-gap')]).toEqual(['var(--a)', 'var(--b)'])
  })

  it.each([
    ['var(--box)', { '--box': '8px 12px' }, [8, 12, 8, 12], '12px'],
    /* the same on every side, so the layout does not tell */
    ['var(--box)', { '--box': '8px 8px' }, [8, 8, 8, 8], '8px'],
    ['var(--none, 8px 8px)', { '--none': '' }, [8, 8, 8, 8], '8px'],
    ['var(--none, var(--box))', { '--none': '', '--box': '8px 8px' }, [8, 8, 8, 8], '8px'],
    ['var(--box) var(--one)', { '--box': '8px 8px', '--one': '4px' }, [8, 8, 4, 8], '8px'],
  ] as const)('does not give a side a token that holds several lengths: %s', (padding, spacingVars, laidOut, right) => {
    const el = info({ inline: { ...pendingPadding, padding }, spacingVars, padding: [...laidOut] })
    expect(spacingValue(el, 'padding-right')).toBe(right)
  })

  it.each([
    ['var(--one)', { '--one': '8px' }],
    ['var(--sum)', { '--sum': 'calc(4px + 4px)' }],
    ['var(--one, 4px 4px)', { '--one': '8px' }],
  ])('gives a side a token that holds one length: %s', (padding, spacingVars) => {
    expect(spacingValue(info({ inline: { ...pendingPadding, padding }, spacingVars }), 'padding-right')).toBe(padding)
  })

  it('is undefined for spacing that is not written inline', () => {
    expect(spacingValue(info(), 'padding-top')).toBeUndefined()
  })
})

describe('spacingPatch', () => {
  it('writes only the edited side when the others stand on their own', () => {
    const el = info({ inline: { 'padding-top': '4px', 'padding-right': '4px', padding: '4px' } })
    expect(spacingPatch(el, ['padding-top'], '10px')).toEqual({ 'padding-top': '10px' })
  })

  it('keeps the other sides of a shorthand holding a token', () => {
    const el = info({ inline: { ...pendingPadding, padding: 'var(--a) var(--b)' } })
    expect(spacingPatch(el, ['padding-top'], '10px')).toEqual({
      'padding-top': '10px',
      'padding-right': 'var(--b)',
      'padding-bottom': 'var(--a)',
      'padding-left': 'var(--b)',
    })
  })

  it("sends only the edited side of a linked part, whose component's shorthand stays", () => {
    const el = info({ inline: { ...pendingPadding, padding: 'var(--a)' } })
    expect(spacingPatch(el, ['padding-top'], '10px', true)).toEqual({ 'padding-top': '10px' })
  })

  it('keeps the other axis of a gap holding a token', () => {
    const el = info({ inline: { 'row-gap': '', 'column-gap': '', gap: 'var(--a)' } })
    expect(spacingPatch(el, ['row-gap'], 'var(--b)')).toEqual({ 'row-gap': 'var(--b)', 'column-gap': 'var(--a)' })
  })
})

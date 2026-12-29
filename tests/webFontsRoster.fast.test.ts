import { describe, expect, it } from 'vitest'
import {
  WEB_FONTS,
  resolveWebFont,
  webFontByFamily,
  webFontStack,
  webFontsBrief,
  webFontsUrl,
  withWebFontLinks,
} from '../shared/webFonts.ts'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'

const EXPECTED_NEW_FONTS: readonly { family: string; category: 'sans' | 'serif' | 'mono'; axes: string }[] = [
  { family: 'Onest', category: 'sans', axes: 'wght@100..900' },
  { family: 'Geologica', category: 'sans', axes: 'wght@100..900' },
  { family: 'PT Sans', category: 'sans', axes: 'ital,wght@0,400;0,700;1,400;1,700' },
  { family: 'Golos Text', category: 'sans', axes: 'wght@400..900' },
  { family: 'Unbounded', category: 'sans', axes: 'wght@200..900' },
  { family: 'Montserrat', category: 'sans', axes: 'ital,wght@0,100..900;1,100..900' },
  { family: 'Raleway', category: 'sans', axes: 'ital,wght@0,100..900;1,100..900' },
  { family: 'Rubik', category: 'sans', axes: 'ital,wght@0,300..900;1,300..900' },
  { family: 'Source Sans 3', category: 'sans', axes: 'ital,wght@0,200..900;1,200..900' },
  { family: 'IBM Plex Sans', category: 'sans', axes: 'ital,wdth,wght@0,75..100,100..700;1,75..100,100..700' },
  { family: 'Bricolage Grotesque', category: 'sans', axes: 'opsz,wdth,wght@12..96,75..100,200..800' },
  { family: 'Syne', category: 'sans', axes: 'wght@400..800' },
  { family: 'Oswald', category: 'sans', axes: 'wght@200..700' },
  { family: 'Caveat', category: 'sans', axes: 'wght@400..700' },
  { family: 'PT Serif', category: 'serif', axes: 'ital,wght@0,400;0,700;1,400;1,700' },
  { family: 'Instrument Serif', category: 'serif', axes: 'ital@0;1' },
  { family: 'PT Mono', category: 'mono', axes: 'wght@400' },
]

describe('expanded web font roster', () => {
  it('contains all 17 added fonts without duplicates in sans, serif, mono order', () => {
    const names = WEB_FONTS.map((font) => font.family.toLowerCase())
    expect(new Set(names).size).toBe(names.length)

    const order = { sans: 0, serif: 1, mono: 2 } as const
    for (let i = 1; i < WEB_FONTS.length; i++) {
      expect(order[WEB_FONTS[i]!.category]).toBeGreaterThanOrEqual(order[WEB_FONTS[i - 1]!.category])
    }

    for (const expected of EXPECTED_NEW_FONTS) {
      expect(webFontByFamily(expected.family)).toEqual(expected)
      expect(webFontsBrief()).toContain(expected.family)
    }
  })

  it('uses valid ascending Google Fonts css2 axis syntax and omits ital on upright-only families', () => {
    const uprightOnly = [
      'Onest',
      'Geologica',
      'Golos Text',
      'Unbounded',
      'Bricolage Grotesque',
      'Syne',
      'Oswald',
      'Caveat',
      'PT Mono',
    ]
    for (const family of uprightOnly) {
      const font = webFontByFamily(family)!
      expect(font.axes).not.toContain('ital')
    }

    const url = webFontsUrl(EXPECTED_NEW_FONTS.map((entry) => webFontByFamily(entry.family)!))
    expect(url.startsWith('https://fonts.googleapis.com/css2?')).toBe(true)
    expect(url.endsWith('&display=swap')).toBe(true)
    expect(url).toContain('family=PT+Serif:ital,wght@0,400;0,700;1,400;1,700')
    expect(url).toContain('family=PT+Sans:ital,wght@0,400;0,700;1,400;1,700')
    expect(url).toContain('family=PT+Mono:wght@400')
    expect(url).toContain('family=Instrument+Serif:ital@0;1')
    expect(url).toContain('family=Bricolage+Grotesque:opsz,wdth,wght@12..96,75..100,200..800')
    expect(url).toContain('family=IBM+Plex+Sans:ital,wdth,wght@0,75..100,100..700;1,75..100,100..700')

    for (const font of WEB_FONTS) {
      const match = /^([A-Za-z,]+)@(.+)$/.exec(font.axes)
      expect(match).not.toBeNull()
      const axes = match![1]!.split(',')
      expect(axes).toEqual([...axes].sort((a, b) => a.localeCompare(b)))
    }
  })

  it('writes generic fallbacks matching each category', () => {
    expect(webFontStack(webFontByFamily('Geologica')!)).toBe('"Geologica", sans-serif')
    expect(webFontStack(webFontByFamily('Instrument Serif')!)).toBe('"Instrument Serif", serif')
    expect(webFontStack(webFontByFamily('PT Mono')!)).toBe('"PT Mono", monospace')
  })

  it('links newly added multi-word fonts via withWebFontLinks', () => {
    const html =
      '<!doctype html><html><head><title>x</title></head><body>' +
      '<h1 style="font-family: &quot;Instrument Serif&quot;, serif">Hi</h1>' +
      '<p style="font-family: \'IBM Plex Sans\', sans-serif">Body</p>' +
      '<code style="font-family: PT Mono, monospace">code</code>' +
      '</body></html>'
    const linked = withWebFontLinks(html)
    const link = new RegExp(`<link[^>]*${DOOP_ATTR.webfonts}[^>]*>`).exec(linked)?.[0] ?? ''
    expect(link).toContain('family=IBM+Plex+Sans:')
    expect(link).toContain('family=Instrument+Serif:ital@0;1')
    expect(link).toContain('family=PT+Mono:wght@400')
    expect(withWebFontLinks(linked)).toBe(linked)
  })
})

describe('resolveWebFont', () => {
  it('matches plain, trimmed, case-insensitive, quoted, and entity-encoded values', () => {
    expect(resolveWebFont('Geologica')?.family).toBe('Geologica')
    expect(resolveWebFont('  geologica  ')?.family).toBe('Geologica')
    expect(resolveWebFont('"Geologica"')?.family).toBe('Geologica')
    expect(resolveWebFont("'PT Serif'")?.family).toBe('PT Serif')
    expect(resolveWebFont('&quot;Caveat&quot;, cursive')?.family).toBe('Caveat')
    expect(resolveWebFont('&#39;Source   Sans  3&#39;, sans-serif')?.family).toBe('Source Sans 3')
  })

  it('returns the first matching roster entry in a CSS font-family stack', () => {
    expect(resolveWebFont('"Unknown Brand", "Geologica", "Inter", sans-serif')?.family).toBe('Geologica')
    expect(resolveWebFont('"Foo, Bar", "Onest", sans-serif')?.family).toBe('Onest')
    expect(resolveWebFont('"Foo\\"Bar", \'Unbounded\', sans-serif')?.family).toBe('Unbounded')
  })

  it('returns undefined when no roster entry matches', () => {
    expect(resolveWebFont('')).toBeUndefined()
    expect(resolveWebFont('   ,  , ')).toBeUndefined()
    expect(resolveWebFont('""')).toBeUndefined()
    expect(resolveWebFont('Arial, Helvetica, sans-serif')).toBeUndefined()
    expect(resolveWebFont('"Missing Font", system-ui')).toBeUndefined()
  })
})

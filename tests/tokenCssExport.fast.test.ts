import { describe, expect, it } from 'vitest'
import type { DesignToken } from '../shared/designTokens'
import { diffCssTokens, exportTokensAsLightDarkCss, parseCssTokens } from '../shared/tokenCssExport'

const sampleTokens: DesignToken[] = [
  {
    name: '--color-bg',
    type: 'color',
    value: '#ffffff',
    themes: { dark: '#111111' },
    order: 1,
    updatedAt: 1,
    updatedBy: 'u1',
  },
  {
    name: '--color-accent',
    type: 'color',
    value: '#0177d3',
    themes: { dark: '#3ea0ff' },
    order: 2,
    updatedAt: 1,
    updatedBy: 'u1',
  },
  {
    name: '--color-static',
    type: 'color',
    value: '#ff5500',
    order: 3,
    updatedAt: 1,
    updatedBy: 'u1',
  },
  {
    name: '--spacing-card',
    type: 'spacing',
    value: '16px',
    order: 4,
    updatedAt: 1,
    updatedBy: 'u1',
  },
]

describe('exportTokensAsLightDarkCss', () => {
  it('returns empty string for empty token list', () => {
    expect(exportTokensAsLightDarkCss([])).toBe('')
  })

  it('exports light-dark() for dark overrides, single value otherwise, and optional @theme inline', () => {
    const css = exportTokensAsLightDarkCss(sampleTokens, { includeThemeInline: true })

    expect(css).toContain('color-scheme: light dark;')
    expect(css).toContain('--color-bg: light-dark(#ffffff, #111111);')
    expect(css).toContain('--color-accent: light-dark(#0177d3, #3ea0ff);')
    expect(css).toContain('--color-static: #ff5500;')
    expect(css).toContain('--spacing-card: 16px;')
    expect(css).toContain('@theme inline {')
    expect(css).toContain('--color-bg: light-dark(#ffffff, #111111);')
    expect(css).toContain('--spacing-card: 16px;')
  })

  it('maps un-namespaced tokens to Tailwind v4 namespaces inside @theme inline', () => {
    const tokens: DesignToken[] = [
      {
        name: '--surface',
        type: 'color',
        value: '#fdfdfd',
        themes: { dark: '#1a1a1a' },
        order: 1,
        updatedAt: 1,
        updatedBy: 'u1',
      },
    ]
    const css = exportTokensAsLightDarkCss(tokens, { includeThemeInline: true })
    expect(css).toContain('--surface: light-dark(#fdfdfd, #1a1a1a);')
    expect(css).toContain('--color-surface: var(--surface);')
  })

  it('supports prefers-color-scheme media mode and data-theme mode', () => {
    const mediaCss = exportTokensAsLightDarkCss(sampleTokens, { mode: 'media' })
    expect(mediaCss).toContain('@media (prefers-color-scheme: dark) {')
    expect(mediaCss).toContain('--color-bg: #111111;')
    expect(mediaCss).not.toContain('light-dark(')

    const attrCss = exportTokensAsLightDarkCss(sampleTokens, {
      mode: 'data-theme',
      darkSelector: '[data-theme="dark"]',
    })
    expect(attrCss).toContain('[data-theme="dark"] {')
    expect(attrCss).toContain('--color-accent: #3ea0ff;')
    expect(attrCss).not.toContain('@media')
  })

  it('puts non-color dark overrides into the fallback selector in light-dark mode', () => {
    const tokens: DesignToken[] = [
      {
        name: '--radius-card',
        type: 'radius',
        value: '12px',
        themes: { dark: '8px' },
        order: 1,
        updatedAt: 1,
        updatedBy: 'u1',
      },
    ]
    const css = exportTokensAsLightDarkCss(tokens, { mode: 'light-dark' })
    expect(css).toContain('--radius-card: 12px;')
    expect(css).toContain('[data-theme="dark"] {\n  --radius-card: 8px;\n}')
    expect(css).not.toContain('light-dark(12px, 8px)')
  })

  it('never inlines themed or dark-overridden values in @theme inline across modes', () => {
    const tokens: DesignToken[] = [
      ...sampleTokens,
      {
        name: '--radius-card',
        type: 'radius',
        value: '12px',
        themes: { dark: '8px' },
        order: 5,
        updatedAt: 1,
        updatedBy: 'u1',
      },
      {
        name: '--surface',
        type: 'color',
        value: '#fdfdfd',
        themes: { dark: '#1a1a1a' },
        order: 6,
        updatedAt: 1,
        updatedBy: 'u1',
      },
    ]

    for (const mode of ['light-dark', 'media', 'data-theme'] as const) {
      const css = exportTokensAsLightDarkCss(tokens, { mode, includeThemeInline: true })
      const inlineMatch = /@theme inline \{([^}]*)\}/.exec(css)
      const inlineBlock = inlineMatch?.[1] ?? ''

      expect(inlineBlock).not.toContain('--radius-card:')
      expect(inlineBlock).not.toContain('--color-bg:')
      expect(inlineBlock).toContain('--color-surface: var(--surface);')
      expect(inlineBlock).toContain('--spacing-card: 16px;')
      expect(css).not.toMatch(/(--[a-zA-Z0-9_-]+):\s*var\(\1\)/)

      if (mode !== 'light-dark') {
        expect(inlineBlock).not.toContain('--color-static:')
        expect(css).toMatch(/@theme \{[^}]*--color-bg: #ffffff;/)
        expect(css).toMatch(/@theme \{[^}]*--radius-card: 12px;/)
        expect(css).toMatch(/@theme \{[^}]*--color-static: #ff5500;/)
        expect(css.indexOf('@theme {')).toBeLessThan(
          mode === 'media' ? css.indexOf('@media (prefers-color-scheme: dark)') : css.indexOf('[data-theme="dark"]'),
        )
      } else {
        expect(css).toMatch(/@theme \{[^}]*--color-bg: light-dark\(#ffffff, #111111\);/)
        expect(css).toMatch(/@theme \{[^}]*--radius-card: 12px;/)
      }
      expect(diffCssTokens(tokens, css)).toEqual({
        added: [{ name: '--color-surface', value: 'var(--surface)' }],
        removed: [],
        changed: [],
        unchanged: ['--color-bg', '--color-accent', '--color-static', '--spacing-card', '--radius-card', '--surface'],
      })
    }
  })
})

describe('parseCssTokens', () => {
  it('parses :root, [data-theme="dark"], @media prefers-color-scheme, and nested light-dark() ignoring comments', () => {
    const css = `
      /* --ignored-comment: #000000; */
      :root {
        /* inside rule */
        --bg: light-dark(rgb(255, 255, 255), rgba(17, 17, 17, 0.9));
        --fg: #111111;
        --gap: 12px; /* trailing comment */
      }
      [data-theme="dark"] {
        --fg: #eeeeee;
        --only-dark: #222222;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --gap: 16px;
        }
      }
    `
    const parsed = parseCssTokens(css)
    expect(parsed.light).toEqual({
      '--bg': 'rgb(255, 255, 255)',
      '--fg': '#111111',
      '--gap': '12px',
    })
    expect(parsed.dark).toEqual({
      '--bg': 'rgba(17, 17, 17, 0.9)',
      '--fg': '#eeeeee',
      '--only-dark': '#222222',
      '--gap': '16px',
    })
    expect(parsed.tokens.find((t) => t.name === '--ignored-comment')).toBeUndefined()
    expect(parsed.tokens.find((t) => t.name === '--bg')).toEqual({
      name: '--bg',
      value: 'rgb(255, 255, 255)',
      themes: { dark: 'rgba(17, 17, 17, 0.9)' },
    })
  })

  it('ignores dangerous prototype-pollution theme keys and uses null-prototype buckets', () => {
    const css = `
      [data-theme="__proto__"] { --injected: red; }
      [data-theme="constructor"] { --ctor: blue; }
      [data-theme="prototype"] { --proto: green; }
      [data-theme="brand"] { --brand: #0177d3; }
    `
    const parsed = parseCssTokens(css)
    expect(({} as Record<string, unknown>).injected).toBeUndefined()
    expect(({} as Record<string, unknown>)['--injected']).toBeUndefined()
    expect(Object.keys(parsed.themes)).toEqual(['brand'])
    expect(Object.getPrototypeOf(parsed.themes)).toBeNull()
    expect(Object.getPrototypeOf(parsed.light)).toBeNull()
    expect(Object.getPrototypeOf(parsed.dark)).toBeNull()
    expect(parsed.themes.brand?.['--brand']).toBe('#0177d3')
  })

  it('descends into @layer blocks while preserving the active theme scope', () => {
    const css = `
      @layer base {
        :root {
          --color-bg: white;
        }
        [data-theme="dark"] {
          --color-bg: black;
        }
      }
      @media (prefers-color-scheme: dark) {
        @layer theme {
          :root {
            --color-fg: #f8f8f8;
          }
        }
      }
    `
    const parsed = parseCssTokens(css)
    expect(parsed.light).toEqual({ '--color-bg': 'white' })
    expect(parsed.dark).toEqual({ '--color-bg': 'black', '--color-fg': '#f8f8f8' })
  })

  it('clears light-dark() dark overrides when overwritten by a plain :root declaration while keeping explicit dark rules', () => {
    const css = `
      :root {
        --cleared: light-dark(white, black);
        --cleared: red;
        --kept-attr: light-dark(white, black);
        --kept-media: light-dark(white, black);
      }
      [data-theme="dark"] {
        --kept-attr: navy;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --kept-media: #101010;
        }
      }
      :root {
        --kept-attr: #eeeeee;
        --kept-media: #dddddd;
      }
    `
    const parsed = parseCssTokens(css)
    expect(parsed.light).toEqual({
      '--cleared': 'red',
      '--kept-attr': '#eeeeee',
      '--kept-media': '#dddddd',
    })
    expect(parsed.dark).toEqual({
      '--kept-attr': 'navy',
      '--kept-media': '#101010',
    })
    expect(parsed.tokens.find((t) => t.name === '--cleared')).toEqual({ name: '--cleared', value: 'red' })
  })
})

describe('diffCssTokens', () => {
  it('round-trips exported light-dark CSS with zero diffs', () => {
    const css = exportTokensAsLightDarkCss(sampleTokens)
    const diff = diffCssTokens(sampleTokens, css)
    expect(diff.added).toEqual([])
    expect(diff.removed).toEqual([])
    expect(diff.changed).toEqual([])
    expect(diff.unchanged).toEqual(['--color-bg', '--color-accent', '--color-static', '--spacing-card'])
  })

  it('reports added, removed, changed (value & theme), and unchanged tokens', () => {
    const targetCss = `
      :root {
        --color-bg: light-dark(#fefefe, #111111);
        --color-accent: light-dark(#0177d3, #55b0ff);
        --spacing-card: 16px;
        --color-new: light-dark(#00aa88, #00ddaa);
      }
    `
    const diff = diffCssTokens(sampleTokens, targetCss)
    expect(diff.added).toEqual([{ name: '--color-new', value: '#00aa88', themes: { dark: '#00ddaa' } }])
    expect(diff.removed.map((t) => t.name)).toEqual(['--color-static'])
    expect(diff.unchanged).toEqual(['--spacing-card'])
    expect(diff.changed).toHaveLength(2)
    expect(diff.changed[0]).toMatchObject({
      name: '--color-bg',
      fields: ['value'],
      from: { value: '#ffffff', themes: { dark: '#111111' } },
      to: { value: '#fefefe', themes: { dark: '#111111' } },
    })
    expect(diff.changed[1]).toMatchObject({
      name: '--color-accent',
      fields: ['theme:dark'],
      from: { value: '#0177d3', themes: { dark: '#3ea0ff' } },
      to: { value: '#0177d3', themes: { dark: '#55b0ff' } },
    })
  })
})

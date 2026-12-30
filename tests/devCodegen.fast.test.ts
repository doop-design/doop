import { describe, expect, it } from 'vitest'
import type { DevComponentRef } from '../src/lib/devCodegen'
import {
  auditTokenUsage,
  extractElementStyles,
  extractRootStyles,
  generateDevCode,
  inspectBoxModel,
  stylesToTailwind,
} from '../src/lib/devCodegen'

const sampleComponents: readonly DevComponentRef[] = [
  {
    id: 'comp-btn',
    name: 'Button',
    code: { path: '@/components/ui/button', name: 'Button' },
    props: [
      { name: 'label', type: 'text' },
      { name: 'disabled', type: 'boolean', default: 'false' },
    ],
  },
  {
    id: 'comp-card',
    name: 'Pricing Card',
  },
  {
    id: 'comp-icon-btn',
    name: 'IconButton',
    code: { path: '@/components/ui/button', name: 'IconButton' },
    props: [
      { name: 'icon-name', type: 'text' },
      { name: 'active', type: 'boolean' },
    ],
  },
]

describe('generateDevCode', () => {
  it('formats CSS rules with custom properties and generates camelCase CSS Modules', () => {
    const out = generateDevCode({
      html: '<div class="hero-card is-active"><h1>Title</h1></div>',
      css: '.hero-card.is-active { --card-bg: #ffffff; display: flex; padding: 16px; } .hero-card:hover { opacity: 0.9; }',
    })

    expect(out.css).toContain('.hero-card.is-active {')
    expect(out.css).toContain('  --card-bg: #ffffff;')
    expect(out.css).toContain('  display: flex;')
    expect(out.cssModules.css).toContain('.heroCard.isActive')
    expect(out.cssModules.css).toContain('.heroCard:hover')
    expect(out.cssModules.classNames).toEqual({
      'hero-card': 'heroCard',
      'is-active': 'isActive',
    })
  })

  it('synthesizes CSS rules from provided styles or root inline style when no stylesheet exists', () => {
    const fromStyles = generateDevCode({
      html: '<div>Hello</div>',
      styles: { display: 'flex', backgroundColor: '#111111', '--accent-color': '#0177d3' },
      className: 'panel-box',
    })
    expect(fromStyles.css).toContain('.panel-box {')
    expect(fromStyles.css).toContain('  background-color: #111111;')
    expect(fromStyles.css).toContain('  --accent-color: #0177d3;')
    expect(fromStyles.cssModules.css).toContain('.panelBox')

    const fromInline = generateDevCode({
      html: '<section style="padding: 12px 16px; color: var(--color-ink);">Body</section>',
    })
    expect(fromInline.css).toContain('.root {')
    expect(fromInline.css).toContain('  padding: 12px 16px;')
    expect(fromInline.css).toContain('  color: var(--color-ink);')
  })

  it('maps canonical properties to Tailwind v4 classes and uses arbitrary values only when needed', () => {
    const classes = stylesToTailwind(
      {
        display: 'flex',
        'flex-direction': 'column',
        'justify-content': 'space-between',
        'align-items': 'center',
        gap: '16px',
        padding: '8px 16px',
        'background-color': 'var(--color-primary)',
        color: '#ffffff',
        'border-radius': '12px',
        border: '1px solid var(--color-line)',
        'font-size': '14px',
        'font-weight': '600',
        'line-height': '1.5',
        'text-align': 'center',
        opacity: '0.8',
        width: '100%',
        'margin-left': '13px',
        'box-shadow': '0 4px 12px rgba(0, 0, 0, 0.1)',
      },
      ['--color-primary', '--color-line'],
    )

    expect(classes.split(' ')).toEqual([
      'flex',
      'flex-col',
      'justify-between',
      'items-center',
      'gap-4',
      'py-2',
      'px-4',
      'bg-primary',
      'text-white',
      'rounded-xl',
      'border',
      'border-solid',
      'border-line',
      'text-sm',
      'font-semibold',
      'leading-normal',
      'text-center',
      'opacity-80',
      'w-full',
      'ml-[13px]',
      'shadow-[0_4px_12px_rgba(0,_0,_0,_0.1)]',
    ])
  })

  it('handles CSS grid repeat and unknown CSS tokens cleanly in Tailwind v4 output', () => {
    const classes = stylesToTailwind(
      {
        display: 'grid',
        'grid-template-columns': 'repeat(3, minmax(0, 1fr))',
        'background-color': 'var(--brand-surface)',
      },
      ['--color-primary'],
    )
    expect(classes).toBe('grid grid-cols-3 bg-[var(--brand-surface)]')
  })

  it('converts <doop-use> tags into grouped JSX imports using code.path or fallback path', () => {
    const html = `
      <div class="actions" style="display: flex; gap: 8px; --local: 4px" data-doop-id="abc123">
        <doop-use component="Button" label="Buy" disabled="true" aria-label="Buy now"></doop-use>
        <doop-use component="IconButton" icon-name="plus" active="false"></doop-use>
        <doop-use component="Pricing Card" plan="pro">
          <span class="badge">Best</span>
        </doop-use>
        <img src="/hero.png" alt="Hero" />
      </div>
    `
    const out = generateDevCode({
      html,
      components: sampleComponents,
      componentName: 'HeroSection',
    })

    expect(out.reactTsx).toContain("import { Button, IconButton } from '@/components/ui/button'")
    expect(out.reactTsx).toContain("import { PricingCard } from './components/PricingCard'")
    expect(out.reactTsx).toContain('export function HeroSection() {')
    expect(out.reactTsx).toContain('className="actions"')
    expect(out.reactTsx).toContain("style={{ display: 'flex', gap: '8px', '--local': '4px' } as React.CSSProperties}")
    expect(out.reactTsx).not.toContain('data-doop-id')
    expect(out.reactTsx).toContain('<Button label="Buy" disabled aria-label="Buy now" />')
    expect(out.reactTsx).toContain('<IconButton iconName="plus" active={false} />')
    expect(out.reactTsx).toContain('<PricingCard plan="pro">')
    expect(out.reactTsx).toContain('<span className="badge">Best</span>')
    expect(out.reactTsx).toContain('<img src="/hero.png" alt="Hero" />')
  })

  it('escapes JSX text braces and angle brackets and wraps multiple roots in a fragment', () => {
    const out = generateDevCode({
      html: '<p>Price {USD} > 0</p><hr />',
      componentName: 'my-widget',
    })
    expect(out.reactTsx).toContain('export function MyWidget() {')
    expect(out.reactTsx).toContain('<>')
    expect(out.reactTsx).toContain("Price {'{'}USD{'}'} {'>'} 0")
    expect(out.reactTsx).toContain('<hr />')
  })

  it('returns null JSX body when HTML has no visible elements', () => {
    const out = generateDevCode({ html: '<style>.a { color: red; }</style>' })
    expect(out.reactTsx).toContain('return (\n    null\n  )')
  })

  it('extracts root inline styles with fallback frame dimensions', () => {
    const styles = extractRootStyles(
      '<!doctype html><html><body><div style="padding: 20px; width: 320px;"></div></body></html>',
      {
        width: 640,
        height: 480,
      },
    )
    expect(styles).toEqual({
      padding: '20px',
      width: '320px',
      height: '480px',
    })
  })

  it('extractElementStyles cascades stylesheet rules with specificity, layers, and inline precedence', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <style>
            @layer base {
              .card { padding: 32px; color: #333333; background-color: #fafafa; }
            }
            .card { padding: 24px; border: 1px solid #dddddd; }
            .card:hover { color: red; }
            .card::before { content: ''; width: 4px; }
            div { padding: 8px; }
            #cta { background-color: #0177d3; color: #ffffff; }
            .btn { background-color: #999999; padding: 10px 16px; }
            @media (prefers-color-scheme: dark) {
              .card { background-color: #111111; }
            }
          </style>
        </head>
        <body>
          <div class="card" style="padding: 12px; color: #111111 !important;">
            <button id="cta" class="btn" style="padding: 6px 12px;">Go</button>
          </div>
        </body>
      </html>
    `
    const rootResolved = extractElementStyles(html, undefined, { width: 800, height: 600 })
    expect(rootResolved).toEqual({
      padding: '12px',
      color: '#111111',
      'background-color': '#fafafa',
      border: '1px solid #dddddd',
      width: '800px',
      height: '600px',
    })

    const btnResolved = extractElementStyles(html, '#cta', { width: 800, height: 600 })
    expect(btnResolved).toEqual({
      'background-color': '#0177d3',
      color: '#ffffff',
      padding: '6px 12px',
    })

    const fallbackResolved = extractElementStyles(html, '.missing-selector', { width: 400, height: 300 })
    expect(fallbackResolved.padding).toBe('12px')
    expect(fallbackResolved.width).toBe('400px')
  })

  it('preserves !important, nested rules, and at-rules in CSS and CSS Modules output', () => {
    const css = `
      @layer components {
        .card {
          color: #111111 !important;
          &:hover {
            color: #0177d3;
          }
          @media (min-width: 768px) {
            padding: 24px;
          }
        }
      }
      @supports (display: grid) {
        .grid-wrap {
          display: grid;
        }
      }
      @keyframes pulse {
        from { opacity: 0.5; }
        to { opacity: 1; }
      }
    `
    const out = generateDevCode({ html: '<div class="card"></div>', css })
    expect(out.css).toContain('@layer components {')
    expect(out.css).toContain('color: #111111 !important;')
    expect(out.css).toContain('&:hover {')
    expect(out.css).toContain('@media (min-width: 768px) {')
    expect(out.css).toContain('@supports (display: grid) {')
    expect(out.css).toContain('@keyframes pulse {')

    expect(out.cssModules.css).toContain('color: #111111 !important;')
    expect(out.cssModules.css).toContain('&:hover {')
    expect(out.cssModules.css).toContain('.gridWrap {')
    expect(out.cssModules.css).toContain('@keyframes pulse {')
  })

  it('disambiguates colliding camelCase class names in CSS Modules', () => {
    const css = `
      .hero-card { color: red; }
      .heroCard { color: blue; }
      .heroCard2 { color: green; }
    `
    const out = generateDevCode({ html: '<div class="hero-card heroCard heroCard2"></div>', css })
    expect(out.cssModules.classNames).toEqual({
      'hero-card': 'heroCard',
      heroCard: 'heroCard2',
      heroCard2: 'heroCard22',
    })
    expect(out.cssModules.css).toContain('.heroCard {')
    expect(out.cssModules.css).toContain('.heroCard2 {')
    expect(out.cssModules.css).toContain('.heroCard22 {')
  })

  it('aliases imported components when their name collides with the generated function name', () => {
    const out = generateDevCode({
      html: '<doop-use component="Button" label="Save"></doop-use>',
      components: sampleComponents,
      componentName: 'Button',
    })
    expect(out.reactTsx).toContain("import { Button as ButtonComponent } from '@/components/ui/button'")
    expect(out.reactTsx).toContain('export function Button() {')
    expect(out.reactTsx).toContain('<ButtonComponent label="Save" />')
  })

  it('converts reserved frame names into safe PascalCase identifiers with Frame suffix', () => {
    expect(generateDevCode({ html: '<div />', componentName: 'default' }).reactTsx).toContain(
      'export function DefaultFrame() {',
    )
    expect(generateDevCode({ html: '<div />', componentName: 'class' }).reactTsx).toContain(
      'export function ClassFrame() {',
    )
    expect(generateDevCode({ html: '<div />', componentName: 'return' }).reactTsx).toContain(
      'export function ReturnFrame() {',
    )
    expect(generateDevCode({ html: '<div />', componentName: 'await' }).reactTsx).toContain(
      'export function AwaitFrame() {',
    )
  })

  it('emits boolean JSX props only for known HTML boolean attributes and declared boolean component props', () => {
    const html = `
      <div>
        <input disabled readonly="" title="true" aria-hidden="false" value="" />
        <img src="/a.png" alt="" />
        <doop-use component="Button" label="false" disabled="true" undeclared="true"></doop-use>
        <doop-use component="Pricing Card" active="false"></doop-use>
      </div>
    `
    const out = generateDevCode({ html, components: sampleComponents, componentName: 'FormCard' })
    expect(out.reactTsx).toContain('<input disabled readOnly title="true" aria-hidden="false" value="" />')
    expect(out.reactTsx).toContain('<img src="/a.png" alt="" />')
    expect(out.reactTsx).toContain('<Button label="false" disabled undeclared="true" />')
    expect(out.reactTsx).toContain('<PricingCard active="false" />')
  })

  it('omits React.CSSProperties cast when inline style has no CSS custom properties', () => {
    const out = generateDevCode({ html: '<div style="display: flex; color: red;">Hi</div>' })
    expect(out.reactTsx).toContain("style={{ display: 'flex', color: 'red' }}")
    expect(out.reactTsx).not.toContain('as React.CSSProperties')
  })

  it('preserves meaningful spaces next to inline siblings, NBSP, and raw pre/code/textarea whitespace', () => {
    const html = `
      <div>
        <p>Hello <strong>world</strong>!</p>
        <p><span>One</span> <span>Two</span></p>
        <p>10\u00a0kg</p>
        <pre>line 1\n  line 2\tindented</pre>
        <code>a  b</code>
        <textarea>first\nsecond</textarea>
      </div>
    `
    const out = generateDevCode({ html, componentName: 'TextCard' })
    expect(out.reactTsx).toContain("Hello{' '}")
    expect(out.reactTsx).toContain("<span>One</span>\n        {' '}\n        <span>Two</span>")
    expect(out.reactTsx).toContain("10{'\\u00a0'}kg")
    expect(out.reactTsx).toContain('<pre>{"line 1\\n  line 2\\tindented"}</pre>')
    expect(out.reactTsx).toContain('<code>{"a  b"}</code>')
    expect(out.reactTsx).toContain('<textarea>{"first\\nsecond"}</textarea>')
  })

  it('splits padding and margin shorthands without breaking calc() expressions', () => {
    const classes = stylesToTailwind({
      padding: 'calc(100% - 24px) 16px',
      margin: '0 calc(50% - 10px) 8px',
    })
    expect(classes.split(' ')).toEqual(['py-[calc(100%_-_24px)]', 'px-4', 'mt-0', 'mx-[calc(50%_-_10px)]', 'mb-2'])
  })
})

describe('inspectBoxModel', () => {
  it('expands shorthands and applies longhand overrides accurately', () => {
    const box = inspectBoxModel({
      margin: '8px 16px',
      marginTop: '24px',
      border: '2px solid #000',
      borderLeftWidth: '4px',
      padding: '12px 10px 6px',
      width: '320px',
      height: '2rem',
    })

    expect(box.margin).toMatchObject({ top: 24, right: 16, bottom: 8, left: 16, topLabel: '24px', leftLabel: '16px' })
    expect(box.border).toMatchObject({ top: 2, right: 2, bottom: 2, left: 4, topLabel: '2px', leftLabel: '4px' })
    expect(box.padding).toMatchObject({ top: 12, right: 10, bottom: 6, left: 10 })
    expect(box.content).toEqual({ width: 320, height: 32, widthLabel: '320px', heightLabel: '2rem' })
  })

  it('defaults missing sides to zero and keeps auto labels', () => {
    const box = inspectBoxModel({ margin: '0 auto' })
    expect(box.margin).toMatchObject({ top: 0, right: 0, bottom: 0, left: 0, rightLabel: 'auto', leftLabel: 'auto' })
    expect(box.padding).toMatchObject({ top: 0, right: 0, bottom: 0, left: 0 })
    expect(box.border).toMatchObject({ top: 0, right: 0, bottom: 0, left: 0 })
  })

  it('subtracts padding and border from numeric content size when box-sizing is border-box and clamps to 0', () => {
    const box = inspectBoxModel({
      'box-sizing': 'border-box',
      width: '200px',
      height: '100px',
      padding: '10px 20px',
      border: '2px solid #000',
    })
    expect(box.content).toEqual({ width: 156, height: 76, widthLabel: '156px', heightLabel: '76px' })

    const clamped = inspectBoxModel({
      boxSizing: 'border-box',
      width: '20px',
      height: '10px',
      padding: '16px',
      borderWidth: '4px',
    })
    expect(clamped.content).toEqual({ width: 0, height: 0, widthLabel: '0px', heightLabel: '0px' })

    const autoWidth = inspectBoxModel({
      boxSizing: 'border-box',
      width: 'auto',
      padding: '16px',
    })
    expect(autoWidth.content).toEqual({ width: 0, height: 0, widthLabel: 'auto', heightLabel: '0' })
  })
})

describe('auditTokenUsage', () => {
  it('counts bound var() references versus hardcoded colors while ignoring comments and token defs', () => {
    const input = `
      /* color: #123456; var(--ignored) */
      :root {
        --color-primary: #0177d3;
      }
      .card {
        color: var(--color-primary);
        background: var(--color-surface, #ffffff);
        border-color: #e5e7eb;
        box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
        outline-color: hsl(200, 50%, 50%);
      }
    `
    const audit = auditTokenUsage(input, ['--color-primary', '--color-surface'])
    expect(audit.boundCount).toBe(2)
    expect(audit.boundTokens).toEqual(['--color-primary', '--color-surface'])
    expect(audit.unknownTokens).toEqual([])
    expect(audit.hardcodedCount).toBe(3)
    expect(audit.hardcodedColors).toEqual(['#e5e7eb', 'rgba(0, 0, 0, 0.2)', 'hsl(200, 50%, 50%)'])
    expect(audit.coverageRatio).toBeCloseTo(2 / 5)
  })

  it('reports unknown tokens when tokenNames whitelist excludes them and ignores href hashes in HTML', () => {
    const html = `
      <!-- background: #999999 -->
      <a href="#abcdef" style="color: var(--color-known); background: var(--color-missing); border-color: #ff00aa;">Go</a>
    `
    const audit = auditTokenUsage(html, ['--color-known'])
    expect(audit.boundCount).toBe(1)
    expect(audit.boundTokens).toEqual(['--color-known'])
    expect(audit.unknownTokens).toEqual(['--color-missing'])
    expect(audit.hardcodedColors).toEqual(['#ff00aa'])
    expect(audit.coverageRatio).toBeCloseTo(0.5)
  })

  it('returns coverageRatio 1 when no color or token references exist', () => {
    const audit = auditTokenUsage('<div style="display: flex; padding: 8px;">Plain</div>')
    expect(audit.boundCount).toBe(0)
    expect(audit.hardcodedCount).toBe(0)
    expect(audit.coverageRatio).toBe(1)
  })
})

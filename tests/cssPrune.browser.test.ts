import { afterAll, assert, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { PRUNE_DEADLINE_MS, pruneCssInDocument, pruneUnusedCss } from '../server/cssPrune.ts'
import { MAX_IMPORT_CSS_BYTES } from '../server/limits.ts'
import { findBrowserPath } from '../server/screenshot.ts'
import { openBrowser, type TestBrowser } from './browser.ts'

/* The pruner runs inside Chromium and leans on its CSS parser, so it is
   tested in the real thing rather than against a DOM emulation. Skipped where
   no browser is installed. One page for the file rather than one per test:
   every test only evaluates the pruner against a document set afresh before
   it, the pruner takes the sheet it adds out again, and the next document
   drops whatever fonts the last one started loading. */
describe.skipIf(!findBrowserPath())('unused CSS pruning', () => {
  let browser: TestBrowser
  let page: Page

  beforeAll(async () => {
    browser = await openBrowser()
    page = await browser.newPage()
  }, 60_000)
  afterAll(() => browser?.close())

  beforeEach(async () => {
    await page.setContent(
      '<!doctype html><html><head></head><body><div class="used"><ul><li>one</li></ul><a href="#">link</a></div><p style="font-family: Inline">inline</p></body></html>',
    )
  })

  const prune = async (css: string, deadlineMs = PRUNE_DEADLINE_MS) =>
    (await page.evaluate(pruneCssInDocument, css, deadlineMs)).css

  it('keeps rules whose selectors match and drops the rest', async () => {
    const pruned = await prune('.used { color: red } .unused { color: blue } body { margin: 0 }')

    expect(pruned).toContain('.used { color: red; }')
    expect(pruned).toContain('body { margin: 0px; }')
    expect(pruned).not.toContain('.unused')
  })

  it('ignores pseudo-classes and pseudo-elements when matching', async () => {
    const pruned = await prune(
      '.used:hover::after { content: "" } a:focus-visible { outline: 0 } .unused:hover { color: red } .used:not(.x) { top: 0 }',
    )

    expect(pruned).toContain('.used:hover::after')
    expect(pruned).toContain('a:focus-visible')
    expect(pruned).toContain('.used:not(.x)')
    expect(pruned).not.toContain('.unused')
  })

  it('keeps escaped colons in class names while ignoring real pseudos', async () => {
    await page.setContent('<div class="md:flex hover:bg-blue-600 dark:bg-slate-900 sm:p-4"></div>')
    const pruned = await prune(String.raw`
      @media (min-width: 768px) { .md\:flex { display: flex } }
      .hover\:bg-blue-600:hover { background: blue }
      .dark\:bg-slate-900 { background: black }
      .sm\:p-4 { padding: 1rem }
      .hover\:unused:hover { color: red }
    `)

    expect(pruned).toContain('.md\\:flex')
    expect(pruned).toContain('.hover\\:bg-blue-600:hover')
    expect(pruned).toContain('.dark\\:bg-slate-900')
    expect(pruned).toContain('.sm\\:p-4')
    expect(pruned).not.toContain('unused')
  })

  it('still ignores a pseudo after a literal backslash', async () => {
    await page.setContent('<div class="end\\"></div>')

    expect(await prune(String.raw`.end\\:hover { color: red }`)).toContain(String.raw`.end\\:hover`)
  })

  it('keeps a selector it cannot test rather than guessing', async () => {
    const pruned = await prune('ul > :first-child { margin: 0 } :root { --brand: red }')

    expect(pruned).toContain('ul > :first-child')
    expect(pruned).toContain('--brand: red')
  })

  it('keeps grouping rules only when something inside them survived', async () => {
    const pruned = await prune(
      '@media (max-width: 600px) { .used { color: green } .unused { color: pink } }' +
        '@media print { .unused { display: none } }' +
        '@supports (display: grid) { .used { display: grid } }' +
        '@layer base { .unused { color: red } }',
    )

    expect(pruned).toContain('@media (max-width: 600px)')
    expect(pruned).toContain('color: green')
    expect(pruned).toContain('@supports (display: grid)')
    expect(pruned).not.toContain('@media print')
    expect(pruned).not.toContain('@layer base')
    expect(pruned).not.toContain('.unused')
  })

  it('keeps everything it has not examined once the deadline passes', async () => {
    const pruned = await prune('.used { color: red } .unused { color: blue }', 0)

    expect(pruned).toContain('.used')
    expect(pruned).toContain('.unused')
  })

  it('serialises the document it pruned against', async () => {
    const { html } = await page.evaluate(pruneCssInDocument, '.used { color: red }', PRUNE_DEADLINE_MS)

    expect(html).toContain('<div class="used">')
    expect(html).not.toContain('<style>')
  })

  it('keeps the @font-face blocks the page lays out text with and drops the rest', async () => {
    const pruned = await prune(
      '@font-face { font-family: Used; src: url("https://example.com/u.woff2") }' +
        '@font-face { font-family: "Unused Sans"; src: url("https://example.com/n.woff2") }' +
        '@font-face { font-family: Inline; src: url("https://example.com/i.woff2") }' +
        '.used { font-family: Used, sans-serif }',
    )

    expect(pruned).toContain('font-family: Used')
    expect(pruned).toContain('font-family: Inline')
    expect(pruned).not.toContain('Unused Sans')
  })

  it('keeps @font-face blocks named by rules kept for states the capture is not in', async () => {
    const pruned = await prune(
      '@font-face { font-family: Narrow; src: url("https://example.com/w.woff2") }' +
        '@font-face { font-family: Hover; src: url("https://example.com/h.woff2") }' +
        '@font-face { font-family: Nobody; src: url("https://example.com/x.woff2") }' +
        '@media (max-width: 600px) { .used { font-family: Narrow } }' +
        '.used:hover { font-family: "Hover" }',
    )

    expect(pruned).toContain('font-family: Narrow')
    expect(pruned).toContain('font-family: Hover')
    expect(pruned).not.toContain('Nobody')
  })

  it('keeps every @font-face when a kept rule picks its family through var()', async () => {
    const pruned = await prune(
      '@font-face { font-family: Maybe; src: url("https://example.com/m.woff2") }' +
        ':root { --body-font: Maybe } .used { font-family: var(--body-font) }',
    )

    expect(pruned).toContain('font-family: Maybe')
  })

  it('keeps every @font-face when a kept rule picks its family through var() in the font shorthand', async () => {
    const pruned = await prune(
      '@font-face { font-family: Shorthand; src: url("https://example.com/s.woff2") }' +
        ':root { --heading: 700 2rem Shorthand } .used:hover { font: var(--heading) }',
    )

    expect(pruned).toContain('font-family: Shorthand')
  })

  // A full-sheet fallback would preserve the font too. Require real pruning.
  const applyPruned = async (source: string) => {
    const result = await pruneUnusedCss(page, `${source} .unused { color: red }`)
    assert.isNotNull(result)
    expect(result.css).not.toContain('.unused')
    await page.addStyleTag({ content: result.css })
    return result.css
  }

  const shorthand = 'font: var(--w) var(--s)/var(--l) var(--f)'
  const override = 'font-feature-settings: "case" 1'
  it.each([
    [`${shorthand}; ${override}`, '"case"'],
    [`${shorthand} !important; ${override} !important`, '"case"'],
    [shorthand, 'normal'],
    [`${override}; ${shorthand}`, 'normal'],
    [`${shorthand}; color: teal`, 'normal'],
  ])('preserves the rendered font and cascade for %s', async (declarations, features) => {
    await applyPruned(
      ':root { --w: 700; --s: 30px; --l: 1.5; --f: monospace }' +
        `@media all { .used { color: teal; ${declarations} } }`,
    )
    const font = await page.$eval('.used', (element) => {
      const { color, fontFamily, fontSize, fontWeight, lineHeight, fontFeatureSettings } = getComputedStyle(element)
      return { color, fontFamily, fontSize, fontWeight, lineHeight, fontFeatureSettings }
    })
    expect(font).toEqual({
      color: 'rgb(0, 128, 128)',
      fontFamily: 'monospace',
      fontSize: '30px',
      fontWeight: '700',
      lineHeight: '45px',
      fontFeatureSettings: features,
    })
  })

  it('keeps the font face and priority of a nested rule when it becomes active after a resize', async () => {
    const css = await applyPruned(
      '@font-face { font-family: Narrow; src: local("Arial") }' +
        '.used::before { content: "label"; --type: 700 30px/1.5 Narrow;' +
        ' @supports (display: grid) { @media (max-width: 400px) {' +
        ' color: teal; font: var(--type) !important; line-height: 2 !important; font-weight: 300 } } }',
    )
    expect(css).toContain('font-family: Narrow')
    const font = () =>
      page.$eval('.used', (element) => {
        const { color, fontFamily, fontSize, fontWeight, lineHeight } = getComputedStyle(element, '::before')
        return { color, fontFamily, fontSize, fontWeight, lineHeight }
      })
    expect((await font()).fontSize).not.toBe('30px')
    const original = page.viewport()
    try {
      await page.setViewport({ width: 375, height: 600 })
      expect(await font()).toEqual({
        color: 'rgb(0, 128, 128)',
        fontFamily: 'Narrow',
        fontSize: '30px',
        fontWeight: '700',
        lineHeight: '60px',
      })
    } finally {
      await page.setViewport(original)
    }
  })

  it('preserves a font declared directly on the root of a nested scope', async () => {
    await applyPruned('.used { --type: 30px monospace; @scope (li) { font: var(--type); font-weight: 300 } }')
    const font = await page.$eval('li', (element) => {
      const { fontFamily, fontSize, fontWeight } = getComputedStyle(element)
      return [fontFamily, fontSize, fontWeight]
    })
    expect(font).toEqual(['monospace', '30px', '300'])
  })

  it('keeps the system font and its size override', async () => {
    const source = '.used { font: menu; font-size: 30px }'
    const family = () => page.$eval('.used', (element) => getComputedStyle(element).fontFamily)
    const style = await page.addStyleTag({ content: source })
    const original = await family()
    await style.evaluate((element) => element.remove())
    await applyPruned(source)
    expect(await family()).toBe(original)
    expect(await page.$eval('.used', (element) => getComputedStyle(element).fontSize)).toBe('30px')
  })

  it('keeps a small source when parsing fails and Chromium empties the font', async () => {
    const css = ':root { --type: 30px monospace } .used { font: var(--type); font-weight: 700 } }'
    const result = await pruneUnusedCss(page, css)
    expect(result?.css).toBe(css)
  })

  it.each(['font', 'font /* heading */'])(
    'preserves nested %s declarations in an oversized stylesheet',
    async (property) => {
      const css = await applyPruned(
        `.unused { --padding: "${'x'.repeat(MAX_IMPORT_CSS_BYTES)}" }` +
          '.used { container-type: inline-size; width: 300px; --type: 700 30px/1.5 monospace }' +
          `li { @layer text { @container (min-width: 200px) { ${property}: var(--type); font-weight: 500 } } }`,
      )
      expect(Buffer.byteLength(css)).toBeLessThan(MAX_IMPORT_CSS_BYTES)
      const font = await page.$eval('li', (element) => {
        const { fontFamily, fontSize, fontWeight, lineHeight } = getComputedStyle(element)
        return [fontFamily, fontSize, fontWeight, lineHeight]
      })
      expect(font).toEqual(['monospace', '30px', '500', '45px'])
    },
  )

  it('can still import a large stylesheet when source parsing fails', async () => {
    const css =
      ':root { --type: 30px monospace } .used { font: var(--type); font-weight: 700 }' +
      `.unused { --padding: "${'x'.repeat(MAX_IMPORT_CSS_BYTES)}" } }`
    const result = await pruneUnusedCss(page, css)
    assert.isNotNull(result)
    expect(result.css).toContain('.used')
    expect(result.css).not.toContain('.unused')
  })

  it('keeps at-rules that have no selector to test', async () => {
    const pruned = await prune(
      '@keyframes spin { to { transform: rotate(1turn) } }' +
        '@property --n { syntax: "<number>"; inherits: false; initial-value: 0 }',
    )

    expect(pruned).toContain('@keyframes spin')
    expect(pruned).toContain('@property --n')
  })
})

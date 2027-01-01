import { describe, expect, it } from 'vitest'
import { extractComponentCss, sortUnmatched, unmatchedSelectors } from '../shared/componentCss.ts'
import { findMarked } from '../shared/componentEngine.ts'

/*
 * #1048: a sibling condition was cut like an ancestor the main has, so
 * `.toggle.is-on ~ .menu` was stored as `.menu` and the menu was always open.
 */
const mainIn = (body: string) => findMarked(`<!doctype html><body>${body}</body>`, 'data-main')[0]!.el

const MAIN = '<div class="nav" data-main><button class="toggle">Menu</button><div class="menu">x</div></div>'

/** What the component's own CSS leaves: the rules kept, and the selectors reported either way. */
function own(rule: string, body = MAIN) {
  const root = mainIn(body)
  const sheet = `${rule} { display: block }`
  const { css, rawCss } = extractComponentCss('', root, 'cmp', [], sheet)
  return { css, rawCss, ...sortUnmatched(unmatchedSelectors(sheet, root), root) }
}

describe.each(['~', '+'])('a sibling condition joined by %s', (joiner) => {
  it('is kept when it names an own element in a state the markup lacks', () => {
    const selector = `.toggle.is-on ${joiner} .menu`
    for (const result of [own(selector), extracted(selector)]) {
      expect(result.rawCss).toBe(`${selector} { display: block }`)
      expect(result.css).toContain(`.toggle.is-on:where([data-doop-instance="cmp"]) ${joiner} .menu`)
    }
    expect(own(selector)).toMatchObject({ kept: [], dropped: [] })
  })

  it('is dropped and reported when the sibling is outside the component', () => {
    for (const selector of [`.outside.is-on ${joiner} .nav`, `.is-on ${joiner} .nav .menu`]) {
      const result = own(selector, `<div class="outside"></div>${MAIN}`)
      expect(result).toMatchObject({ css: '', rawCss: '', kept: [], dropped: [selector] })
    }
  })

  it('stays as written when it names nothing the markup has, beside an element inside', () => {
    const selector = `.is-on ${joiner} .menu`
    expect(own(selector)).toMatchObject({ rawCss: `${selector} { display: block }`, kept: [selector] })
  })

  it('keeps a nested component as the sibling', () => {
    const body = '<div class="nav" data-main><i class="pin" data-doop-instance="n"></i><div class="menu"></div></div>'
    const selector = `.pin ${joiner} .menu`
    expect(own(selector, body)).toMatchObject({ rawCss: `${selector} { display: block }`, kept: [], dropped: [] })
  })

  it.each(['div', 'div:hover'])('keeps an inner %s that shares the root tag', (target) => {
    const body = '<div class="nav" data-main><i class="pin" data-doop-instance="n"></i><div class="menu"></div></div>'
    const selector = `.pin ${joiner} ${target}`
    expect(own(selector, body)).toMatchObject({ rawCss: `${selector} { display: block }`, dropped: [] })
  })

  it('keeps a state already in the markup, under an ancestor theme', () => {
    const body = `<div class="nav" data-main><button class="toggle is-on"></button><div class="menu"></div></div>`
    const selector = `[data-doop-theme="dark"] .toggle.is-on ${joiner} .menu`
    expect(own(selector, body).rawCss).toBe(`${selector} { display: block }`)
    expect(own(`html.dark .toggle.is-on ${joiner} .menu`, body).rawCss).toContain(`html.dark .toggle.is-on ${joiner}`)
  })

  it('keeps one between two instances of the main', () => {
    const selector = `.nav.is-on ${joiner} .nav`
    expect(own(selector).rawCss).toBe(`${selector} { display: block }`)
  })
})

/** The same rule written in the page's sheet, as when a component is made from an element. */
function extracted(selector: string) {
  return extractComponentCss(`${selector} { display: block }`, mainIn(MAIN), 'cmp')
}

import { describe, expect, it } from 'vitest'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import { type DesignToken } from '../shared/designTokens.ts'
import { composeFrame, sharedDependencies, stripSharedBlocks } from '../shared/frameCompose.ts'
import { UI_SDK_BASE, UI_SDK_VERSION, stripUiSdkBlocks, uiSdkHead, uiSdkTagsUsed } from '../shared/uiSdk.ts'

/**
 * The UI SDK (`@ui-sdk/web`): a document that names a `ui-*` tag is composed with the
 * SDK's stylesheet, a bridge from the canvas's tokens to the SDK's `--ui-*` roles, and
 * a static import of exactly the element modules its tags need — never the lazy
 * loader, which loses the race against a screenshot. A document that names none is
 * untouched.
 */

const frame = (body: string, head = '') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`

const resources = (tokens: DesignToken[] = [], themes: string[] = []) => ({ tokens, themes, components: [] })

function token(name: string, value: string, order = 0): DesignToken {
  return { name, type: 'color', value, order, updatedAt: 0, updatedBy: 'test' }
}

const headOf = (tokens: DesignToken[], themes: string[] = []) =>
  uiSdkHead(frame('<ui-switch></ui-switch>'), tokens, { themes })

describe('uiSdkTagsUsed', () => {
  it('maps tags to element modules, longest family first', () => {
    expect(uiSdkTagsUsed('<ui-button>Save</ui-button>')).toEqual(['button'])
    expect(uiSdkTagsUsed('<ui-select><ui-select-item value="a">A</ui-select-item></ui-select>')).toEqual(['select'])
    /* `ui-alert-dialog-title` is the alert-dialog family, not a `dialog` one */
    expect(uiSdkTagsUsed('<ui-alert-dialog-title>T</ui-alert-dialog-title>')).toEqual(['alert-dialog'])
    /* the singular of a plural module resolves to the module's own file */
    expect(uiSdkTagsUsed('<ui-tab value="a">A</ui-tab>')).toEqual(['tabs'])
  })

  it('reads a tag the way the browser does: case-insensitively', () => {
    expect(uiSdkTagsUsed('<UI-SWITCH></UI-SWITCH>')).toEqual(['switch'])
  })

  it('finds nothing in a document without a ui- tag', () => {
    expect(uiSdkTagsUsed('<div class="ui-button">not a tag</div>')).toEqual([])
  })

  it('ignores a tag the SDK does not ship', () => {
    expect(uiSdkTagsUsed('<ui-nonexistent>')).toEqual([])
  })
})

describe('uiSdkHead', () => {
  it('leaves a document that names no ui- tag untouched', () => {
    expect(uiSdkHead(frame('<p>plain</p>'), [])).toEqual({ html: '', tokens: [], candidates: [] })
  })

  it('puts the stylesheet, the token bridge and one import per module in the head', () => {
    const { html } = uiSdkHead(frame('<ui-switch></ui-switch><ui-button>Go</ui-button>'), [
      token('--accent', '#f00'),
      token('--surface', '#fff'),
    ])
    expect(html).toContain(
      `<link rel="stylesheet" ${DOOP_ATTR.uiSdk}="css" href="${UI_SDK_BASE}/web.css?v=${UI_SDK_VERSION}">`,
    )
    expect(html).toContain(`import '${UI_SDK_BASE}/web/button.js?`)
    expect(html).toContain(`import '${UI_SDK_BASE}/web/switch.js?`)
    expect(html).toContain('--ui-primary:var(--accent)')
    expect(html).toContain('--ui-background:var(--surface)')
  })

  it('addresses the SDK to the server when the document is saved as a file', () => {
    const { html } = uiSdkHead(frame('<ui-button>Go</ui-button>'), [], { origin: 'https://doop.example/' })
    expect(html).toContain('href="https://doop.example/ui-sdk/web.css?')
    expect(html).toContain("import 'https://doop.example/ui-sdk/web/button.js?")
  })

  it('declares the bridge per theme, as the canvas token block does', () => {
    const { html } = uiSdkHead(frame('<ui-button>Go</ui-button>'), [token('--accent', '#f00')], {
      themes: ['light', 'dark'],
    })
    /* on the root, `var(--accent)` would resolve there once and inherit down; a themed
       subtree only gets the themed value when the alias is declared there too */
    for (const selector of [
      ':root{',
      ':root[data-doop-theme="light"],[data-doop-theme="light"]{',
      ':root[data-doop-theme="dark"],[data-doop-theme="dark"]{',
    ]) {
      expect(html).toContain(`${selector}--ui-primary:var(--accent)`)
    }
  })

  it('lets a canvas that names an SDK property keep it, and reads its value', () => {
    const { html, tokens } = uiSdkHead(frame('<ui-button>Go</ui-button>'), [token('--ui-primary', '#f00')])
    expect(html).not.toContain('--ui-primary:var')
    expect(tokens).toEqual(['--ui-primary'])
  })

  it('counts a bridge token the canvas does not have yet, so creating it re-renders', () => {
    const { candidates } = headOf([])
    expect(candidates).toContain('--accent')
    expect(candidates).toContain('--ui-primary')
  })

  it('leaves out a source that would lose to the one the bridge already reads', () => {
    /* --surface wins for the background, so creating --bg cannot change the document */
    const { candidates } = headOf([token('--surface', '#fff')])
    expect(candidates).toContain('--surface')
    expect(candidates).not.toContain('--bg')
    expect(candidates).not.toContain('--background')
  })
})

describe('composeFrame with the SDK', () => {
  it('composes and strips back to the source', () => {
    const source = frame('<ui-checkbox default-checked></ui-checkbox>')
    const composed = composeFrame(source, resources([token('--accent', '#f00')]))
    expect(composed.html).toContain(`import '${UI_SDK_BASE}/web/checkbox.js?`)
    expect(stripSharedBlocks(composed.html)).toBe(source)
  })

  it('writes the value of a token the SDK reads into the token block', () => {
    const composed = composeFrame(frame('<ui-button>Go</ui-button>'), resources([token('--ui-primary', '#f00')]))
    expect(composed.html).toContain('--ui-primary:#f00')
  })

  it('renders differently once a token the bridge would take is created', () => {
    const source = frame('<ui-button>Go</ui-button>')
    const before = composeFrame(source, resources()).html
    const after = composeFrame(source, resources([token('--accent', '#f00')])).html
    expect(after).not.toBe(before)
  })

  it('counts every token the bridge would take as a dependency', () => {
    const deps = sharedDependencies(frame('<ui-button>Go</ui-button>'), resources([token('--accent', '#f00')]))
    expect(deps.tokens).toContain('--accent')
    expect(deps.tokens).toContain('--ui-primary')
    expect(deps.tokens).toContain('--surface')
  })

  it('composes the same document from a source and from a composed one', () => {
    const source = frame('<ui-switch default-checked></ui-switch>')
    const res = resources([token('--accent', '#f00')], ['light'])
    const once = composeFrame(source, res).html
    expect(composeFrame(once, res).html).toBe(once)
  })

  it('adds the tokens a role token reads through an alias to the token block', () => {
    const composed = composeFrame(
      frame('<ui-button>Go</ui-button>'),
      resources([token('--ui-primary', 'var(--brand-500)'), token('--brand-500', '#0a0')]),
    )
    expect(composed.html).toContain('--ui-primary:var(--brand-500)')
    expect(composed.html).toContain('--brand-500:#0a0')
  })

  it('counts the tokens a role token would read through an alias missing today', () => {
    const deps = sharedDependencies(
      frame('<ui-button>Go</ui-button>'),
      resources([token('--ui-primary', 'var(--brand-later)')]),
    )
    expect(deps.tokens).toContain('--brand-later')
  })
})

describe('stripUiSdkBlocks', () => {
  it('is a no-op on a document without blocks', () => {
    const html = frame('<ui-button>Go</ui-button>')
    expect(stripUiSdkBlocks(html)).toBe(html)
  })

  it('names the pinned SDK version the imports are relative to', () => {
    expect(UI_SDK_VERSION).toMatch(/^0\.1\.0-beta\.\d+$/)
  })

  it('does not stall on unfinished SDK blocks', () => {
    const unfinished = `<style ${DOOP_ATTR.uiSdk} `.repeat(2000)
    expect(stripUiSdkBlocks(unfinished)).toBe(unfinished)
  })
})

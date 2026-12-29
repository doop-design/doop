import { describe, expect, it } from 'vitest'
import { frameTheme } from '../shared/designTokens'
import { resolveNextTheme, toggleFramesTheme } from '../src/lib/sections'

const baseDoc = (attrs = '') => `<!doctype html><html${attrs}><head></head><body><main>Hi</main></body></html>`

describe('resolveNextTheme', () => {
  it('toggles between default (null) and dark when no themes are declared', () => {
    expect(resolveNextTheme(null, [])).toBe('dark')
    expect(resolveNextTheme('dark', [])).toBeNull()
    expect(resolveNextTheme('light', [])).toBe('dark')
  })

  it('cycles through a single declared theme and back to default', () => {
    expect(resolveNextTheme(null, ['dark'])).toBe('dark')
    expect(resolveNextTheme('dark', ['dark'])).toBeNull()
    expect(resolveNextTheme(null, ['light'])).toBe('light')
    expect(resolveNextTheme('light', ['light'])).toBeNull()
  })

  it('cycles through multiple custom declared themes with default first', () => {
    const themes = ['dark', 'dim', 'high-contrast']
    expect(resolveNextTheme(null, themes)).toBe('dark')
    expect(resolveNextTheme('dark', themes)).toBe('dim')
    expect(resolveNextTheme('dim', themes)).toBe('high-contrast')
    expect(resolveNextTheme('high-contrast', themes)).toBeNull()
    expect(resolveNextTheme('light', themes)).toBe('dark')
  })

  it('skips the implicit null stop when both light and dark are explicitly declared', () => {
    expect(resolveNextTheme(null, ['light', 'dark'])).toBe('dark')
    expect(resolveNextTheme('light', ['light', 'dark'])).toBe('dark')
    expect(resolveNextTheme('dark', ['light', 'dark'])).toBe('light')

    expect(resolveNextTheme('light', ['light', 'dark', 'sepia'])).toBe('dark')
    expect(resolveNextTheme('dark', ['light', 'dark', 'sepia'])).toBe('sepia')
    expect(resolveNextTheme('sepia', ['light', 'dark', 'sepia'])).toBe('light')
  })

  it('deduplicates themes, ignores default/blank entries, and handles stale values', () => {
    expect(resolveNextTheme(null, ['default', ' ', 'dark', 'dark', 'dim'])).toBe('dark')
    expect(resolveNextTheme('removed', ['dark', 'dim'])).toBeNull()
    expect(resolveNextTheme('removed', ['light', 'dark'])).toBe('light')
  })
})

describe('toggleFramesTheme', () => {
  it('switches selected frame markup using data-doop-theme without mutating input', () => {
    const frames = [
      { id: 'f1', html: baseDoc(' lang="en"') },
      { id: 'f2', html: baseDoc(' data-doop-theme="dark"') },
    ]
    const first = toggleFramesTheme(frames, ['f1'], ['light', 'dark'])
    expect(first.currentTheme).toBeNull()
    expect(first.nextTheme).toBe('dark')
    expect(first.changes).toHaveLength(1)
    expect(frameTheme(first.changes[0]!.after.html)).toBe('dark')
    expect(first.changes[0]!.after.html).toContain('<html lang="en" data-doop-theme="dark">')
    expect(frameTheme(frames[0]!.html)).toBeNull()

    const back = toggleFramesTheme([{ id: 'f1', html: first.changes[0]!.after.html }], ['f1'], ['light', 'dark'])
    expect(back.nextTheme).toBe('light')
    expect(frameTheme(back.changes[0]!.after.html)).toBe('light')
  })

  it('applies one target theme across multiple selected frames and skips locked or unchanged ones', () => {
    const frames = [
      { id: 'f1', html: baseDoc() },
      { id: 'f2', html: baseDoc(' data-doop-theme="dark"') },
      { id: 'f3', html: baseDoc(), locked: true },
      { id: 'f4', html: '<p>fragment without root</p>' },
      { id: 'unselected', html: baseDoc() },
    ]
    const result = toggleFramesTheme(frames, ['f1', 'f2', 'f3', 'f4'], ['dark'])
    expect(result.currentTheme).toBeNull()
    expect(result.nextTheme).toBe('dark')
    expect(result.changes.map((c) => c.frameId)).toEqual(['f1'])
  })

  it('leaves mixed light/dark page frames untouched when nothing is selected and changes only the selected frame', () => {
    const frames = [
      { id: 'light-frame', html: baseDoc() },
      { id: 'dark-frame', html: baseDoc(' data-doop-theme="dark"') },
    ]
    expect(toggleFramesTheme(frames, [], ['dark']).changes).toEqual([])
    expect(frameTheme(frames[0]!.html)).toBeNull()
    expect(frameTheme(frames[1]!.html)).toBe('dark')

    const onlyLight = toggleFramesTheme(frames, ['light-frame'], ['dark'])
    expect(onlyLight.changes.map((c) => c.frameId)).toEqual(['light-frame'])
    expect(frameTheme(onlyLight.changes[0]!.after.html)).toBe('dark')
    expect(frameTheme(frames[1]!.html)).toBe('dark')

    const fallback = toggleFramesTheme(frames, [], ['dark'], { fallbackToAll: true })
    expect(fallback.nextTheme).toBe('dark')
    expect(fallback.changes.map((c) => c.frameId)).toEqual(['light-frame'])
  })

  it('returns empty when every selected frame is locked and supports body root fallback', () => {
    expect(toggleFramesTheme([{ id: 'locked', html: baseDoc(), locked: true }], ['locked'], ['dark']).changes).toEqual(
      [],
    )
    const bodyOnly = toggleFramesTheme([{ id: 'b', html: '<body class="card">x</body>' }], ['b'], ['dark'])
    expect(bodyOnly.changes[0]!.after.html).toBe('<body class="card" data-doop-theme="dark">x</body>')
  })
})

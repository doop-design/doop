import { describe, expect, it } from 'vitest'
import { composeFrame, sharedDependencies, sourceOf, type FrameResources } from '../shared/frameCompose.ts'
import {
  iconColorTokens,
  iconsCss,
  normalizeDoopIcons,
  parseDoopIcons,
  placeIconBlock,
  resolveIconRef,
  stripIconBlocks,
} from '../shared/iconTag.ts'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'

describe('doop-icon tag and composition', () => {
  it('expands self-closing tags without swallowing siblings', () => {
    expect(normalizeDoopIcons('<button><doop-icon name="lucide:wallet" size="16" /><span>Оплаты</span></button>')).toBe(
      '<button><doop-icon name="lucide:wallet" size="16"></doop-icon><span>Оплаты</span></button>',
    )
  })

  it('resolves explicit prefix and bare names against defaultPack', () => {
    expect(resolveIconRef('lucide:folder-open', 'tabler')).toEqual({ prefix: 'lucide', icon: 'folder-open' })
    expect(resolveIconRef('wallet', 'tabler')).toEqual({ prefix: 'tabler', icon: 'wallet' })
    expect(resolveIconRef('wallet', null)).toEqual({ prefix: 'lucide', icon: 'wallet' })
    expect(resolveIconRef('../bad:name', 'lucide')).toBeNull()
  })

  it('parses attributes, deduplicates CSS, orders base rules before stroke rules, and reads color tokens', () => {
    const html = `<!doctype html><html><head></head><body>
      <doop-icon name="wallet" size="16" color="var(--ink-soft)"></doop-icon>
      <doop-icon name="wallet" size="16" stroke="1.75"></doop-icon>
      <doop-icon name="tabler:home" size="20"></doop-icon>
    </body></html>`
    const parsed = parseDoopIcons(html, 'lucide')
    expect(parsed).toHaveLength(3)
    expect(iconColorTokens(html)).toEqual(['--ink-soft'])

    const css = iconsCss(html, { iconPack: 'lucide', iconOrigin: 'https://doop.example' })
    expect(css).toContain('doop-icon[size="16"]{width:16px;height:16px}')
    expect(css).toContain('doop-icon[color="var(--ink-soft)"]{color:var(--ink-soft)}')
    const baseIdx = css.indexOf(
      'doop-icon[name="wallet"]{-webkit-mask-image:url("https://doop.example/icons/iconify/lucide/wallet.svg")',
    )
    const strokeIdx = css.indexOf(
      'doop-icon[name="wallet"][stroke="1.75"]{-webkit-mask-image:url("https://doop.example/icons/iconify/lucide/wallet.svg?stroke=1.75")',
    )
    expect(baseIdx).toBeGreaterThan(-1)
    expect(strokeIdx).toBeGreaterThan(baseIdx)
    expect(css).toContain('/icons/iconify/tabler/home.svg')
  })

  it('places and strips <style data-doop-icons> cleanly and stays idempotent through composeFrame', () => {
    const source =
      '<!doctype html><html><head><title>t</title></head><body><doop-icon name="folder-open" size="16" color="var(--ink)"></doop-icon></body></html>'
    const resources: FrameResources = {
      tokens: [{ name: '--ink', type: 'color', value: '#141414', order: 0, updatedAt: 0, updatedBy: 'test' }],
      themes: [],
      components: [],
      iconPack: 'lucide',
      iconOrigin: 'https://doop.example',
    }
    const once = composeFrame(source, resources)
    const twice = composeFrame(once.html, resources)
    expect(once.html).toContain(`<style ${DOOP_ATTR.icons}>`)
    expect(once.html).toContain('https://doop.example/icons/iconify/lucide/folder-open.svg')
    expect(once.html).toContain('--ink:#141414')
    expect(twice.html).toBe(once.html)
    expect(sourceOf(once.html, [])).toBe(source)
    expect(stripIconBlocks(placeIconBlock(source, 'doop-icon{color:red}'))).toBe(source)
    expect(sharedDependencies(source, resources).tokens).toContain('--ink')
  })

  it('matches padded attribute values in generated selectors while normalizing URLs and values', () => {
    const html = '<doop-icon name=" wallet " size=" 16 " stroke=" 1.75 " color=" var(--ink) "></doop-icon>'
    const css = iconsCss(html, { iconPack: 'lucide', iconOrigin: 'https://doop.example' })
    expect(css).toContain('doop-icon[size=" 16 "]{width:16px;height:16px}')
    expect(css).toContain('doop-icon[color=" var(--ink) "]{color:var(--ink)}')
    expect(css).toContain(
      'doop-icon[name=" wallet "][stroke=" 1.75 "]{-webkit-mask-image:url("https://doop.example/icons/iconify/lucide/wallet.svg?stroke=1.75")',
    )
    expect(iconColorTokens(html)).toEqual(['--ink'])
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

const browserMocks = vi.hoisted(() => ({ openIsolatedPage: vi.fn() }))
const contextMocks = vi.hoisted(() => ({ configured: vi.fn(), scrape: vi.fn(), sitemap: vi.fn() }))
const publicUrlMocks = vi.hoisted(() => ({ fetchPinned: vi.fn() }))

vi.mock('../server/render/screenshot.ts', () => ({ openIsolatedPage: browserMocks.openIsolatedPage }))
vi.mock('../server/imports/contextDev.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../server/imports/contextDev.ts')>()
  return {
    ...actual,
    contextDevConfigured: contextMocks.configured,
    scrapeContextSitemap: contextMocks.sitemap,
    scrapeContextWebsiteHtml: contextMocks.scrape,
  }
})
vi.mock('../server/lib/publicUrl.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../server/lib/publicUrl.ts')>()
  return {
    ...actual,
    assertPublicNetworkUrl: vi.fn(async (raw: string | URL) => actual.parsePublicHttpUrl(String(raw))),
    fetchPinnedPublicUrl: publicUrlMocks.fetchPinned,
    guardPublicPageRequests: vi.fn(async () => {}),
  }
})

import {
  absolutizeSnapshotUrls,
  comparePageUrlsByDepth,
  discoverSitePages,
  importPage,
  importedPageSource,
  normalizePageUrl,
  parseHtmlPage,
  parseSitemap,
} from '../server/imports/importer.ts'
import { PRUNE_WAIT_MS } from '../server/imports/cssPrune.ts'

interface PageStubOptions {
  finalUrl?: string
  preview?: { description: string; text: string; pageHeight: number; hasVisualContent?: boolean }
  screenshot?: Uint8Array
  snapshot?: { baseUrl?: string; sheets: string[]; title: string; height: number; html: string }
  /** What the in-page CSS pruner hands back; echoes the fetched CSS and the
   *  snapshot HTML by default. */
  prune?: (css: string) => { css: string; html?: string }
  /** Context.dev captures render with scripts disabled, so importPage skips
   *  the scroll-walk evaluate — the stub's call sequence must match. */
  contextPath?: boolean
}

function stubPage(options: PageStubOptions = {}) {
  const finalUrl = options.finalUrl ?? 'https://example.com/final'
  const mainFrame = {}
  const evaluate = vi.fn()
  if (!options.contextPath) evaluate.mockResolvedValueOnce(undefined)
  evaluate.mockResolvedValueOnce(
    options.snapshot ?? {
      sheets: [],
      title: 'Captured page',
      height: 777,
      html: '<html><head></head><body>Captured</body></html>',
    },
  )
  if (options.snapshot?.sheets.length) {
    evaluate.mockImplementationOnce(async (_pruner: unknown, css: string) => {
      const pruned = options.prune?.(css)
      return { css: pruned?.css ?? css, html: pruned?.html ?? options.snapshot?.html }
    })
  }
  if (options.preview) evaluate.mockResolvedValueOnce(options.preview)
  const page = {
    emulateMediaFeatures: vi.fn().mockResolvedValue(undefined),
    setViewport: vi.fn().mockResolvedValue(undefined),
    setUserAgent: vi.fn().mockResolvedValue(undefined),
    setJavaScriptEnabled: vi.fn().mockResolvedValue(undefined),
    setContent: vi.fn().mockResolvedValue(undefined),
    goto: vi.fn().mockResolvedValue(undefined),
    mainFrame: vi.fn(() => mainFrame),
    on: vi.fn().mockReturnThis(),
    off: vi.fn().mockReturnThis(),
    url: vi.fn(() => finalUrl),
    evaluate,
    screenshot: vi.fn().mockResolvedValue(options.screenshot ?? Buffer.from('jpeg')),
    close: vi.fn().mockResolvedValue(undefined),
  }
  browserMocks.openIsolatedPage.mockResolvedValue({ page, close: page.close })
  return page
}

beforeEach(() => {
  browserMocks.openIsolatedPage.mockReset()
  contextMocks.configured.mockReset().mockReturnValue(false)
  contextMocks.scrape.mockReset()
  contextMocks.sitemap.mockReset()
  publicUrlMocks.fetchPinned.mockReset()
})

describe('website page discovery helpers', () => {
  const site = new URL('https://example.com/pricing')

  it('keeps same-site pages while normalizing tracking parameters and fragments', () => {
    const page = normalizePageUrl('http://example.com/docs/?utm_source=newsletter&b=2&a=1#overview', site, site)
    expect(page?.href).toBe('https://example.com/docs/?a=1&b=2')
    expect(normalizePageUrl('https://other.example/docs', site, site)).toBeNull()
    expect(normalizePageUrl('/assets/diagram.svg', site, site)).toBeNull()
    expect(normalizePageUrl('mailto:hello@example.com', site, site)).toBeNull()
  })

  it('extracts a readable title and resolves links against a document base', () => {
    const parsed = parseHtmlPage(
      `<!doctype html><title>Docs &amp; Guides</title>
       <base href="/help/">
       <a href="getting-started">Start</a>
       <a href='/pricing?plan=pro&amp;cycle=annual'>Pricing</a>`,
      new URL('https://example.com/docs'),
    )
    expect(parsed.title).toBe('Docs & Guides')
    expect(parsed.links).toEqual([
      'https://example.com/help/getting-started',
      'https://example.com/pricing?plan=pro&cycle=annual',
    ])
  })

  it('reads ordinary and CDATA sitemap locations', () => {
    const parsed = parseSitemap(`
      <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <sitemap><loc>https://example.com/pages.xml?part=1&amp;lang=en</loc></sitemap>
        <sitemap><loc><![CDATA[https://example.com/pages-2.xml]]></loc></sitemap>
      </sitemapindex>
    `)
    expect(parsed).toEqual({
      index: true,
      urls: ['https://example.com/pages.xml?part=1&lang=en', 'https://example.com/pages-2.xml'],
    })
  })

  it('orders first-level paths before nested pages', () => {
    const pages = [
      'https://example.com/use-cases/education',
      'https://example.com/blog/launch',
      'https://example.com/privacy',
      'https://example.com/',
      'https://example.com/blog',
      'https://example.com/use-cases',
    ]
    expect(pages.sort(comparePageUrlsByDepth)).toEqual([
      'https://example.com/',
      'https://example.com/blog',
      'https://example.com/privacy',
      'https://example.com/use-cases',
      'https://example.com/blog/launch',
      'https://example.com/use-cases/education',
    ])
  })

  it('uses Context.dev HTML and sitemap discovery without crawling from Chromium when configured', async () => {
    contextMocks.configured.mockReturnValue(true)
    contextMocks.scrape.mockResolvedValue({
      html: '<html><head><title>Fallback title</title></head><body><a href="/about">About</a><a href="https://other.example/out">Other</a></body></html>',
      finalUrl: 'https://example.com/start',
      title: 'Start here',
      description: '',
    })
    contextMocks.sitemap.mockResolvedValue(['https://example.com/pricing', 'https://example.com/products/widget'])

    const discovered = await discoverSitePages('https://example.com/original')

    expect(contextMocks.scrape).toHaveBeenCalledWith('https://example.com/original')
    expect(contextMocks.sitemap).toHaveBeenCalledWith('https://example.com/start', 101)
    expect(browserMocks.openIsolatedPage).not.toHaveBeenCalled()
    expect(discovered).toEqual({
      siteUrl: 'https://example.com',
      truncated: false,
      pages: [
        { url: 'https://example.com/', title: 'Home' },
        { url: 'https://example.com/about', title: 'About' },
        { url: 'https://example.com/pricing', title: 'Pricing' },
        { url: 'https://example.com/start', title: 'Start here' },
        { url: 'https://example.com/products/widget', title: 'Widget' },
      ],
    })
  })
})

describe('webpage capture', () => {
  it('absolutizes external URLs including protocol-relative, foreign /a/, image-set, and background while optionally preserving /a/', () => {
    const input = [
      '<html><head>',
      '<base href="https://old.example/sub/">',
      '<style>',
      '@font-face { src: url("/a/font123.woff2"), url("../fonts/road.woff2"), url(data:font/woff2;base64,AA); }',
      '.hero { background: url(images/bg.webp) no-repeat, url("https://cdn.example/keep.png"); }',
      '.set { background-image: image-set("hero.png" 1x, \'hero@2x.png\' 2x); }',
      '.wset { background-image: -webkit-image-set("hero.avif" type("image/avif") 1x, url("fallback.png") 2x); }',
      '</style>',
      '</head><body>',
      '<img src="img/logo.png" data-src="/assets/lazy.webp" srcset="https://res.cloudinary.com/demo/image/upload/w_800,q_auto/sample.jpg 800w, img/small.jpg 400w, /a/retina.png 2x, data:image/png;base64,AAA 3x">',
      '<video poster="posters/intro.jpg"></video>',
      '<img src="/a/yjeTchHZti.png" alt="Hosted">',
      '<table><tr><td background="bg/cell.png"></td></tr></table>',
      '<div style="background-image:url(\'../bg/tile.png\');mask-image:url(/a/mask.svg)"></div>',
      "<div style=\"background-image: image-set('card.webp' 1x, '//cdn.example/card@2x.webp' 2x)\"></div>",
      '<a href="pricing?a=1&amp;b=2">Pricing</a>',
      '<a href="#section">Jump</a>',
      '<a href="mailto:test@example.com">Mail</a>',
      '<a href="tel:+79990000000">Call</a>',
      '<img src="//cdn.example/proto.png" alt="Proto">',
      '<img src="https://other.example/abs.png" alt="Abs">',
      '<!-- <img src="ignored.png"> -->',
      '</body></html>',
    ].join('')

    const out = absolutizeSnapshotUrls(input, 'https://rosstrah.ru/pages/home')

    expect(out).not.toMatch(/<base\b/i)
    expect(out).toContain('url("https://rosstrah.ru/a/font123.woff2")')
    expect(out).toContain('url("https://rosstrah.ru/fonts/road.woff2")')
    expect(out).toContain('url(data:font/woff2;base64,AA)')
    expect(out).toContain('url(https://rosstrah.ru/pages/images/bg.webp)')
    expect(out).toContain('url("https://cdn.example/keep.png")')
    expect(out).toContain(
      'image-set("https://rosstrah.ru/pages/hero.png" 1x, \'https://rosstrah.ru/pages/hero@2x.png\' 2x)',
    )
    expect(out).toContain(
      '-webkit-image-set("https://rosstrah.ru/pages/hero.avif" type("image/avif") 1x, url("https://rosstrah.ru/pages/fallback.png") 2x)',
    )
    expect(out).toContain('src="https://rosstrah.ru/pages/img/logo.png"')
    expect(out).toContain('data-src="https://rosstrah.ru/assets/lazy.webp"')
    expect(out).toContain(
      'srcset="https://res.cloudinary.com/demo/image/upload/w_800,q_auto/sample.jpg 800w, https://rosstrah.ru/pages/img/small.jpg 400w, https://rosstrah.ru/a/retina.png 2x, data:image/png;base64,AAA 3x"',
    )
    expect(out).toContain('poster="https://rosstrah.ru/pages/posters/intro.jpg"')
    expect(out).toContain('src="https://rosstrah.ru/a/yjeTchHZti.png"')
    expect(out).toContain('background="https://rosstrah.ru/pages/bg/cell.png"')
    expect(out).toContain("background-image:url('https://rosstrah.ru/bg/tile.png')")
    expect(out).toContain('mask-image:url(https://rosstrah.ru/a/mask.svg)')
    expect(out).toContain(
      "background-image: image-set('https://rosstrah.ru/pages/card.webp' 1x, 'https://cdn.example/card@2x.webp' 2x)",
    )
    expect(out).toContain('href="https://rosstrah.ru/pages/pricing?a=1&amp;b=2"')
    expect(out).toContain('href="#section"')
    expect(out).toContain('href="mailto:test@example.com"')
    expect(out).toContain('href="tel:+79990000000"')
    expect(out).toContain('src="https://cdn.example/proto.png"')
    expect(out).toContain('src="https://other.example/abs.png"')
    expect(out).toContain('<!-- <img src="ignored.png"> -->')

    const preserved = absolutizeSnapshotUrls(input, 'https://rosstrah.ru/pages/home', { preserveDoopAssets: true })
    expect(preserved).toContain('url("/a/font123.woff2")')
    expect(preserved).toContain('/a/retina.png 2x')
    expect(preserved).toContain('src="/a/yjeTchHZti.png"')
    expect(preserved).toContain('mask-image:url(/a/mask.svg)')
    expect(preserved).toContain('src="https://cdn.example/proto.png"')
  })

  it('uses direct Chromium for bare domains when Context.dev is not configured', async () => {
    const page = stubPage({
      snapshot: {
        sheets: [],
        title: 'Captured page',
        height: 777,
        html: '<html><head></head><body><img src="hero.png"><img src="/a/local.png"></body></html>',
      },
    })

    const imported = await importPage('example.com/pricing')

    expect(page.emulateMediaFeatures).toHaveBeenCalledWith([{ name: 'prefers-reduced-motion', value: 'reduce' }])
    expect(page.goto).toHaveBeenCalledWith('https://example.com/pricing', {
      waitUntil: 'networkidle2',
      timeout: 30_000,
    })
    expect(page.screenshot).not.toHaveBeenCalled()
    expect(imported).not.toHaveProperty('preview')
    expect(imported).toMatchObject({ title: 'Captured page', width: 1280, height: 777 })
    expect(imported.html).not.toMatch(/<base\b/i)
    expect(imported.html).toContain('src="https://example.com/hero.png"')
    expect(imported.html).toContain('src="https://example.com/a/local.png"')
    expect(imported.html).toContain('Content-Security-Policy')
    expect(importedPageSource(imported.html)).toBe('https://example.com/pricing')
    expect(browserMocks.openIsolatedPage).toHaveBeenCalledOnce()
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('measures document and body scrollHeight up to 16384px without a preview', async () => {
    const measureWith = async (docHeight: number, bodyHeight: number) => {
      const page = stubPage()
      page.evaluate.mockReset()
      page.evaluate.mockResolvedValueOnce(undefined)
      page.evaluate.mockImplementationOnce((fn: (maxHeight: number) => unknown, maxHeight: number) => {
        const stubDoc = {
          querySelectorAll: () => [],
          baseURI: 'https://example.com/tall',
          title: 'Tall page',
          documentElement: { scrollHeight: docHeight, outerHTML: '<html><head></head><body>Tall</body></html>' },
          body: { scrollHeight: bodyHeight },
        }
        const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
        Object.defineProperty(globalThis, 'document', { value: stubDoc, configurable: true })
        try {
          return fn(maxHeight)
        } finally {
          if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
          else delete (globalThis as { document?: unknown }).document
        }
      })
      return importPage('https://example.com/tall')
    }

    const tall = await measureWith(4_000, 13_510)
    expect(tall.height).toBe(13_510)
    expect(tall).not.toHaveProperty('preview')
    expect(browserMocks.openIsolatedPage).toHaveBeenCalledOnce()

    const huge = await measureWith(20_000, 500)
    expect(huge.height).toBe(16_384)
    expect(huge).not.toHaveProperty('preview')
  })

  it('preserves tall pages up to 16384px in snapshot and preview heights', async () => {
    stubPage({
      preview: {
        description: 'Long page',
        text: 'Tall content',
        pageHeight: 13_510,
      },
      snapshot: {
        sheets: [],
        title: 'Tall page',
        height: 13_510,
        html: '<html><head></head><body>Tall content</body></html>',
      },
    })
    const tall = await importPage('https://example.com/tall', { includePreview: true })
    expect(tall.height).toBe(13_510)
    expect(tall.preview?.pageHeight).toBe(13_510)

    stubPage({
      preview: {
        description: 'Huge page',
        text: 'Huge content',
        pageHeight: 20_000,
      },
      snapshot: {
        sheets: [],
        title: 'Huge page',
        height: 20_000,
        html: '<html><head></head><body>Huge content</body></html>',
      },
    })
    const huge = await importPage('https://example.com/huge', { includePreview: true })
    expect(huge.height).toBe(16_384)
    expect(huge.preview?.pageHeight).toBe(20_000)
  })

  it('uses Context.dev HTML without navigating Chromium when configured', async () => {
    contextMocks.configured.mockReturnValue(true)
    contextMocks.scrape.mockResolvedValue({
      html: '<!doctype html><html><head><base href="/assets/"></head><body>From Context</body></html>',
      finalUrl: 'https://www.example.com/redirected',
      title: 'Context title',
      description: 'Context description',
    })
    const page = stubPage({
      finalUrl: 'about:blank',
      contextPath: true,
      snapshot: {
        baseUrl: 'https://www.example.com/assets/',
        sheets: [],
        title: 'Captured page',
        height: 777,
        html: '<html><head></head><body><img src="banner.png"><img src="/a/hosted.png"></body></html>',
      },
    })

    const imported = await importPage('example.com/pricing')

    expect(contextMocks.scrape).toHaveBeenCalledWith('https://example.com/pricing')
    expect(page.goto).not.toHaveBeenCalled()
    expect(page.setJavaScriptEnabled).toHaveBeenCalledWith(false)
    expect(page.setContent).toHaveBeenCalledWith(
      expect.stringContaining('<base href="https://www.example.com/assets/">'),
      { waitUntil: 'domcontentloaded', timeout: 20_000 },
    )
    expect(imported.html).not.toMatch(/<base\b/i)
    expect(imported.html).toContain('src="https://www.example.com/assets/banner.png"')
    expect(imported.html).toContain('src="https://www.example.com/a/hosted.png"')
    expect(importedPageSource(imported.html)).toBe('https://example.com/pricing')
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('does not retry through Chromium when configured Context.dev fails', async () => {
    contextMocks.configured.mockReturnValue(true)
    contextMocks.scrape.mockRejectedValue(new Error('Context.dev unavailable'))

    await expect(importPage('https://example.com')).rejects.toThrow('Context.dev unavailable')

    expect(browserMocks.openIsolatedPage).not.toHaveBeenCalled()
  })

  const css = (body: string) => new Response(body, { headers: { 'content-type': 'text/css' } })
  const blocked = (status = 200) =>
    new Response('<html>challenge</html>', { status, headers: { 'content-type': 'text/html' } })
  const stubContextPageWithSheets = (sheets: string[], prune?: (css: string) => { css: string; html?: string }) => {
    contextMocks.configured.mockReturnValue(true)
    contextMocks.scrape.mockResolvedValue({
      html: '<!doctype html><html><head><link rel="stylesheet" href="/app.css"></head><body>From Context</body></html>',
      finalUrl: 'https://example.com/final',
      title: 'Context title',
      description: '',
    })
    return stubPage({
      finalUrl: 'about:blank',
      contextPath: true,
      snapshot: {
        sheets,
        title: 'Context title',
        height: 777,
        html: '<html><head></head><body>From Context</body></html>',
      },
      prune,
    })
  }

  it('rejects captured HTML when every external stylesheet is blocked', async () => {
    publicUrlMocks.fetchPinned.mockResolvedValue(blocked())
    const page = stubContextPageWithSheets(['https://example.com/app.css'])

    await expect(importPage('https://example.com')).rejects.toThrow('stylesheets could not be fully loaded')

    expect(publicUrlMocks.fetchPinned).toHaveBeenCalledWith(
      new URL('https://example.com/app.css'),
      expect.objectContaining({ redirect: 'manual' }),
    )
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('rejects a partial stylesheet capture instead of accepting a materially unstyled page', async () => {
    publicUrlMocks.fetchPinned
      .mockResolvedValueOnce(css('html { box-sizing: border-box }'))
      .mockResolvedValueOnce(blocked(403))
    const page = stubContextPageWithSheets(['https://example.com/reset.css', 'https://example.com/app.css'])

    await expect(importPage('https://example.com')).rejects.toThrow('stylesheets could not be fully loaded')

    expect(publicUrlMocks.fetchPinned).toHaveBeenCalledTimes(2)
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('inlines a single stylesheet that uses most of the page CSS budget', async () => {
    /* One big bundled sheet is how real sites ship CSS; a per-sheet cap below
       the page budget used to turn it away. */
    const bundled = `body { color: red } ${'/* padding */'.repeat(120_000)}`
    publicUrlMocks.fetchPinned.mockResolvedValue(css(bundled))
    const page = stubContextPageWithSheets(['https://example.com/app.css'])

    const imported = await importPage('https://example.com')

    expect(bundled.length).toBeGreaterThan(1_500_000)
    expect(imported.html).toContain('body { color: red }')
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('blames its own budget, not the site, when a declared stylesheet size exceeds it', async () => {
    publicUrlMocks.fetchPinned.mockResolvedValue(
      new Response('body { color: red }', { headers: { 'content-type': 'text/css', 'content-length': '9000000' } }),
    )
    const page = stubContextPageWithSheets(['https://example.com/app.css'])

    await expect(importPage('https://example.com')).rejects.toThrow('8 MB import limit')
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('stops reading a streamed stylesheet without content-length once it passes the budget', async () => {
    publicUrlMocks.fetchPinned.mockResolvedValue(css('x'.repeat(8_100_000)))
    const page = stubContextPageWithSheets(['https://example.com/app.css'])

    await expect(importPage('https://example.com')).rejects.toThrow('8 MB import limit')
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('charges every sheet against one page budget', async () => {
    publicUrlMocks.fetchPinned
      .mockResolvedValueOnce(css('a'.repeat(4_200_000)))
      .mockResolvedValueOnce(css('b'.repeat(4_200_000)))
    const page = stubContextPageWithSheets(['https://example.com/vendor.css', 'https://example.com/app.css'])

    await expect(importPage('https://example.com')).rejects.toThrow('8 MB import limit')
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('inlines only the CSS the page actually uses', async () => {
    publicUrlMocks.fetchPinned.mockResolvedValue(css('body { color: red } .unused { color: blue }'))
    const page = stubContextPageWithSheets(['https://example.com/app.css'], () => ({ css: 'body { color: red }' }))

    const imported = await importPage('https://example.com')

    expect(imported.html).toContain('body { color: red }')
    expect(imported.html).not.toContain('.unused')
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('ships the markup serialised in the same pass the CSS was pruned against', async () => {
    publicUrlMocks.fetchPinned.mockResolvedValue(css('body { color: red }'))
    const page = stubContextPageWithSheets(['https://example.com/app.css'], (fetched) => ({
      css: fetched,
      html: '<html><head></head><body>After page scripts ran</body></html>',
    }))

    const imported = await importPage('https://example.com')

    expect(imported.html).toContain('After page scripts ran')
    expect(imported.html).not.toContain('From Context')
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('ships the unpruned CSS when the pruning pass does not come back in time', async () => {
    vi.useFakeTimers()
    try {
      publicUrlMocks.fetchPinned.mockResolvedValue(css('body { color: red } .unused { color: blue }'))
      const page = stubContextPageWithSheets(['https://example.com/app.css'])
      page.evaluate.mockReset()
      page.evaluate.mockResolvedValueOnce({
        sheets: ['https://example.com/app.css'],
        title: 'Context title',
        height: 777,
        html: '<html><head></head><body>From Context</body></html>',
      })
      page.evaluate.mockReturnValueOnce(new Promise(() => {})) // the prune never returns

      const importing = importPage('https://example.com')
      await vi.advanceTimersByTimeAsync(PRUNE_WAIT_MS + 1)
      const imported = await importing

      expect(imported.html).toContain('.unused { color: blue }')
      expect(page.close).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects a page whose used CSS alone is over the frame limit', async () => {
    publicUrlMocks.fetchPinned.mockResolvedValue(css('body { color: red }'))
    const page = stubContextPageWithSheets(['https://example.com/app.css'], () => ({ css: 'x'.repeat(2_100_000) }))

    await expect(importPage('https://example.com')).rejects.toThrow('even after unused styles are removed')
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('does not call a small stylesheet oversized when a nested @import is dropped', async () => {
    /* app.css → mid.css → deep.css. The third level is past the supported
       import depth, so the capture is incomplete — but nothing here is big,
       and the error must not claim a size limit. */
    publicUrlMocks.fetchPinned
      .mockResolvedValueOnce(css("@import url('/mid.css');"))
      .mockResolvedValueOnce(css("@import url('/deep.css');"))
    const page = stubContextPageWithSheets(['https://example.com/app.css'])

    const capture = importPage('https://example.com')

    await expect(capture).rejects.toBeInstanceOf(Error)
    await expect(capture).rejects.toThrow('could not be fully loaded')
    await expect(capture).rejects.not.toThrow('import limit')
    expect(publicUrlMocks.fetchPinned).toHaveBeenCalledTimes(2)
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('stops fetching @imports after the first one fails', async () => {
    publicUrlMocks.fetchPinned
      .mockResolvedValueOnce(css("@import url('/a.css'); @import url('/b.css');"))
      .mockResolvedValueOnce(blocked(403))
    const page = stubContextPageWithSheets(['https://example.com/app.css'])

    await expect(importPage('https://example.com')).rejects.toThrow('could not be fully loaded')
    expect(publicUrlMocks.fetchPinned).toHaveBeenCalledTimes(2)
    expect(page.close).toHaveBeenCalledOnce()
  })

  it('inlines stylesheets that contain $ replacement patterns as written', async () => {
    const child = 'a::after { content: "$` $\' $& $$" }'
    publicUrlMocks.fetchPinned
      .mockResolvedValueOnce(css("@import url('/child.css'); body { color: red }"))
      .mockResolvedValueOnce(css(child))
    stubContextPageWithSheets(['https://example.com/app.css'])

    const imported = await importPage('https://example.com')

    expect(imported.html).toContain(`<style data-doop-import>\n${child} body { color: red }\n\n</style></head>`)
  })

  it('absolutizes foreign /a/ and image-set URLs inside fetched stylesheets', async () => {
    publicUrlMocks.fetchPinned.mockResolvedValueOnce(
      css(
        '.logo { background-image: url(/a/logo.png); } .bg { background-image: image-set("hero.webp" 1x, "//cdn.example/h2.webp" 2x); }',
      ),
    )
    stubContextPageWithSheets(['https://example.com/app.css'])

    const imported = await importPage('https://example.com')

    expect(imported.html).toContain('url(https://example.com/a/logo.png)')
    expect(imported.html).toContain('image-set("https://example.com/hero.webp" 1x, "https://cdn.example/h2.webp" 2x)')
  })

  it('returns a bounded screenshot and text preview when requested', async () => {
    const screenshot = Buffer.from('agent-preview')
    const page = stubPage({
      finalUrl: 'https://www.example.com/redirected',
      preview: {
        description: 'A real product page',
        text: 'x'.repeat(6_005),
        pageHeight: 9_000,
      },
      screenshot,
    })

    const imported = await importPage('https://example.com', { includePreview: true })

    expect(page.screenshot).toHaveBeenCalledWith({
      type: 'jpeg',
      quality: 80,
      clip: { x: 0, y: 0, width: 1280, height: 4_000 },
    })
    expect(imported.preview).toEqual({
      screenshot,
      finalUrl: 'https://www.example.com/redirected',
      description: 'A real product page',
      text: 'x'.repeat(6_000),
      textTruncated: true,
      shotCropped: true,
      pageHeight: 9_000,
    })
    expect(browserMocks.openIsolatedPage).toHaveBeenCalledTimes(2)
    expect(page.close).toHaveBeenCalledTimes(2)
    /* the capture's render slot is back before the preview asks for one, so
       a one-slot renderer cannot wait on itself */
    const [, previewOpen] = browserMocks.openIsolatedPage.mock.invocationCallOrder
    const [captureClose] = page.close.mock.invocationCallOrder
    expect(captureClose).toBeLessThan(previewOpen!)
  })

  it('hands back the preview as a Buffer that encodes to base64', async () => {
    /* Puppeteer resolves screenshots as a plain Uint8Array, whose toString
       ignores 'base64' and lists the bytes, which MCP clients refuse */
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
    stubPage({ preview: { description: '', text: 'Page', pageHeight: 700 }, screenshot: jpeg })

    const imported = await importPage('https://example.com', { includePreview: true })

    expect(Buffer.isBuffer(imported.preview?.screenshot)).toBe(true)
    expect(imported.preview?.screenshot.toString('base64')).toBe('/9j/4AAQ')
  })

  it('renders the Context.dev HTML locally for the agent preview', async () => {
    contextMocks.configured.mockReturnValue(true)
    contextMocks.scrape.mockResolvedValue({
      html: '<!doctype html><html><head></head><body>From Context</body></html>',
      finalUrl: 'https://example.com/final',
      title: 'Context title',
      description: 'Context description',
    })
    const screenshot = Buffer.from('local-preview')
    const page = stubPage({
      finalUrl: 'about:blank',
      contextPath: true,
      preview: { description: '', text: 'Rendered Context page', pageHeight: 700 },
      screenshot,
    })

    const imported = await importPage('https://example.com', { includePreview: true })

    expect(contextMocks.scrape).toHaveBeenCalledOnce()
    expect(page.goto).not.toHaveBeenCalled()
    expect(page.screenshot).toHaveBeenCalledOnce()
    expect(imported.preview).toMatchObject({
      screenshot,
      finalUrl: 'https://example.com/final',
      description: 'Context description',
      text: 'Rendered Context page',
    })
    expect(browserMocks.openIsolatedPage).toHaveBeenCalledTimes(2)
    expect(page.close).toHaveBeenCalledTimes(2)
  })

  it('returns a capture error when the acquired HTML renders no visible content', async () => {
    const page = stubPage({
      preview: { description: '', text: '', hasVisualContent: false, pageHeight: 400 },
    })

    await expect(importPage('https://example.com', { includePreview: true })).rejects.toThrow(
      'The acquired webpage rendered empty',
    )

    expect(page.screenshot).not.toHaveBeenCalled()
    expect(browserMocks.openIsolatedPage).toHaveBeenCalledTimes(2)
    expect(page.close).toHaveBeenCalledTimes(2)
  })
})

import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { findBrowserPath } from '../server/render/screenshot'
import { fixtureUrl, pagePerTest } from './browser'

describe.skipIf(!findBrowserPath())('design sync', () => {
  const pages = pagePerTest()

  async function openSync() {
    const page = await pages.open()
    await page.goto(fixtureUrl('syncCss.html'))
    await page.waitForFunction(() => 'doopSync' in window)
    const capture = async () => {
      const upload = page.waitForRequest((request) => request.url().includes('/ingest/') && request.method() === 'POST')
      await page.evaluate(() => (window as typeof window & { doopSync: { capture(): void } }).doopSync.capture())
      return JSON.parse((await upload).postData()!) as {
        html: string
        page: string
        edges: { from: string; to: string }[]
      }
    }
    return { page, capture }
  }

  it('records pushed and replaced routes without losing the browser history state', async () => {
    const { page, capture } = await openSync()
    const state = await page.evaluate(() => {
      history.pushState({ step: 1 }, '', '/settings')
      history.replaceState({ step: 2 }, '', '/billing')
      return history.state as { step: number }
    })
    expect(state).toEqual({ step: 2 })
    expect(await capture()).toMatchObject({
      page: '/billing',
      edges: [
        { from: new URL(fixtureUrl('syncCss.html')).pathname, to: '/settings' },
        { from: '/settings', to: '/billing' },
      ],
    })
  })

  it('resolves url()s against their stylesheet, so its fonts are inlined', async () => {
    const { capture } = await openSync()
    const { html } = await capture()
    expect(html).toContain('url("data:font/woff2;base64,')
    expect(html).not.toContain('nunito-sans-bold-italic.woff2')
    expect(html).toContain(`url("${fixtureUrl('raster/blue.svg')}")`)
    expect(html).toContain(`url("${fixtureUrl('raster/banner%20(1).svg')}")`)
    expect(html).toContain('content: "url(icon.svg)"')
    expect(html).toContain(`url("${fixtureUrl('raster/bare.svg')}")`)
    expect(html).toContain(`url("${fixtureUrl('raster/single.svg')}")`)
    expect(html).toContain(`url("${fixtureUrl('raster/upper.svg')}")`)
    expect(html).toContain('url(""), url("data:image/svg+xml,%3Csvg%2F%3E")')
    expect(html).toContain('url("#probe-mask")')
    expect(html).toContain(`url("${fixtureUrl('raster/q.svg')}?a\\\\b")`)
    expect(html).toContain('url("../inline.svg")')
  })

  it('keeps URLs for login pages returned with HTTP 200 and inlines fonts served as binary data', async () => {
    const page = await pages.open()
    const font = await readFile(new URL('./fixtures/fonts/nunito-sans-bold-italic.woff2', import.meta.url))
    const login = '<!doctype html><html><body>Sign in</body></html>'
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname
      if (path === '/binary.woff2') {
        void request.respond({ status: 200, contentType: 'application/octet-stream', body: font })
      } else if (path === '/no-mime.woff2') {
        void request.respond({ status: 200, body: font })
      } else if (path === '/mislabeled.woff2') {
        void request.respond({ status: 200, contentType: 'font/woff2', body: login })
      } else if (path === '/mislabeled.png') {
        void request.respond({ status: 200, contentType: 'image/png', body: login })
      } else if (path === '/commented.png' || path === '/long-comment.png') {
        const comment = path === '/commented.png' ? 'login' : 'x'.repeat(2000)
        void request.respond({ status: 200, contentType: 'image/png', body: `<!-- ${comment} -->${login}` })
      } else if (path === '/brackets.png') {
        const brackets = `<?xml version="1.0"?><!DOCTYPE svg ${'[]'.repeat(700)}`
        void request.respond({ status: 200, contentType: 'image/png', body: brackets })
      } else if (path === '/xhtml.png') {
        const xhtml = `<?xml version="1.0"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><body><svg/>Sign in</body></html>`
        void request.respond({ status: 200, contentType: 'image/png', body: xhtml })
      } else if (path === '/login.woff2' || path === '/avatar.png') {
        void request.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: login })
      } else {
        void request.continue()
      }
    })
    await page.goto(fixtureUrl('syncCss.html'))
    await page.waitForFunction(() => 'doopSync' in window)
    const upload = page.waitForRequest((request) => request.url().includes('/ingest/') && request.method() === 'POST')
    await page.evaluate(() => {
      const sheet = document.createElement('style')
      sheet.textContent = `
        @font-face { font-family: Private; src: url('/login.woff2') format('woff2'), url('/binary.woff2') format('woff2') }
        @font-face { font-family: Untyped; src: url('/no-mime.woff2') format('woff2') }
        @font-face { font-family: Mislabeled; src: url('/mislabeled.woff2') format('woff2') }`
      document.head.appendChild(sheet)
      for (const src of [
        '/avatar.png',
        '/mislabeled.png',
        '/commented.png',
        '/long-comment.png',
        '/xhtml.png',
        '/brackets.png',
        'raster/blue.svg',
      ]) {
        const image = new Image()
        image.src = src
        document.body.appendChild(image)
      }
      ;(window as unknown as { doopSync: { capture(): void } }).doopSync.capture()
    })

    const { html } = JSON.parse((await upload).postData()!) as { html: string }
    expect(html).not.toContain(Buffer.from(login).toString('base64'))
    expect(html).toContain('url("/login.woff2")')
    expect(html).toContain('url("/mislabeled.woff2")')
    for (const path of [
      '/avatar.png',
      '/mislabeled.png',
      '/commented.png',
      '/long-comment.png',
      '/xhtml.png',
      '/brackets.png',
    ]) {
      expect(html).toContain(`src="${new URL(path, page.url()).href}"`)
    }
    expect(html).not.toContain('data:image/png;base64,')
    expect(html).toContain('src="data:image/svg+xml;base64,')
    expect(html.split(`url("data:application/octet-stream;base64,${font.toString('base64')}")`)).toHaveLength(3)
  })

  it('inlines supported images served as binary data', async () => {
    const page = await pages.open()
    const svg = await readFile(new URL('./fixtures/raster/blue.svg', import.meta.url))
    const images = new Map<string, Buffer>()
    const root = svg.toString('utf8')
    const xml = '<?xml version="1.0"?>\n'
    const svgs = {
      comment: `${xml}<!-- logo -->\n<!DOCTYPE svg>\n${root}`,
      stylesheet: `${xml}<?xml-stylesheet type="text/css" href="style.css"?>\n${root}`,
      entities: `${xml}<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "svg11.dtd" [\n<!ENTITY ns "http://www.w3.org/2000/svg">\n]>\n${root}`,
      prefixed: `${xml}<svg:svg xmlns:svg="http://www.w3.org/2000/svg" width="1" height="1"/>`,
    }
    for (const [name, text] of Object.entries(svgs)) images.set(`/${name}.svg`, Buffer.from(text))
    for (const format of ['png', 'jpeg', 'gif', 'webp', 'avif'] as const) {
      images.set('/sample.' + format, await sharp(svg).toFormat(format).toBuffer())
    }
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname
      const body = images.get(path)
      if (body) void request.respond({ status: 200, contentType: 'application/octet-stream', body })
      else void request.continue()
    })
    await page.goto(fixtureUrl('syncCss.html'))
    await page.waitForFunction(() => 'doopSync' in window)
    const upload = page.waitForRequest((request) => request.url().includes('/ingest/') && request.method() === 'POST')
    await page.evaluate(
      (paths) => {
        for (const src of paths) {
          const image = new Image()
          image.src = src
          document.body.appendChild(image)
        }
        ;(window as unknown as { doopSync: { capture(): void } }).doopSync.capture()
      },
      [...images.keys()],
    )

    const { html } = JSON.parse((await upload).postData()!) as { html: string }
    for (const bytes of images.values()) {
      expect(html).toContain(`src="data:application/octet-stream;base64,${bytes.toString('base64')}"`)
    }
  })
})

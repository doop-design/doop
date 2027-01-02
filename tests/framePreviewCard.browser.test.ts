import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/render/screenshot.ts'
import { framePreviewHtml, previewOf, type CanvasPreview } from '../server/agents/chatgptApp.ts'
import type { Frame } from '../shared/types.ts'
import { pagePerTest } from './browser.ts'

const canvas = { id: 'cv1', name: 'Landing' }
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function frame(id: string, name: string): Frame {
  return { id, name, width: 1440, height: 900, updatedAt: 1, html: '<p>hi</p>' } as Frame
}

describe.skipIf(!findBrowserPath())('the frame preview card', () => {
  const pages = pagePerTest()
  let page: Page

  beforeEach(async () => {
    page = await pages.open()
  })

  /** Loads the card with `data` as its tool output; links it opens land in `window.opened`. */
  async function showCard(data: CanvasPreview): Promise<void> {
    const host = `<script>window.opened = []; window.openai = { toolOutput: ${JSON.stringify(data)}, openExternal: function (o) { window.opened.push(o.href) } }</script>`
    await page.setContent(framePreviewHtml().replace('<script>', `${host}<script>`), { waitUntil: 'load' })
    await page.waitForSelector('.open')
  }

  const opened = () => page.evaluate(() => window.opened)
  const hrefOf = (selector: string) => page.$eval(selector, (el) => el.getAttribute('data-href'))

  async function showApp(result: object, imageStatus = 200) {
    await page.setRequestInterception(true)
    page.on('request', (req) => {
      void req.respond({
        status: imageStatus,
        contentType: 'image/png',
        body: imageStatus === 200 ? Buffer.from(PIXEL, 'base64') : '',
      })
    })
    await page.evaluate(
      (html, params) => {
        window.opened = []
        const app = document.createElement('iframe')
        app.setAttribute('sandbox', 'allow-scripts')
        app.width = '500'
        app.height = '560'
        function send(message: object) {
          app.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*')
        }
        window.addEventListener('message', (event) => {
          if (event.source !== app.contentWindow) return
          const { method, id, params: request } = event.data
          if (method === 'ui/initialize') send({ id, result: { hostContext: { theme: 'dark' } } })
          if (method === 'ui/notifications/initialized') send({ method: 'ui/notifications/tool-result', params })
          if (method === 'ui/open-link') {
            window.opened.push(request.url)
            send({ id, result: {} })
          }
        })
        app.srcdoc = html
        document.body.append(app)
      },
      framePreviewHtml(),
      result,
    )
    const app = await (await page.waitForSelector('iframe'))!.contentFrame()
    await app.waitForSelector('html[data-theme="dark"]')
    return app
  }

  it('renders the text-only get_canvas result observed in Claude web and opens the right frame', async () => {
    const data = {
      ...canvas,
      frames: [
        {
          id: 'f1',
          name: 'Welcome',
          width: 390,
          height: 844,
          htmlBytes: 1979,
          image_url: 'https://doop.design/i/f1.png?scale=2',
          updatedAt: '2026-12-29T11:18:00.576Z',
        },
      ],
      pages: [{ id: 'page1', name: 'Page 1' }],
    }
    const app = await showApp({ content: [{ type: 'text', text: JSON.stringify(data) }] })
    await app.waitForFunction(() => document.querySelector('img')?.naturalWidth === 1)
    const expected = previewOf(canvas, [
      { ...frame('f1', 'Welcome'), updatedAt: Date.parse(data.frames[0]!.updatedAt) },
    ])
    expect(await app.$eval('img', (img) => img.src)).toBe(expected.frames[0]!.image_url)
    expect(await app.$eval('.meta', (el) => el.textContent)).toContain('390×844')
    await app.click('.open')
    await expect.poll(opened).toEqual([expected.frames[0]!.url])
  })

  it('keeps the restricted image URL when Claude sends the preview as text and ignores supplied links', async () => {
    const data = previewOf(canvas, [frame('f1', 'Hero')])
    const target = data.frames[0]!.url
    data.frames[0]!.url = 'https://example.org'
    data.frames[0]!.image_url += '&selfContained'
    const app = await showApp({
      content: [
        { type: 'text', text: 'Done' },
        { type: 'text', text: JSON.stringify(data) },
      ],
    })
    await app.waitForSelector('.open')
    expect(await app.$eval('.sub', (el) => el.textContent)).toContain('linked assets')
    expect(await app.$eval('img', (img) => img.src)).toBe(data.frames[0]!.image_url)
    expect(await app.$eval('.open', (el) => el.getAttribute('data-href'))).toBe(target)
  })

  it('prefers structured content to a second preview in text', async () => {
    const app = await showApp({
      structuredContent: previewOf(canvas, []),
      content: [{ type: 'text', text: JSON.stringify({ ...canvas, name: 'Wrong', frames: [] }) }],
    })
    await app.waitForSelector('.open')
    expect(await app.$eval('.title', (el) => el.textContent)).toBe(canvas.name)
  })

  it('shows the inline image if the screenshot has no frame metadata', async () => {
    const app = await showApp({ content: [{ type: 'image', mimeType: 'image/png', data: PIXEL }] })
    await app.waitForFunction(() => document.querySelector('img')?.naturalWidth === 1)
    expect(await app.$eval('img', (img) => img.src)).toBe('data:image/png;base64,' + PIXEL)
  })

  it('falls back to the screenshot and keeps the frame link when the image host is unavailable', async () => {
    const data = previewOf(canvas, [frame('f1', 'Hero')])
    const app = await showApp(
      {
        structuredContent: data,
        content: [{ type: 'image', mimeType: 'image/png', data: PIXEL }],
      },
      429,
    )
    await app.waitForFunction(() => document.querySelector('img')?.naturalWidth === 1)
    expect(await app.$eval('img', (img) => img.src)).toBe('data:image/png;base64,' + PIXEL)
    await app.click('.open')
    await expect.poll(opened).toEqual([data.frames[0]!.url])
  })

  it('counts all frames on a paged overview', async () => {
    const data = { ...previewOf(canvas, [frame('f25', 'Last screen')]), total_frames: 25 }
    const app = await showApp({ structuredContent: data })
    await app.waitForSelector('.card.more')
    expect(await app.$eval('.sub', (el) => el.textContent)).toContain('25 frames')
    expect(await app.$eval('.card.more', (el) => el.textContent)).toContain('+24 more')
  })

  it('replaces the waiting state on unusable input and accepts a later valid result', async () => {
    const app = await showApp({ content: [{ type: 'text', text: '{"id":"../bad","frames":[]}' }] })
    await app.waitForSelector('[role="status"]')
    expect(await app.$eval('.empty', (el) => el.textContent)).toContain('Preview unavailable')
    await page.evaluate(
      (data) => {
        document.querySelector('iframe')!.contentWindow!.postMessage(
          {
            jsonrpc: '2.0',
            method: 'ui/notifications/tool-result',
            params: { structuredContent: data },
          },
          '*',
        )
      },
      previewOf(canvas, []),
    )
    await app.waitForSelector('.open')
    expect(await app.$eval('.empty', (el) => el.textContent)).toContain('no frames')
  })

  it('opens a natural capture’s frame without loading a second screenshot', async () => {
    const data = previewOf(canvas, [frame('f1', 'Hero')])
    data.frames[0]!.image_url = ''
    await showCard(data)
    expect(await page.$('.shot')).toBeNull()
    expect(await page.$eval('.empty', (el) => el.textContent)).toBe('Captured during playback')
    await page.click('.open')
    expect(await opened()).toEqual([data.frames[0]!.url])
  })

  it('offers the live frame instead of retrying an expired timed capture', async () => {
    const data = previewOf(canvas, [frame('f1', 'Hero')])
    data.frames[0]!.image_url += '&capture=expired'
    await showCard(data)
    await page.waitForSelector('.shot.missing')
    expect(await page.$('.retry')).toBeNull()
    expect(await page.$eval('.shot.missing', (el) => el.textContent)).toContain('Open in Doop')
    await page.click('.shot.missing')
    expect(await opened()).toEqual([data.frames[0]!.url])
  })

  it('opens the one frame it shows, from the button and from the image', async () => {
    const data = previewOf(canvas, [frame('f1', 'Hero')])
    expect(data.frames[0]!.url).toBe(`${data.canvas.url}?frame=f1`)
    await showCard(data)

    expect(await hrefOf('.open')).toBe(data.frames[0]!.url)
    await page.click('.open')
    /* off centre: with no server the render fails, and the placeholder's Retry sits in the middle */
    await (await page.$('.card > a'))!.click({ offset: { x: 4, y: 4 } })
    expect(await opened()).toEqual([data.frames[0]!.url, data.frames[0]!.url])
    /* the button already says where it goes: no second link on the frame */
    expect(await page.$('.frame-open')).toBeNull()
  })

  it('gives each of several frames its own visible Open link and keeps the button for the canvas', async () => {
    const data = previewOf(canvas, [frame('f1', 'Hero'), frame('f2', 'Pricing'), frame('f3', 'Footer')])
    await showCard(data)

    expect(await hrefOf('.open')).toBe(data.canvas.url)
    const links = await page.$$eval('.frame-open', (els) =>
      els.map((el) => ({
        href: el.getAttribute('data-href'),
        text: el.textContent,
        shown: el.getClientRects().length > 0,
      })),
    )
    expect(links).toEqual(data.frames.map((f) => ({ href: f.url, text: 'Open', shown: true })))

    const [, pricing] = await page.$$('.frame-open')
    await pricing!.click()
    await page.click('.open')
    expect(await opened()).toEqual([`${data.canvas.url}?frame=f2`, data.canvas.url])
  })

  it('sends the frames past the ones shown to the canvas', async () => {
    const data = previewOf(
      canvas,
      Array.from({ length: 8 }, (_, i) => frame(`f${i}`, `Screen ${i}`)),
    )
    await showCard(data)

    expect(await page.$$eval('.frame-open', (els) => els.length)).toBe(6)
    expect(await hrefOf('.card.more')).toBe(data.canvas.url)
  })
})

import { describe, expect, it } from 'vitest'
import { findBrowserPath } from '../server/screenshot'
import { frameBarrier, pagePerTest } from './browser'
import { canvasFrame, openCanvasPage } from './canvasPageFixture'

describe.skipIf(!findBrowserPath())('live frame preview backgrounds', { timeout: 60_000 }, () => {
  const pages = pagePerTest()
  const frame = {
    ...canvasFrame({ id: 'coffee', name: 'Coffee', x: 0, y: 0, width: 400, height: 300 }),
    html: '<body style="background:#763b22"><h1>Coffee</h1></body>',
  }

  it('uses the opaque live frame and retires the image when the same frame becomes transparent', async () => {
    const page = await pages.open()
    await openCanvasPage(page, [frame], '?frameBackings=1')
    const backing = '[data-frame-backing]'
    const iframe = (await page.$('iframe[data-doop-frame]'))!
    await page.waitForFunction(
      (selector) => document.querySelector<HTMLElement>(selector)?.style.backgroundImage.includes('blob:'),
      {},
      backing,
    )
    expect(await page.$eval(backing, (el) => getComputedStyle(el).pointerEvents)).toBe('none')
    const center = await page.$eval(backing, async (el) => {
      const img = new Image()
      img.src = getComputedStyle(el).backgroundImage.slice(5, -2)
      await img.decode()
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0, 1, 1)
      return Array.from(ctx.getImageData(0, 0, 1, 1).data)
    })
    expect(center[0]).toBeGreaterThan(center[1]! + 30)
    await page.evaluate(
      (f) => window.canvasPageHarness.seed([{ ...f, html: '<body><p>Transparent</p></body>' }]),
      frame,
    )
    await frameBarrier(page)
    await page.waitForFunction(
      (selector) => !document.querySelector<HTMLElement>(selector)?.style.backgroundImage,
      {},
      backing,
    )
    expect(await iframe.evaluate((el) => el.isConnected)).toBe(true)
  })

  it('keeps the normal canvas free of preview work without the opt-in', async () => {
    const page = await pages.open()
    await openCanvasPage(page, [frame])
    await frameBarrier(page)
    expect(await page.$('[data-frame-backing]')).toBeNull()
  })
})

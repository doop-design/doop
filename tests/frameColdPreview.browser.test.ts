import { describe, expect, it } from 'vitest'
import { findBrowserPath } from '../server/screenshot'
import { fixtureUrl, pagePerTest } from './browser'
import { canvasFrame, prepareCanvasPage } from './canvasPageFixture'

describe.skipIf(!findBrowserPath())('loading artboards into the zoom preview', () => {
  const pages = pagePerTest()

  it('keeps the bootstrap paper hidden until the first bitmap decodes', async () => {
    const page = await pages.open()
    await prepareCanvasPage(page)
    await page.setViewport({ width: 1400, height: 900 })
    await page.goto(fixtureUrl('canvasPage.html?motionPreview'))
    await page.waitForFunction(() => window.canvasPageHarness && document.querySelector('.stage'))
    const board = canvasFrame({ id: 'dark', name: 'Dark', x: 0, y: 0, width: 300, height: 180 })
    board.html = '<body style="background:rgb(20,60,30)">Short content</body>'
    await page.evaluate((board) => {
      const decode = HTMLImageElement.prototype.decode
      HTMLImageElement.prototype.decode = async function () {
        await decode.call(this)
        if (!this.src.startsWith('blob:')) return
        HTMLImageElement.prototype.decode = decode
        document.documentElement.dataset.decoding = ''
        await new Promise<void>((resolve) => window.addEventListener('finish-decode', () => resolve(), { once: true }))
      }
      window.canvasPageHarness.seed([board])
    }, board)
    await page.waitForSelector('[data-decoding]')
    const before = await page.$eval('[data-frame-surface]', (el) => ({
      paper: getComputedStyle(el, '::before').opacity,
      background: getComputedStyle(el).backgroundColor,
    }))
    expect(before).toEqual({ paper: '0', background: 'rgb(20, 60, 30)' })
    await page.evaluate(() => window.dispatchEvent(new Event('finish-decode')))
    await page.waitForSelector('[data-frame-surface]:not([data-preview-starting]) [data-wheel-preview]')
  }, 30_000)
  it('retains the overview bitmap until the zoomed-in replacement has decoded', async () => {
    const page = await pages.open()
    await prepareCanvasPage(page)
    await page.setViewport({ width: 1400, height: 900, deviceScaleFactor: 1 })
    await page.goto(fixtureUrl('canvasPage.html?motionPreview'))
    await page.waitForFunction(() => window.canvasPageHarness && document.querySelector('.stage'))
    const board = canvasFrame({ id: 'near', name: 'Near', x: 0, y: 0, width: 600, height: 400 })
    board.html = '<body style="background:#143c1e">Near</body>'
    await page.evaluate((a) => window.canvasPageHarness.seed([a, { ...a, id: 'far', name: 'Far', x: 8000 }]), board)
    const selector = '[data-wheel-preview] > iframe[title="Near"]'
    await page.waitForSelector(selector)
    const first = await page.$eval(selector, (el) => (el as HTMLIFrameElement).style.backgroundImage)
    await page.evaluate(async () => {
      const decode = HTMLImageElement.prototype.decode
      HTMLImageElement.prototype.decode = async function () {
        await decode.call(this)
        if (!this.src.startsWith('blob:') || this.naturalWidth <= 600) return
        document.documentElement.dataset.refining = ''
        await new Promise<void>((resolve) =>
          window.addEventListener('finish-refinement', () => resolve(), { once: true }),
        )
        HTMLImageElement.prototype.decode = decode
      }
      const stage = document.querySelector('.stage')!
      const rect = document
        .querySelector('iframe[title="Near"]')!
        .closest('[data-frame-surface]')!
        .getBoundingClientRect()
      for (let i = 0; i < 40; i++) {
        stage.dispatchEvent(
          new WheelEvent('wheel', {
            ctrlKey: true,
            deltaY: -100,
            clientX: rect.x + rect.width / 2,
            clientY: rect.y + rect.height / 2,
            cancelable: true,
          }),
        )
        await new Promise(requestAnimationFrame)
      }
    })
    await page.waitForSelector('[data-refining]', { timeout: 10000 })
    expect(await page.$eval(selector, (el) => (el as HTMLIFrameElement).style.backgroundImage)).toBe(first)
    await page.evaluate(() => window.dispatchEvent(new Event('finish-refinement')))
    await page.waitForFunction(
      (sel, old) => document.querySelector<HTMLIFrameElement>(sel)?.style.backgroundImage !== old,
      {},
      selector,
      first,
    )
    expect(await page.$eval(selector, (el) => (el as HTMLIFrameElement).style.backgroundImage)).toContain('blob:')
  }, 30_000)
  it('reveals the live document when its HTML acknowledgement is lost', async () => {
    const page = await pages.open()
    await prepareCanvasPage(page)
    await page.goto(fixtureUrl('canvasPage.html?motionPreview'))
    await page.waitForFunction(() => window.canvasPageHarness && document.querySelector('.stage'))
    const board = canvasFrame({ id: 'late', name: 'Late', x: 0, y: 0, width: 300, height: 180 })
    board.html = '<body style="background:#143c1e">Ready</body>'
    await page.evaluate((board) => {
      window.addEventListener(
        'message',
        (event) => {
          if (event.data?.type === 'doop:html-result') {
            event.stopImmediatePropagation()
            document.documentElement.dataset.droppedReply = ''
          }
        },
        true,
      )
      window.canvasPageHarness.seed([board])
    }, board)
    await page.waitForSelector('[data-dropped-reply]')
    await page.waitForFunction(
      () => {
        const wrapper = document.querySelector('iframe[title="Late"]')?.parentElement
        return wrapper && getComputedStyle(wrapper).opacity === '1'
      },
      { timeout: 6000 },
    )
  }, 30000)
})

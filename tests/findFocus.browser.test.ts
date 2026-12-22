import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { pagePerTest } from './browser'
import { canvasFrame, prepareCanvasPage, showCanvasPage } from './canvasPageFixture'

/* a ⌘F result brings its match to the middle of the open canvas at 100%, not its whole frame into view */
describe.skipIf(!findBrowserPath())('picking a find result', () => {
  const pages = pagePerTest()
  let page: Page
  const html = '<body style="margin:0"><p style="margin:0;position:absolute;left:900px;top:3000px">needle</p></body>'
  const box = { y: 0, width: 1440, height: 4000 }
  beforeEach(async () => {
    page = await pages.open()
    await page.setViewport({ width: 1600, height: 1000 })
    await prepareCanvasPage(page)
    await showCanvasPage(page, [
      { ...canvasFrame({ ...box, id: 'plain', name: 'Plain', x: 0 }), html },
      { ...canvasFrame({ ...box, id: 'turned', name: 'Turned', x: 6000 }), html, rotation: 90 },
    ])
    await page.waitForSelector('iframe[title="Turned"]')
  })

  /** the frame's box on screen once the glide has ended */
  async function landed(name: string) {
    await new Promise((r) => setTimeout(r, 1500))
    return page.$eval(`iframe[title="${name}"]`, (el) => {
      const { width, left, top } = el.getBoundingClientRect()
      return { width, left, top }
    })
  }

  it('lands on the match at 100%, in a plain frame and a turned one', async () => {
    await page.keyboard.down('Meta')
    await page.keyboard.press('KeyF')
    await page.keyboard.up('Meta')
    await page.waitForSelector('[role="search"] input')
    await page.type('[role="search"] input', 'needle')
    await page.waitForFunction(() => document.querySelectorAll('[role="search"] li button').length === 2)
    const results = await page.$$('[role="search"] li button')

    await results[0]!.click()
    const plain = await landed('Plain')
    expect(plain.width).toBeCloseTo(1440, 0)
    /* the panels take from the sides, so the middle across is only near the window's */
    expect(Math.abs(plain.left + 920 - 800)).toBeLessThan(250)
    expect(Math.abs(plain.top + 3010 - 500)).toBeLessThan(100)

    await results[1]!.click()
    const turned = await landed('Turned')
    /* a quarter turn clockwise puts the design's (x, y) at (height - y, x) */
    expect(turned.width).toBeCloseTo(4000, 0)
    expect(Math.abs(turned.left + 4000 - 3010 - 800)).toBeLessThan(250)
    expect(Math.abs(turned.top + 920 - 500)).toBeLessThan(100)
  })
})

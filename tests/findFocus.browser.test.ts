import { describe, expect, it, vi } from 'vitest'
import type { Page } from 'puppeteer-core'
import type { Frame } from '../shared/types'
import { findBrowserPath } from '../server/screenshot'
import { editingFrame, pagePerTest } from './browser'
import { canvasFrame, prepareCanvasPage, showCanvasPage } from './canvasPageFixture'

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/* a ⌘F result brings its match to the middle of the open canvas at 100%, not its whole frame into view */
describe.skipIf(!findBrowserPath())('picking a find result', () => {
  const pages = pagePerTest()
  const box = { y: 0, width: 1440, height: 4000 }
  const at = (left: number, top: number) => `margin:0;position:absolute;left:${left}px;top:${top}px`
  const needle = `<p style="${at(900, 3000)}">needle</p>`
  const frame = (id: string, body: string, more: Partial<Frame> = {}): Frame => ({
    ...canvasFrame({ ...box, id, name: id, x: 0 }),
    html: `<body style="margin:0">${body}</body>`,
    ...more,
  })

  /** the canvas open on `frames` with find on "needle", and its results; `before` acts on the canvas first */
  async function find(frames: Frame[], results: number, before?: (page: Page) => Promise<void>): Promise<Page> {
    const page = await pages.open()
    await page.setViewport({ width: 1600, height: 1000 })
    await prepareCanvasPage(page)
    await showCanvasPage(page, frames)
    for (const { name } of frames) await page.waitForSelector(`iframe[title="${name}"]`)
    await before?.(page)
    await page.keyboard.down('Meta')
    await page.keyboard.press('KeyF')
    await page.keyboard.up('Meta')
    await page.waitForSelector('[role="search"] input')
    await page.type('[role="search"] input', 'needle')
    await page.waitForFunction((n) => document.querySelectorAll('[data-find-row="text"]').length === n, {}, results)
    return page
  }

  async function openReplace(page: Page) {
    await page.keyboard.down('Meta')
    await page.keyboard.down('Alt')
    await page.keyboard.press('KeyF')
    await page.keyboard.up('Alt')
    await page.keyboard.up('Meta')
    await page.waitForSelector('input[aria-label="Replace with"]')
  }

  /** the frame's box on screen once the glide to the n-th result has ended */
  async function pick(page: Page, n: number, name: string) {
    await (await page.$$('[data-find-row="text"]'))[n]!.click()
    await pause(1500)
    return page.$eval(`iframe[title="${name}"]`, (el) => {
      const { width, left, top } = el.getBoundingClientRect()
      return { width, left, top }
    })
  }

  it('lands on the match at 100%, in a plain frame and a turned one', async () => {
    const page = await find([frame('plain', needle), frame('turned', needle, { x: 6000, rotation: 90 })], 2)
    const plain = await pick(page, 0, 'plain')
    expect(plain.width).toBeCloseTo(1440, 0)
    /* the panels take from the sides, so the middle across is only near the window's */
    expect(Math.abs(plain.left + 920 - 800)).toBeLessThan(250)
    expect(Math.abs(plain.top + 3010 - 500)).toBeLessThan(100)

    const turned = await pick(page, 1, 'turned')
    /* a quarter turn clockwise puts the design's (x, y) at (height - y, x) */
    expect(turned.width).toBeCloseTo(4000, 0)
    expect(Math.abs(turned.left + 4000 - 3010 - 800)).toBeLessThan(250)
    expect(Math.abs(turned.top + 920 - 500)).toBeLessThan(100)
  })

  it('lands on the saved match when a script adds the same text ahead of it', async () => {
    const script = `<script>document.body.insertAdjacentHTML('afterbegin', '<p style="${at(100, 200)}">needle</p>')</script>`
    const page = await find([frame('scripted', needle + script)], 1)
    /* both are lit, so the added one is there */
    await page.waitForFunction(() => document.querySelectorAll('[data-find-frame="scripted"] rect').length === 2)
    const scripted = await pick(page, 0, 'scripted')
    expect(scripted.width).toBeCloseTo(1440, 0)
    expect(Math.abs(scripted.top + 3010 - 500)).toBeLessThan(100)
  })

  it('lands on the match after text ahead of it was edited in the frame', async () => {
    const heading = '<h1 style="margin:0;font:200px/2 Arial">Big sale</h1>'
    const page = await find([frame('edited', heading + needle)], 1, async (page) => {
      const doc = await (await page.$('iframe[title="edited"]'))!.contentFrame()
      await doc.waitForSelector('h1')
      const shown = (await (await page.$('iframe[title="edited"]'))!.boundingBox())!
      const zoom = shown.width / box.width
      await page.mouse.click(shown.x + 200 * zoom, shown.y + 200 * zoom, { count: 2 })
      await editingFrame(page, 'edited')
      /* Enter splits the heading's one text in two */
      await page.keyboard.type('Big')
      await page.keyboard.press('Enter')
      await page.keyboard.type('sale')
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => /Big<.*sale</.test(window.canvasPageHarness.frameHtml('edited')))
    })
    const edited = await pick(page, 0, 'edited')
    expect(edited.width).toBeCloseTo(1440, 0)
    expect(Math.abs(edited.top + 3010 - 500)).toBeLessThan(100)
  })

  it('shows the whole frame for a match that is clipped or below its edge', async () => {
    const clipped = `<div style="${at(0, 0)};width:300px;height:100px;overflow:hidden"><p style="margin:400px 0">needle</p></div>`
    const below = `<p style="${at(900, 5000)}">needle</p>`
    const page = await find([frame('clipped', clipped), frame('below', below, { x: 6000 })], 2)
    for (const [n, name] of ['clipped', 'below'].entries()) {
      const { width, top } = await pick(page, n, name)
      expect(width).toBeLessThan(500)
      expect(top).toBeGreaterThanOrEqual(0)
    }
  })

  it('lands on the next match once a replacement has reached the frame', async () => {
    const page = await find([frame('replaced', `<p style="${at(900, 200)}">needle needle</p>${needle}`)], 3)
    await openReplace(page)
    /* the words put in shift what is left of their own text */
    await page.type('input[aria-label="Replace with"]', 'a much longer thing')
    await page.keyboard.press('Enter')
    await pause(1500)
    const frameTop = () => page.$eval('iframe[title="replaced"]', (el) => el.getBoundingClientRect().top)
    for (const [left, top] of [
      [2, 210],
      [1, 3010],
    ] as const) {
      await page.keyboard.press('Enter')
      await page.waitForFunction((n) => document.querySelectorAll('[data-find-row="text"]').length === n, {}, left)
      await pause(1500)
      expect(Math.abs((await frameTop()) + top - 500)).toBeLessThan(100)
    }
  })

  it('lands on text whose element has no box of its own, and past the first 64K characters of one text', async () => {
    const contents = `<div style="${at(900, 3000)}"><span style="display:contents">needle</span></div>`
    const long = `<p style="margin:0;height:0;overflow:hidden">${'word '.repeat(14_000)}needle</p>`
    const page = await find([frame('contents', contents + long)], 2)
    const { width, top } = await pick(page, 0, 'contents')
    expect(width).toBeCloseTo(1440, 0)
    expect(Math.abs(top + 3010 - 500)).toBeLessThan(100)
  })

  it('leaves nothing over the canvas or in the frames once the UI is hidden or Find is closed', async () => {
    const page = await find([frame('clean', needle + '<p>needle</p>')], 2)
    const doc = await (await page.$('iframe[title="clean"]'))!.contentFrame()
    const lit = () => doc.evaluate(() => CSS.highlights.size)
    await page.waitForSelector('[data-find-frame="clean"] rect')
    expect(await lit()).toBe(1)
    const hideUi = async () => {
      /* a field keeps ⌘. to itself */
      await page.evaluate(() => (document.activeElement as HTMLElement).blur())
      await page.keyboard.down('Meta')
      await page.keyboard.press('Period')
      await page.keyboard.up('Meta')
    }
    await hideUi()
    await page.waitForFunction(() => !document.querySelector('[data-find-frame="clean"]'))
    await vi.waitFor(async () => expect(await lit()).toBe(0))
    await hideUi()
    await page.waitForSelector('[data-find-frame="clean"] rect')

    /* the step after a replacement waits for the frame, and Find closes meanwhile */
    await openReplace(page)
    await page.type('input[aria-label="Replace with"]', 'pin')
    await page.keyboard.press('Enter')
    await pause(1500)
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await pause(600)
    expect(await page.$('[data-find-frame="clean"]')).toBeNull()
    expect(await lit()).toBe(0)
  })

  it('marks whole words alone when asked, and keeps the frame of a layer it is on lit', async () => {
    const page = await find([frame('words', '<div id="needle"><p style="margin:0">needle needles</p></div>')], 2)
    const boxes = () =>
      page.$$eval('[data-find-frame="words"] rect', (els) => els.map((el) => el.getAttribute('width')))
    await page.waitForFunction(() => document.querySelectorAll('[data-find-frame="words"] rect').length === 2)
    /* the box is listed too, by its id */
    await page.click('[data-find-row="layer"]')
    await page.waitForFunction(() => document.querySelectorAll('[data-find-frame="words"] rect').length === 3)
    expect((await boxes())[0]).toBe(String(box.width))
    await page.click('button[aria-label="Find options"]')
    await page.waitForSelector('[role="menuitemcheckbox"]')
    await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')]
        .find((el) => el.textContent === 'Whole words')!
        .click(),
    )
    await page.waitForFunction(() => document.querySelectorAll('[data-find-frame="words"] rect').length === 1)
    expect(Number((await boxes())[0])).toBeLessThan(200)
  })

  it('moves the cut-out with the match when its frame is resized', async () => {
    const page = await find([frame('sized', '<p style="margin:0;text-align:right">needle</p>')], 1)
    const right = () =>
      page.$eval(
        '[data-find-frame="sized"] rect',
        (el) => Number(el.getAttribute('x')) + Number(el.getAttribute('width')),
      )
    await page.waitForSelector('[data-find-frame="sized"] rect')
    expect(await right()).toBeCloseTo(1442, 0)
    await page.evaluate(() => window.canvasPageHarness.patchFrame('sized', { width: 800 }))
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-find-frame="sized"] rect')
      return !!el && Math.abs(Number(el.getAttribute('x')) + Number(el.getAttribute('width')) - 802) < 1
    })
  })
})

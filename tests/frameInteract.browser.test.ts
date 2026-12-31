import { beforeEach, describe, expect, it } from 'vitest'
import type { ElementHandle, Page, Frame as PuppeteerFrame } from 'puppeteer-core'
import { findBrowserPath } from '../server/render/screenshot'
import { pagePerTest } from './browser'
import { canvasFrame, openCanvasPage, pageOpened } from './canvasPageFixture'

const HTML = `<!doctype html>
<html>
<head>
<style>
  * { margin: 0; box-sizing: border-box; }
  body { font-family: sans-serif; }
  #btn { width: 160px; height: 50px; }
  #box { width: 40px; height: 40px; background-color: rgb(0, 0, 255); transition: width 60ms linear, background-color 60ms linear; }
  #box:hover { background-color: rgb(255, 0, 0); }
  #box.on { width: 200px; }
  #go { width: 160px; height: 50px; }
</style>
</head>
<body>
  <button id="btn">Tap</button>
  <span id="count">0</span>
  <input id="name" />
  <div id="box"></div>
  <a id="link" href="/now-playing/Reproductor.html">Broken link</a>
  <button id="go" data-doop-on="click" data-doop-action="navigate:two">Next</button>
  <div style="height: 900px"></div>
  <script>
    const count = document.getElementById('count')
    document.getElementById('btn').addEventListener('click', () => {
      count.textContent = String(Number(count.textContent) + 1)
      document.getElementById('box').classList.add('on')
    })
  </script>
</body>
</html>`

const SECOND = `<!doctype html><html><head><style>* { margin: 0; }</style></head><body><p id="second">Second screen</p></body></html>`

const FRAME_WIDTH = 390
const FRAME_HEIGHT = 300

describe.skipIf(!findBrowserPath())('in-place frame interaction', { timeout: 30_000 }, () => {
  const pages = pagePerTest()
  let page: Page

  beforeEach(async () => {
    page = await pages.open()
    await page.setViewport({ width: 1200, height: 800 })
  })

  async function open() {
    await openCanvasPage(page, [
      {
        ...canvasFrame({ id: 'one', name: 'one', x: 0, y: 0, width: FRAME_WIDTH, height: FRAME_HEIGHT }),
        html: HTML,
      },
      {
        ...canvasFrame({ id: 'two', name: 'two', x: 520, y: 0, width: FRAME_WIDTH, height: FRAME_HEIGHT }),
        html: SECOND,
      },
    ])
    await page.waitForSelector('iframe[title="one"]')
  }

  async function iframe(title: string): Promise<ElementHandle<Element>> {
    const handle = await page.waitForSelector(`iframe[title="${title}"]`)
    if (!handle) throw new Error(`no iframe ${title}`)
    return handle
  }

  async function content(title: string): Promise<PuppeteerFrame> {
    for (let attempt = 0; attempt < 50; attempt++) {
      const frame = await (await iframe(title)).contentFrame()
      if (frame && (await frame.$('#btn, #second').catch(() => null))) return frame
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error(`frame ${title} never rendered`)
  }

  /** viewport coordinates of the centre of an element inside a frame */
  async function pointOf(title: string, selector: string) {
    const handle = await iframe(title)
    const outer = await handle.boundingBox()
    const frame = await content(title)
    const box = await frame.$eval(selector, (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    })
    if (!outer) throw new Error('frame has no box')
    const scale = outer.width / FRAME_WIDTH
    return {
      x: outer.x + (box.x + box.width / 2) * scale,
      y: outer.y + (box.y + box.height / 2) * scale,
    }
  }

  async function selectFrame(title: string) {
    const outer = await (await iframe(title)).boundingBox()
    if (!outer) throw new Error('frame has no box')
    const scale = outer.width / FRAME_WIDTH
    await page.mouse.click(outer.x + (FRAME_WIDTH - 10) * scale, outer.y + (FRAME_HEIGHT - 10) * scale)
  }

  async function startInteracting(title: string) {
    await page.waitForSelector('[data-frame-interact-toggle]')
    await page.click('[data-frame-interact-toggle]')
    await page.waitForFunction((id) => window.canvasPageHarness.interacting() === id, {}, title)
  }

  it('lets the live document take clicks, typing and scrolling, and leaves with Escape', async () => {
    await open()
    const handle = await iframe('one')
    await selectFrame('one')

    /* the rail sits beside the frame, outside its box */
    const frameBox = await handle.boundingBox()
    const railLeft = await page.$eval('[data-frame-interact-toggle]', (el) => el.getBoundingClientRect().left)
    expect(railLeft).toBeGreaterThanOrEqual((frameBox?.x ?? 0) + (frameBox?.width ?? 0))
    await startInteracting('one')

    const contentFrame = await content('one')

    /* a real pointer click lands in the document: inline scripts and transitions run */
    const btn = await pointOf('one', '#btn')
    await page.mouse.click(btn.x, btn.y)
    await contentFrame.waitForFunction(() => document.getElementById('count')?.textContent === '1')
    await contentFrame.waitForFunction(() => getComputedStyle(document.getElementById('box')!).width === '200px')

    /* CSS :hover responds to the pointer */
    const box = await pointOf('one', '#box')
    await page.mouse.move(box.x, box.y)
    await contentFrame.waitForFunction(
      () => getComputedStyle(document.getElementById('box')!).backgroundColor === 'rgb(255, 0, 0)',
    )

    /* typing goes into the design's input, not the canvas tools */
    const input = await pointOf('one', '#name')
    await page.mouse.click(input.x, input.y)
    await page.keyboard.type('hola')
    await contentFrame.waitForFunction(() => (document.getElementById('name') as HTMLInputElement).value === 'hola')
    expect(await page.evaluate(() => window.canvasPageHarness.tool())).toBe('select')

    /* a design's relative link never navigates the frame to a parent-origin route */
    const link = await pointOf('one', '#link')
    await page.mouse.click(link.x, link.y)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(await contentFrame.evaluate(() => window.location.pathname)).not.toContain('/now-playing')
    expect(await page.evaluate(() => window.canvasPageHarness.interacting())).toBe('one')

    /* the wheel scrolls the frame's document, not the canvas camera */
    const before = await handle.boundingBox()
    await page.mouse.move(box.x, box.y)
    await page.mouse.wheel({ deltaY: 260 })
    await contentFrame.waitForFunction(() => (document.scrollingElement?.scrollTop ?? 0) > 0)
    const after = await handle.boundingBox()
    expect(after?.x).toBe(before?.x)
    expect(after?.y).toBe(before?.y)

    /* Escape inside the document leaves interaction mode */
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => window.canvasPageHarness.interacting() === null)
    expect(await page.$eval('[data-frame-interact-toggle]', (el) => el.getAttribute('aria-pressed'))).toBeNull()
  })

  it('runs prototype interactions in place and follows them to the target frame', async () => {
    await open()
    await content('one')
    await content('two')
    await selectFrame('one')
    await startInteracting('one')

    /* the runtime switches its prototype triggers on a moment after the toggle */
    let moved = false
    for (let attempt = 0; attempt < 30 && !moved; attempt++) {
      const go = await pointOf('one', '#go')
      await page.mouse.click(go.x, go.y)
      moved = await page
        .waitForFunction(() => window.canvasPageHarness.interacting() === 'two', { timeout: 500 })
        .then(() => true)
        .catch(() => false)
    }
    expect(moved).toBe(true)

    /* interaction now belongs to the target frame, whose rail is pressed */
    await page.waitForFunction(() => !!document.querySelector('[data-frame-interact-toggle][aria-pressed="true"]'))
    await pageOpened(page)

    /* Escape there leaves the mode */
    const point = await pointOf('two', '#second')
    await page.mouse.click(point.x, point.y)
    await page.waitForFunction(() => document.activeElement === document.querySelector('iframe[title="two"]'))
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => window.canvasPageHarness.interacting() === null)
  })
})

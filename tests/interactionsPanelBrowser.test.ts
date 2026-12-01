import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { fixtureUrl, pagePerTest } from './browser'
import type { Frame } from '../shared/types'

/* the part of tests/fixtures/elementPanel.html's harness this suite drives */
type Harness = {
  commentPositionStore: { getState(): { upsertFrame(frame: Frame): void } }
  elementPanelHarness: {
    seed: (frame: Frame | Frame[]) => void
    select: (selector: string) => void
    undo: () => Promise<void>
  }
}

/* The Prototype tab of the element panel writes interactions into the frame
   HTML through the ordinary save path, one undo step per change. */
describe.skipIf(!findBrowserPath())('interactions panel', { timeout: 30_000 }, () => {
  const pages = pagePerTest()
  let page: Page
  let patches: number
  let saved: Frame

  beforeEach(async () => {
    patches = 0
    page = await pages.open()
    page.setDefaultTimeout(8_000)
    await page.setViewport({ width: 1000, height: 800 })
    await page.setRequestInterception(true)
    page.on('request', async (request) => {
      if (new URL(request.url()).pathname === '/api/frames/f' && request.method() === 'PATCH') {
        patches++
        saved = { ...saved, ...JSON.parse(request.postData()!) }
        await request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(saved) })
      } else await request.continue()
    })
    await page.goto(fixtureUrl('elementPanel.html'))
    await page.waitForFunction(() => !!(window as unknown as Harness).elementPanelHarness)
    saved = {
      id: 'f',
      canvasId: 'c',
      name: 'Screen',
      x: 40,
      y: 60,
      width: 500,
      height: 400,
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'Tester',
      html: '<!doctype html><html><head></head><body><button id="cta">Continue</button></body></html>',
    }
    await page.evaluate((frame) => (window as unknown as Harness).elementPanelHarness.seed(frame), saved)
    const iframe = (await (await page.waitForSelector('iframe'))!.contentFrame())!
    await iframe.waitForSelector('#cta')
    await page.evaluate(() => (window as unknown as Harness).elementPanelHarness.select('#cta'))
  }, 60_000)

  it('saves a dropdown position, resets it to center and restores it on undo', async () => {
    await page.evaluate((frame) => {
      const panel = (window as unknown as Harness).elementPanelHarness
      panel.seed([frame, { ...frame, id: 'menu', name: 'Menu' }])
      panel.select('#cta')
    }, saved)
    await page.locator('[role="tab"]::-p-text(Prototype)').click()
    await page.locator('button[aria-label="Add interaction"]').click()
    await page.select('select[aria-label="Action 1"]', 'overlay')
    const position = 'select[aria-label="Overlay position 1"]'
    await page.select(position, 'custom')
    const y = 'input[aria-label="Overlay Y 1"]'
    await page.locator(y).fill('60')
    await page.keyboard.press('Enter')
    await expect.poll(() => saved.html).toContain('data-doop-overlay-y="60"')
    await page.select(position, 'center')
    await expect.poll(() => saved.html).not.toContain('data-doop-overlay-')
    await page.evaluate(() => (window as unknown as Harness).elementPanelHarness.undo())
    await expect.poll(() => saved.html).toContain('data-doop-overlay-y="60"')
    expect(await page.$eval(y, (input) => (input as HTMLInputElement).value)).toBe('60')
  })

  it('commits a coordinate drag once and discards a cancelled drag', async () => {
    saved.html =
      '<button id="cta" data-doop-on="click" data-doop-action="overlay:menu" data-doop-overlay-x="12" data-doop-overlay-y="30">More</button>'
    await page.evaluate((frame) => {
      const panel = (window as unknown as Harness).elementPanelHarness
      panel.seed(frame)
      panel.select('#cta')
    }, saved)
    await page.locator('[role="tab"]::-p-text(Prototype)').click()
    const handle = await page.waitForSelector('label:has(input[aria-label="Overlay X 1"]) [data-scrub]')
    const box = (await handle!.boundingBox())!
    async function drag() {
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 24, y, { steps: 4 })
    }
    const value = () => page.$eval('input[aria-label="Overlay X 1"]', (el) => (el as HTMLInputElement).value)
    await drag()
    expect(await value()).toBe('36')
    expect(patches).toBe(0)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    expect(await value()).toBe('12')
    expect(patches).toBe(0)
    await drag()
    await page.mouse.up()
    await expect.poll(() => saved.html).toContain('data-doop-overlay-x="36"')
    expect(patches).toBe(1)
    await page.evaluate(() => (window as unknown as Harness).elementPanelHarness.undo())
    await expect.poll(() => saved.html).toContain('data-doop-overlay-x="12"')
    // A collaborator edits the same interaction while the next drag is in flight.
    const writes = patches
    await drag()
    const remote = { ...saved, html: saved.html.replace('data-doop-overlay-y="30"', 'data-doop-overlay-y="45"') }
    await page.evaluate(
      (frame) => (window as unknown as Harness).commentPositionStore.getState().upsertFrame(frame),
      remote,
    )
    await page.mouse.up()
    expect(await value()).toBe('12')
    expect(patches).toBe(writes)
  })

  it('adds, edits, undoes and removes an interaction', async () => {
    const tab = await page.waitForSelector('[role="tab"]::-p-text(Prototype)')
    await tab!.click()
    await page.locator('button[aria-label="Add interaction"]').click()
    await page.waitForFunction(() => !!document.querySelector('select[aria-label="Trigger 1"]'))
    expect(saved.html).toContain('data-doop-on="click"')
    expect(saved.html).toContain('data-doop-action="back"')

    await page.select('select[aria-label="Trigger 1"]', 'key')
    await page.waitForFunction(() => !!document.querySelector('input[aria-label="Key 1"]'))
    expect(saved.html).toContain('data-doop-on="key:ArrowRight"')

    await page.evaluate(() => (window as unknown as Harness).elementPanelHarness.undo())
    await page.waitForFunction(() => !document.querySelector('input[aria-label="Key 1"]'))
    expect(saved.html).toContain('data-doop-on="click"')

    await page.locator('button[aria-label="Remove interaction 1"]').click()
    await page.waitForFunction(() => !document.querySelector('select[aria-label="Trigger 1"]'))
    expect(saved.html).not.toContain('data-doop-')
  })
})

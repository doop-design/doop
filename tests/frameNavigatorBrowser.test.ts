import { describe, expect, it } from 'vitest'
import { findBrowserPath } from '../server/screenshot'
import { pagePerTest } from './browser'
import { canvasFrame, openCanvasPage } from './canvasPageFixture'

const cover = canvasFrame({ id: 'cover', name: 'Cover', x: 0, y: 0, width: 840, height: 480 })
const detail = { ...cover, id: 'detail', name: 'Detail', x: 6000, pageId: 'b', locked: true }
const frames = [
  cover,
  { ...cover, id: 'hidden', hidden: true },
  detail,
  { ...cover, id: 'unloaded-shape', pageId: 'b', canvasElement: true, html: '' },
  { ...cover, id: 'shape', html: '<body data-doop-canvas-element="true"></body>' },
]
const canvasPages = [
  { id: 'a', name: 'Concepts' },
  { id: 'b', name: 'Delivery' },
]

describe.skipIf(!findBrowserPath())('Frames navigator', () => {
  const browser = pagePerTest()

  it('browses and fits a locked frame across pages without deleting the previous selection', async () => {
    const page = await browser.open()
    await page.setViewport({ width: 1440, height: 900 })
    await openCanvasPage(page, frames, '', { pages: canvasPages, role: 'edit' })
    await page.click('[role="tab"][title="Frames"]')
    const nav = '[role="navigation"][aria-label="Frames"]'
    expect(await page.$$eval(nav + ' button', (buttons) => buttons.map((b) => b.getAttribute('title')))).toEqual([
      'Cover',
      'Detail',
    ])
    const deletions: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'DELETE') deletions.push(request.url())
    })
    await page.click(nav + ' button[title="Cover"]')
    await page.focus(nav + ' button[title="Detail"]')
    await page.keyboard.down('Alt')
    await page.keyboard.press('Backspace')
    await page.keyboard.up('Alt')
    await page.type('input[placeholder="Search frames"]', 'dEt')
    const target = nav + ' button[title="Detail"]'
    expect(await page.$$(nav + ' button')).toHaveLength(1)
    await page.focus(target)
    await page.keyboard.press('Enter')
    await page.waitForSelector(target + '[aria-current="location"]')
    await page.waitForFunction(() => document.querySelector('[data-frame-title]')?.textContent?.includes('Detail'))
    const bounds = await page.evaluate(() => {
      const frame = document.querySelector('[data-frame-surface]')!.getBoundingClientRect()
      const left = document.querySelector('[aria-label="Canvas tools"]')!.getBoundingClientRect().right
      const right = document.querySelector('[aria-label="Account"]')!.getBoundingClientRect().left
      return { left: frame.left - left, right: right - frame.right }
    })
    expect(deletions).toEqual([])
    expect(bounds.left).toBeGreaterThan(0)
    expect(bounds.right).toBeGreaterThan(0)
    expect(Math.abs(bounds.left - bounds.right)).toBeLessThan(85)
    await page.type('input[placeholder="Search frames"]', 'xyz')
    await page.waitForSelector('::-p-text(Nothing matches)')
  })

  it('dismisses the phone sheet after a frame jump', async () => {
    const page = await browser.open()
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
    await openCanvasPage(page, frames, '', { pages: canvasPages, role: 'view' })
    await page.click('button[aria-label="Canvas actions"]')
    await page.locator('[role="dialog"] button::-p-text(Frames)').click()
    await page.click('button[title="Detail"]')
    await page.waitForSelector('[role="dialog"]', { hidden: true })
    await page.waitForFunction(() => document.querySelector('[data-frame-title]')?.textContent?.includes('Detail'))
  })
})

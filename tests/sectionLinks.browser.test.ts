import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { pagePerTest, waitForFrameZoom } from './browser'
import { canvasFrame, openCanvasPage, showCanvasPage } from './canvasPageFixture'

const flow = { id: 'flow', name: 'Flow', x: 0, y: 0, width: 820, height: 520 }
const checkout = { id: 'checkout', name: 'Checkout', x: 50, y: 85, width: 310, height: 380 }
const complete = { ...checkout, id: 'done', name: 'Done', x: 430 }
const screen = canvasFrame({ id: 'screen', name: 'Card', x: 110, y: 151, width: 160, height: 230 })
const main = { id: 'main', name: 'Main', sections: [flow, checkout, complete] }

describe.skipIf(!findBrowserPath())('section navigation', { timeout: 25_000 }, () => {
  const pages = pagePerTest({ permissions: ['clipboard-read', 'clipboard-sanitized-write'] })
  let page: Page
  beforeEach(async () => {
    page = await pages.open()
    page.setDefaultTimeout(6000)
    await page.setViewport({ width: 1540, height: 940 })
  })
  const active = () =>
    page.$$eval('[data-section-link][aria-pressed=true]', (rows) => rows.map((row) => row.textContent))
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  const row = '[data-section-link="checkout"]'

  it('opens a copied nested section on its own page and drops the address on a page switch', async () => {
    const other = {
      ...main,
      id: 'other',
      name: 'Variant',
      sections: [...main.sections, { ...flow, id: 'far', name: 'Other flow', x: 25000 }],
    }
    const canvas = { pages: [main, other], role: 'view' as const }
    await openCanvasPage(page, [], '', canvas)
    await page.click('[data-page-id="other"] [aria-expanded]')
    await page.click('[role="group"][aria-label="Variant"] ' + row, { button: 'right' })
    await page.locator('[role="menuitem"]::-p-text(Copy link to section)').click()
    await expect.poll(clipboard).toContain('/c/c?page=other&section=checkout')
    const url = new URL(await clipboard())
    await showCanvasPage(page, [], url.search, canvas)
    await expect.poll(active).toEqual(['Checkout'])
    await page.waitForSelector('[data-page-id="other"] [aria-current=page]')
    const box = await page.$eval('[data-section=checkout]', (el) => el.getBoundingClientRect().toJSON() as DOMRect)
    expect(box.width).toBeGreaterThan(300)
    expect(box.left).toBeGreaterThan(300)
    expect(box.right).toBeLessThan(1250)
    await page.click('[data-page-id="main"] button:first-of-type')
    await expect.poll(() => page.evaluate(() => location.search)).toBe('')
    await expect.poll(active).toEqual([])
  })

  it('shares a nested prototype destination and plays that branch even when the page starts elsewhere', async () => {
    const outside = { ...screen, id: 'outside', name: 'Outside', x: 510 }
    await openCanvasPage(page, [screen, outside], '', { pages: [{ ...main, startFrameId: 'outside' }] })
    await waitForFrameZoom(page, 2)
    const title = '[data-section-title="checkout"]'
    await page.click(title, { button: 'right' })
    await page.locator('[role="menuitem"]::-p-text(Copy prototype link)').click()
    await expect.poll(clipboard).toContain('/c/c/proto?page=main&section=checkout')
    await page.waitForSelector('[role=menu]', { hidden: true })
    await page.keyboard.down('Meta')
    await page.keyboard.down('Alt')
    await page.keyboard.press('Enter')
    await page.keyboard.up('Alt')
    await page.keyboard.up('Meta')
    await page.waitForSelector('[data-proto-screen="screen"]')
  })

  it('renames in place and toggles multiple selected rows with Shift', async () => {
    await openCanvasPage(page, [], '', { pages: [main] })
    const bounds = () => page.$eval('[data-section=checkout]', (el) => el.getBoundingClientRect().toJSON())
    const before = await bounds()
    await page.click(row, { count: 2 })
    await page.waitForSelector('[data-slot=pages-panel] [data-section-name]:focus')
    await page.keyboard.type('Payment')
    await page.keyboard.press('Enter')
    await expect.poll(active).toEqual(['Payment'])
    expect(await bounds()).toEqual(before)
    await page.focus(row)
    await page.keyboard.press('F2')
    await page.waitForSelector('[data-slot=pages-panel] [data-section-name]:focus')
    await page.keyboard.type('Discard')
    await page.keyboard.press('Escape')
    await expect.poll(active).toEqual(['Payment'])
    await page.keyboard.down('Shift')
    await page.click('[data-section-link="done"]')
    await expect.poll(active).toEqual(['Payment', 'Done'])
    await page.click(row)
    await page.keyboard.up('Shift')
    await expect.poll(active).toEqual(['Done'])
    expect(await bounds()).toEqual(before)
  })

  it('steps up from a frame and shares only the single selected destination', async () => {
    await openCanvasPage(page, [screen], '', { pages: [main] })
    await page.click('[data-frame-title]')
    await page.keyboard.down('Shift')
    await page.keyboard.press('Enter')
    await page.keyboard.up('Shift')
    await expect.poll(active).toEqual(['Checkout'])
    await page.keyboard.down('Meta')
    await page.keyboard.press('l')
    await page.keyboard.up('Meta')
    await expect.poll(clipboard).toContain('/c/c?page=main&section=checkout')
    await page.keyboard.down('Shift')
    await page.keyboard.press('Enter')
    await page.keyboard.up('Shift')
    await expect.poll(active).toEqual(['Flow'])
    await page.locator('button::-p-text(Share)').click()
    await page.waitForSelector('[role=dialog] label::-p-text(Open link at Flow)')
    await page.locator('[role=dialog] button::-p-text(Copy link)').click()
    await expect.poll(clipboard).toContain('/c/c?page=main&section=flow')
    await page.locator('button::-p-text(Share)').click()
    await page.locator('[role=dialog] label::-p-text(Open link at Flow)').click()
    await page.locator('[role=dialog] button::-p-text(Copy link)').click()
    await expect.poll(clipboard).toBe(new URL('/c/c', page.url()).href)
  })
})

import { describe, expect, it } from 'vitest'
import { findBrowserPath } from '../server/screenshot'
import { pagePerTest } from './browser'
import { canvasFrame, openCanvasPage } from './canvasPageFixture'

describe.skipIf(!findBrowserPath())('discovering canvas tools', () => {
  const pages = pagePerTest()
  const frame = canvasFrame({ id: 'f', name: 'Home', x: 0, y: 0, width: 300, height: 240 })

  it.each([375, 1280])('opens the Tokens editor from the palette at %i px', async (width) => {
    const page = await pages.open()
    await page.setViewport({ width, height: 800 })
    await openCanvasPage(page, [frame])
    const modifier = await page.evaluate(() => (/mac/i.test(navigator.platform) ? 'Meta' : 'Control'))
    await page.keyboard.down(modifier)
    await page.keyboard.press('k')
    await page.keyboard.up(modifier)
    await page.locator('[cmdk-input]').fill('Design tokens')
    await page.keyboard.press('Enter')
    await page.waitForSelector('[role="tab"][title="Tokens"][aria-selected="true"]', { visible: true })
  })

  it('keeps the Tokens tab clear of Collapse at the narrowest panel width', async () => {
    const page = await pages.open()
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
    await page.setViewport({ width: 1280, height: 800 })
    await openCanvasPage(page, [frame])
    await page.focus('[aria-label="Resize Layers panel"]')
    await page.keyboard.press('Home')
    await page.locator('[role="tab"][title="Components"]').click()
    await page.waitForSelector('[role="tab"][title="Components"][aria-selected="true"]')
    const gap = await page.evaluate(() => {
      const tokens = document.querySelector<HTMLElement>('[role="tab"][title="Tokens"]')!
      return (
        document.querySelector('[aria-label="Collapse panel"]')!.getBoundingClientRect().left -
        tokens.getBoundingClientRect().right
      )
    })
    expect(gap).toBeGreaterThanOrEqual(0)
  })

  it('enters placement mode from the comment list', async () => {
    const page = await pages.open()
    await page.setViewport({ width: 1280, height: 800 })
    await openCanvasPage(page, [frame])
    await page.locator('[role="tab"][title^="Comments"]').click()
    await page.locator('::-p-aria(Add comment[role="button"])').click()
    expect(
      await page.$eval('[role="radio"][aria-label="Comment mode (C)"]', (el) => el.getAttribute('aria-checked')),
    ).toBe('true')
  })
})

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

  it('places and posts a growing draft near the bottom of the canvas from the comment list', async () => {
    const page = await pages.open()
    await page.setViewport({ width: 1280, height: 800 })
    await openCanvasPage(page, [], '', { pages: [{ id: 'first', name: 'Main' }] })
    await page.locator('[role="tab"][title^="Comments"]').click()
    await page.locator('::-p-aria(Add comment[role="button"])').click()
    expect(
      await page.$eval('[role="radio"][aria-label="Comment mode (C)"]', (el) => el.getAttribute('aria-checked')),
    ).toBe('true')

    await page.mouse.click(650, 590)
    const field = 'textarea[placeholder="Leave a comment here…"]'
    await page.waitForSelector(field)
    const draft = Array.from({ length: 12 }, (_, i) => `Draft line ${i + 1}`).join('\n')
    await page.type(field, draft)
    const post = await page.waitForSelector('::-p-aria(Post[role="button"])')
    await expect
      .poll(() =>
        post!.evaluate((button) => {
          const box = button.getBoundingClientRect()
          return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
        }),
      )
      .toBe(true)
    const submitted = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/comments'))
    await post!.click()
    expect((await submitted).postData()).toContain('Draft line 12')
  })
})

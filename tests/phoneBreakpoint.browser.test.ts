import { describe, expect, it } from 'vitest'
import { findBrowserPath } from '../server/screenshot'
import { pagePerTest } from './browser'
import { canvasFrame, openCanvasPage } from './canvasPageFixture'

/* The phone layout is decided twice: by Tailwind's `md:` (--breakpoint-md) and by useIsMobile() (MOBILE_QUERY).
   At a width where only one of them says phone, the tool rail stands upright over the top bar. */
describe.skipIf(!findBrowserPath())('the canvas at the phone breakpoint', () => {
  const pages = pagePerTest()

  it.each([
    { width: 899, layout: 'phone' },
    { width: 900, layout: 'phone' },
    { width: 901, layout: 'desktop' },
  ])('lays out the bar and the tool rail for a $layout at $width px', async ({ width, layout }) => {
    const page = await pages.open()
    await page.setViewport({ width, height: 916 })
    await openCanvasPage(page, [canvasFrame({ id: 'board', name: 'Board', x: 0, y: 0, width: 294, height: 256 })])
    const seen = await page.evaluate(() => {
      const tools = document.querySelector('[role="toolbar"][aria-label="Canvas tools"]')!
      const box = tools.getBoundingClientRect()
      return {
        /* what useIsMobile() says */
        orientation: tools.getAttribute('aria-orientation'),
        /* what `md:` says */
        drawn: box.width > box.height ? 'horizontal' : 'vertical',
        alongTheBottom: box.top > innerHeight / 2,
        actionsButton: document.querySelector('button[aria-label="Canvas actions"]')!.checkVisibility(),
      }
    })
    const phone = layout === 'phone'
    const orientation = phone ? 'horizontal' : 'vertical'
    expect(seen).toEqual({ orientation, drawn: orientation, alongTheBottom: phone, actionsButton: phone })
  })
})

import { describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { pagePerTest } from './browser'
import { canvasFrame, openCanvasPage } from './canvasPageFixture'

const board = canvasFrame({ id: 'board', name: 'Board', x: 0, y: 0, width: 294, height: 256 })
const LAYERS = '[data-slot="panel"]:has([aria-label="Resize Layers panel"])'
const AGENTS = '[data-slot="panel"]:has([aria-label="Resize Agents panel"])'
const INSPECT_ELEMENT = '[role="toolbar"] button[aria-label="Element properties"]'
const LAYERS_BUTTON = '[role="toolbar"][aria-label="Layers panel"] button[aria-label^="Layers"]'

/* The layout is the window's width and its pointer together (readCanvasLayout), and part of what follows it is CSS. */
describe.skipIf(!findBrowserPath())('the canvas layout by width and pointer', () => {
  const pages = pagePerTest()

  function resize(page: Page, width: number, pointer: 'mouse' | 'touch') {
    const touch = pointer === 'touch'
    return page.setViewport({ width, height: 916, isMobile: touch, hasTouch: touch })
  }

  it.each([
    { width: 639, pointer: 'mouse', rail: 'bottom' },
    { width: 640, pointer: 'mouse', rail: 'side' },
    { width: 900, pointer: 'mouse', rail: 'side' },
    { width: 901, pointer: 'mouse', rail: 'side' },
    { width: 640, pointer: 'touch', rail: 'bottom' },
    { width: 900, pointer: 'touch', rail: 'bottom' },
    { width: 901, pointer: 'touch', rail: 'side' },
  ] as const)('puts the tool rail at the $rail at $width px with a $pointer', async ({ width, pointer, rail }) => {
    const page = await pages.open()
    await resize(page, width, pointer)
    await openCanvasPage(page, [board])
    const seen = await page.evaluate(() => {
      const tools = document.querySelector('[role="toolbar"][aria-label="Canvas tools"]')!
      const box = tools.getBoundingClientRect()
      const bar = document.querySelector('[data-slot="top-bar"]')!.getBoundingClientRect()
      return {
        orientation: tools.getAttribute('aria-orientation'),
        drawn: box.width > box.height ? 'horizontal' : 'vertical',
        clearOfTheBar: box.top >= bar.bottom,
        alongTheBottom: box.top > innerHeight / 2,
      }
    })
    const orientation = rail === 'bottom' ? 'horizontal' : 'vertical'
    expect(seen).toEqual({
      orientation,
      drawn: orientation,
      clearOfTheBar: true,
      alongTheBottom: rail === 'bottom',
    })
  })

  it('starts a narrow window with Layers closed and leaves the choice made in a wide one alone', async () => {
    const page = await pages.open()
    await resize(page, 760, 'mouse')
    await openCanvasPage(page, [board])
    const saved = () => page.evaluate(() => localStorage.getItem('doop:layers-open'))
    expect(await page.$(LAYERS)).toBeNull()

    await page.click(LAYERS_BUTTON)
    await page.waitForSelector(LAYERS)
    await page.click(`${LAYERS} button[aria-label="Collapse panel"]`)
    await page.waitForSelector(LAYERS, { hidden: true })
    expect(await saved()).toBeNull()

    await resize(page, 1440, 'mouse')
    await page.waitForSelector(LAYERS)
    await resize(page, 760, 'mouse')
    await page.waitForSelector(LAYERS, { hidden: true })
  })

  it.each([
    { width: 760, pointer: 'mouse', size: '12px' },
    { width: 1440, pointer: 'mouse', size: '12px' },
  ] as const)('draws the Layers search at $size at $width px with a $pointer', async ({ width, pointer, size }) => {
    const page = await pages.open()
    await resize(page, width, pointer)
    await openCanvasPage(page, [board])
    if (width < 901) await page.click(LAYERS_BUTTON)
    await page.waitForSelector(LAYERS)
    expect(await page.$eval(`${LAYERS} [data-slot="panel-search"] input`, (el) => getComputedStyle(el).fontSize)).toBe(
      size,
    )
  })

  it('keeps Layers open while its rows are picked in a narrow window, until the properties are asked for', async () => {
    const page = await pages.open()
    await resize(page, 760, 'mouse')
    const html = '<body><p id="one">One</p><p id="two">Two</p></body>'
    await openCanvasPage(page, [{ ...board, html }])
    await page.click(LAYERS_BUTTON)
    await page.waitForSelector('[role="treeitem"][data-row-key="board"]')
    await page.click('[role="treeitem"][data-row-key="board"]')
    await page.waitForSelector('[role="treeitem"][data-row-key="board|#one"]')
    for (const id of ['one', 'two']) {
      await page.keyboard.press('ArrowDown')
      await page.waitForSelector(`[role="treeitem"][data-row-key="board|#${id}"][aria-selected="true"]`)
    }

    await page.click(INSPECT_ELEMENT)
    await page.waitForSelector(LAYERS, { hidden: true })
    expect(await page.$(INSPECT_ELEMENT)).toBeNull()
  })

  it('opens with Agents in a wide window only, and keeps it when that window is narrowed', async () => {
    const page = await pages.open()
    await resize(page, 760, 'mouse')
    await openCanvasPage(page, [board])
    expect(await page.$(AGENTS)).toBeNull()

    await resize(page, 1440, 'mouse')
    await page.reload()
    await page.waitForFunction(() => 'canvasPageHarness' in window)
    await page.waitForSelector(AGENTS)
    await resize(page, 760, 'mouse')
    await page.waitForSelector(LAYERS, { hidden: true })
    expect(await page.$(AGENTS)).not.toBeNull()
  })
})

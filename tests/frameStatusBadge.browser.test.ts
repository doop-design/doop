import { afterAll, describe, expect, it } from 'vitest'
import { findBrowserPath } from '../server/render/screenshot'
import { fixtureUrl, pagePerTest } from './browser'
import type { Frame } from '../shared/types'

/* the rulers fixture mounts the real Stage; its harness is declared in
   rulers.browser.test.ts */

const frame: Frame = {
  id: 'f',
  canvasId: 'c',
  pageId: 'first',
  name: 'A screen with a fairly long name',
  x: 0,
  y: 0,
  width: 400,
  height: 800,
  html: '<!doctype html><html><body></body></html>',
  createdAt: 0,
  updatedAt: 0,
  updatedBy: 'Tester',
  approval: {
    status: 'needs_review',
    approvedBy: 'Tester',
    approvedByUserId: 'u',
    approvedAt: 0,
    approvedFrameUpdatedAt: 0,
  },
}

describe.skipIf(!findBrowserPath())('frame status badge', { timeout: 30_000 }, () => {
  const pages = pagePerTest()
  const errors: string[] = []

  afterAll(() => {
    expect(errors).toEqual([])
  })

  it.each([
    [400, 0],
    [240, 0],
    /* edited since approval: the wider clock mark */
    [240, 1],
  ])('is never cut off by the edge of a %ipx frame, at any zoom (edited: %i)', async (frameWidth, updatedAt) => {
    const page = await pages.open()
    page.setDefaultTimeout(10_000)
    page.on('pageerror', (err) => errors.push(String(err)))
    await page.setViewport({ width: 1200, height: 800 })
    await page.goto(fixtureUrl('rulers.html'))
    await page.waitForFunction(() => !!window.rulersHarness)
    await page.evaluate(
      (frame) => {
        window.rulersHarness.seed({
          id: 'c',
          name: 'Badge',
          frames: [frame],
          pages: [{ id: 'first', name: 'Main' }],
          createdAt: 0,
          updatedAt: 0,
        })
      },
      {
        ...frame,
        width: frameWidth,
        updatedAt,
        approval: { ...frame.approval!, status: updatedAt ? ('ready_for_dev' as const) : frame.approval!.status },
      },
    )
    await page.waitForSelector('[data-frame-title] [data-status]')

    /* from 400px on screen down to 19px */
    for (const zoom of [1, 0.5, 0.33, 0.25, 0.12, 0.105, 0.08]) {
      await page.evaluate((zoom) => window.rulersHarness.viewport({ x: 100, y: 100, zoom }), zoom)
      await page.waitForFunction(
        (width) => Math.abs(document.querySelector('[data-frame-title]')!.getBoundingClientRect().width - width) < 1,
        {},
        frameWidth * zoom,
      )
      const overflow = await page.$eval('[data-frame-title]', (title) => {
        const badge = title.querySelector('[data-status]')!
        /* the dot or clock: the one mark left once the words are hidden */
        const mark = badge.firstElementChild!.getBoundingClientRect()
        const words = badge.lastElementChild!.getBoundingClientRect()
        const box = badge.getBoundingClientRect()
        const edge = title.getBoundingClientRect().right
        /* neither the tag past the frame, nor its contents past the tag */
        return {
          past: box.width
            ? Math.max(box.right - edge, mark.right - box.right, words.width ? words.right - box.right : 0)
            : 0,
          shown: mark.width > 0,
        }
      })
      expect(overflow.past, `zoom ${zoom}`).toBeLessThanOrEqual(0.5)
      expect(overflow.shown, `zoom ${zoom}`).toBe(frameWidth * zoom >= 24)
      /* at 200px there is room for every word: the frame's name gives way first */
      if (zoom === 0.5) {
        const clipped = await page.$eval('[data-status] > span:last-child', (el) => el.scrollWidth - el.clientWidth)
        expect(clipped).toBe(0)
      }
    }
  })
})

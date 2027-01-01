import { describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { LOCALES } from '../shared/locales'
import { findBrowserPath } from '../server/render/screenshot'
import { fixtureUrl, nextFrames, pagePerTest } from './browser'

interface Rect {
  top: number
  right: number
  bottom: number
  left: number
  width: number
}

interface StarCardMetrics {
  card: Rect
  scrollWidth: number
  clientWidth: number
  innerLeft: number
  innerRight: number
  innerBottom: number
  innerWidth: number
  bodyWidth: number
  primary: Rect
  later: Rect
}

async function measureStarCard(page: Page, locale: string): Promise<StarCardMetrics> {
  await page.goto(`${fixtureUrl('starCard.html')}?locale=${encodeURIComponent(locale)}`)
  await page.waitForSelector('[aria-labelledby="star-card-title"]')
  await page.evaluate(() => document.fonts.ready)
  await nextFrames(page)
  return page.evaluate(() => {
    const pick = (el: Element): Rect => {
      const { top, right, bottom, left, width } = el.getBoundingClientRect()
      return { top, right, bottom, left, width }
    }
    const cardEl = document.querySelector('[aria-labelledby="star-card-title"]')
    const bodyEl = document.getElementById('star-card-body')
    const primaryEl = cardEl?.querySelector('a[data-slot="button"]')
    const laterEl = cardEl?.querySelector('button[data-slot="button"]')
    if (!cardEl || !bodyEl || !primaryEl || !laterEl) throw new Error('star card elements missing')

    const card = pick(cardEl)
    const style = getComputedStyle(cardEl)
    const padLeft = parseFloat(style.paddingLeft)
    const padRight = parseFloat(style.paddingRight)
    const padBottom = parseFloat(style.paddingBottom)
    const innerLeft = card.left + padLeft
    const innerRight = card.right - padRight
    const innerBottom = card.bottom - padBottom
    return {
      card,
      scrollWidth: cardEl.scrollWidth,
      clientWidth: cardEl.clientWidth,
      innerLeft,
      innerRight,
      innerBottom,
      innerWidth: innerRight - innerLeft,
      bodyWidth: bodyEl.getBoundingClientRect().width,
      primary: pick(primaryEl),
      later: pick(laterEl),
    }
  })
}

function expectInsideCard(metrics: StarCardMetrics) {
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
  expect(Math.abs(metrics.bodyWidth - metrics.innerWidth)).toBeLessThanOrEqual(1)
  for (const button of [metrics.primary, metrics.later]) {
    expect(button.left).toBeGreaterThanOrEqual(metrics.innerLeft - 0.5)
    expect(button.right).toBeLessThanOrEqual(metrics.innerRight + 0.5)
    expect(button.bottom).toBeLessThanOrEqual(metrics.innerBottom + 0.5)
  }
}

describe.skipIf(!findBrowserPath())('StarCard action button layout', { timeout: 30_000 }, () => {
  const pages = pagePerTest()

  it('keeps both action buttons on one row without overflow in every shipped locale', async () => {
    const page = await pages.open()
    await page.setViewport({ width: 1280, height: 800 })
    for (const locale of LOCALES) {
      const m = await measureStarCard(page, locale)
      expect(m.card.width, `${locale} min width`).toBeGreaterThanOrEqual(299)
      expect(m.card.width, `${locale} max width`).toBeLessThanOrEqual(400.5)
      if (locale === 'en') expect(m.card.width, 'en stays compact').toBeLessThanOrEqual(301)
      expectInsideCard(m)
      expect(Math.abs(m.primary.top - m.later.top), `${locale} single row`).toBeLessThan(1)
      expect(m.primary.right, `${locale} no overlap`).toBeLessThan(m.later.left)
    }
  })

  it('keeps both buttons on one row at fractional DPR in ru and pt-BR', async () => {
    const page = await pages.open()
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1.25 })
    for (const locale of ['ru', 'pt-BR'] as const) {
      const m = await measureStarCard(page, locale)
      expect(m.card.width, `${locale} max width`).toBeLessThanOrEqual(400.5)
      expectInsideCard(m)
      expect(Math.abs(m.primary.top - m.later.top), `${locale} single row`).toBeLessThan(1)
      expect(m.primary.right, `${locale} no overlap`).toBeLessThan(m.later.left)
    }
  })

  it('clamps to narrow viewports and wraps buttons into full-width rows in ru', async () => {
    const page = await pages.open()
    await page.setViewport({ width: 320, height: 800 })
    const m = await measureStarCard(page, 'ru')
    expect(m.card.width).toBeLessThanOrEqual(289)
    expectInsideCard(m)
    expect(m.later.top).toBeGreaterThanOrEqual(m.primary.bottom)
    expect(Math.abs(m.primary.width - m.innerWidth)).toBeLessThanOrEqual(1)
    expect(Math.abs(m.later.width - m.innerWidth)).toBeLessThanOrEqual(1)
  })
})

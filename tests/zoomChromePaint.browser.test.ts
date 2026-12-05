import { expect, it } from 'vitest'
import { findBrowserPath } from '../server/screenshot'
import { pagePerTest } from './browser'
import { canvasFrame, openCanvasPage } from './canvasPageFixture'

const pages = pagePerTest()
it.skipIf(!findBrowserPath())('shows the current zoom percentage after wheel input', async () => {
  const page = await pages.open()
  const viewport = { width: 1200, height: 800 }
  await page.setViewport(viewport)
  await page.evaluateOnNewDocument(() => localStorage.setItem('doop:panel-layout', 'docked'))
  await openCanvasPage(page, [
    canvasFrame({ id: 'one', name: 'One', x: 0, y: 0, width: 600, height: 400 }),
    canvasFrame({ id: 'two', name: 'Two', x: 1600, y: 0, width: 600, height: 400 }),
  ])
  await page.evaluate(() => document.fonts.ready)
  const zoom = (deltas: number[]) =>
    page.evaluate(async (deltas) => {
      const stage = document.querySelector<HTMLElement>('.stage')!
      const levels = []
      for (const deltaY of deltas) {
        stage.dispatchEvent(
          new WheelEvent('wheel', { ctrlKey: true, cancelable: true, deltaY, clientX: 700, clientY: 400 }),
        )
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        levels.push(Math.round(Number(stage.style.getPropertyValue('--zoom')) * 100))
      }
      return levels
    }, deltas)

  const gesture = [-30, -30, -30, 30, 30, 30]
  const levels = await zoom(gesture)
  expect(new Set(levels).size).toBeGreaterThan(2)
  const button = (await page.$('[aria-label="Zoom level"]'))!
  const [changed] = await zoom([-5])
  expect(changed).not.toBe(levels.at(-1))
  expect(String(changed).length).toBe(String(levels.at(-1)).length)
  const displayed = await button.evaluate((el) => {
    const bounds = el.getBoundingClientRect()
    const middle = bounds.top + bounds.height / 2
    const nodes = document.createNodeIterator(el, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    let text = ''
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      const content = node.textContent ?? ''
      for (let i = 0; i < content.length; i++) {
        if (!/[0-9%]/.test(content[i]!)) continue
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const box = range.getBoundingClientRect()
        if (box.top < middle && box.bottom > middle) text += content[i]
      }
    }
    return text
  })
  expect(displayed).toBe(`${changed}%`)
})

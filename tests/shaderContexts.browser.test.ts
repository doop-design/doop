import { expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { fixtureUrl, pagePerTest } from './browser'

/* Every frame of a canvas draws in one renderer process, which keeps a limited number of live WebGL contexts and
   loses the oldest past it: a page of frames that each move a shader lost contexts over and over. The editor lets
   MOVING_FRAMES of them move and parks the rest as stills (src/lib/shaderMotion.ts); this is that page. */
const pages = pagePerTest()
const FRAMES = 24

async function mount(page: Page, moving?: number) {
  const warnings: string[] = []
  page.on('console', (message) => {
    if (/too many active webgl contexts|context lost/i.test(message.text())) warnings.push(message.text())
  })
  await page.setViewport({ width: 1600, height: 1000 })
  await page.goto(fixtureUrl('shaders.html'))
  await page.waitForFunction(() => typeof (window as { mountMany?: unknown }).mountMany === 'function')
  const budget = await page.evaluate(
    async (count, moving) => {
      const fixture = window as unknown as {
        mountMany: (n: number, m?: number) => Promise<void>
        MOVING_FRAMES: number
      }
      await fixture.mountMany(count, moving ?? fixture.MOVING_FRAMES)
      return fixture.MOVING_FRAMES
    },
    FRAMES,
    moving,
  )
  await new Promise((resolve) => setTimeout(resolve, 4000))
  const states = await Promise.all(
    page
      .frames()
      .filter((frame) => frame !== page.mainFrame())
      .map((frame) =>
        frame.evaluate(() => {
          const root = document.querySelector('header')?.shadowRoot
          const still = root?.querySelector('.layer > img') as HTMLImageElement | null
          return { moving: !!root?.querySelector('.layer > canvas'), still: !!still && !still.hidden && !!still.src }
        }),
      ),
  )
  return { warnings, budget, states }
}

it.skipIf(!findBrowserPath())(
  'frames past the budget show their shaders as stills, and no context is lost',
  async () => {
    const { warnings, budget, states } = await mount(await pages.open())
    expect(states).toHaveLength(FRAMES)
    expect(states.filter((s) => s.moving)).toHaveLength(budget)
    expect(states.filter((s) => s.still && !s.moving)).toHaveLength(FRAMES - budget)
    expect(warnings).toEqual([])
  },
  120_000,
)

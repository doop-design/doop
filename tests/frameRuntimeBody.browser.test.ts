import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/render/screenshot.ts'
import { fixtureUrl, pagePerTest } from './browser.ts'

type Inspect = { classes: string[]; backgroundColor: string; padding: number[] } | null
type Rect = { x: number; y: number; width: number; height: number }
type Message = { type: string; reqId?: string; info?: Inspect; changedRect?: Rect | null }
/* the replay fixture collects every frame message on window.messages; the
   cast is inlined because puppeteer serialises each callback's source */
declare const window: typeof globalThis.window & { messages: Message[]; testReady: boolean }

// Agent design systems (design.how's "glaze", "quartz") scope every rule under
// a class on <body>. The runtime morphs incoming HTML into its bootstrap
// document, so the body's own attributes have to travel too or the whole
// stylesheet matches nothing and the frame renders as browser defaults.
describe.skipIf(!findBrowserPath())('frame runtime body attributes', () => {
  const pages = pagePerTest()
  let page: Page
  let seq = 0
  beforeEach(async () => {
    seq = 0
    page = await pages.open()
    await page.goto(fixtureUrl('frameReplay.html'))
    await page.waitForFunction(() => window.testReady && window.messages.some((m) => m.type === 'doop:frame-ready'), {
      timeout: 60_000,
    })
  }, 60_000)

  async function ask<T extends Message>(message: Record<string, unknown>, reply: string): Promise<T> {
    const reqId = `req-${++seq}`
    await page.evaluate((message) => document.querySelector('iframe')!.contentWindow!.postMessage(message, '*'), {
      ...message,
      reqId,
    })
    await page.waitForFunction(
      (reply, reqId) => window.messages.some((m) => m.type === reply && m.reqId === reqId),
      {},
      reply,
      reqId,
    )
    return page.evaluate(
      (reply, reqId) => window.messages.find((m) => m.type === reply && m.reqId === reqId) as T,
      reply,
      reqId,
    )
  }
  const render = (html: string) => ask({ type: 'doop:html', html }, 'doop:html-result')
  const inspectBody = async () =>
    (await ask<Message>({ type: 'doop:inspect', selector: 'body' }, 'doop:inspect-result')).info

  it('applies styles scoped under a body class', async () => {
    await render(
      '<!doctype html><html><head><style>.glaze{background:rgb(1, 2, 3);padding:7px}</style></head>' +
        '<body class="glaze"><h1>Scoped</h1></body></html>',
    )
    const body = await inspectBody()
    expect(body?.classes).toEqual(['glaze'])
    expect(body?.backgroundColor).toBe('rgb(1, 2, 3)')
    expect(body?.padding).toEqual([7, 7, 7, 7])
  })

  it('keeps inline body styles and drops attributes the next design no longer carries', async () => {
    await render('<!doctype html><html><body style="background:rgb(4, 5, 6)"><p>Inline</p></body></html>')
    const inline = await inspectBody()
    expect(inline?.classes).toEqual([])
    expect(inline?.backgroundColor).toBe('rgb(4, 5, 6)')

    await render('<!doctype html><html><body><p>Plain</p></body></html>')
    const plain = await inspectBody()
    expect(plain?.backgroundColor).toBe('rgba(0, 0, 0, 0)')
  })

  // A frame is an artboard: content taller than it still scrolls, but no
  // scrollbar ever eats into its width, even when the design asks for one.
  it('never shows a scrollbar on the frame', async () => {
    await render(
      '<!doctype html><html><head><style>:root,body.glaze{scrollbar-width:thin!important;overflow:scroll}</style></head>' +
        '<body class="glaze" style="margin:0"><div style="height:5000px;width:5000px"></div></body></html>',
    )
    const frame = page.frames().find((f) => f !== page.mainFrame())!
    // headless Chromium hides scrollbars itself, so the gutter cannot be measured
    const widths = await frame.evaluate(() => [
      getComputedStyle(document.documentElement).scrollbarWidth,
      getComputedStyle(document.body).scrollbarWidth,
    ])
    expect(widths).toEqual(['none', 'none'])
  })

  it('reports changedRect for CSS-only edits targeting a section or root/body', async () => {
    const htmlWith = (style: string, bodyClass = '') =>
      `<!doctype html><html><head><style>${style}</style></head>` +
      `<body${bodyClass ? ` class="${bodyClass}"` : ''} style="margin:0">` +
      `<div style="height:200px">Header</div>` +
      `<section id="pricing" style="height:120px">Price</section>` +
      `</body></html>`

    const base = htmlWith('#pricing{background:rgb(10, 20, 30)}')
    await render(base)

    const same = await render(base)
    expect(same.changedRect).toBeUndefined()

    const pricing = await render(htmlWith('#pricing{background:rgb(40, 50, 60)}'))
    expect(pricing.changedRect).toBeTruthy()
    expect(pricing.changedRect!.y).toBeCloseTo(200, 0)
    expect(pricing.changedRect!.height).toBeCloseTo(120, 0)

    const rootEdit = await render(htmlWith(':root{--bg:rgb(1,2,3)}#pricing{background:rgb(40, 50, 60)}'))
    expect(rootEdit.changedRect).toBeTruthy()
    expect(rootEdit.changedRect!.width).toBeGreaterThan(0)
    expect(rootEdit.changedRect!.height).toBeGreaterThan(0)
  })
})

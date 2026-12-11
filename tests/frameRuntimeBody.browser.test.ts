import { beforeEach, describe, expect, it } from 'vitest'
import type { Page } from 'puppeteer-core'
import { exportFrameJsx } from '../server/frameJsx.ts'
import { buildReactFrame } from '../server/reactFrame.ts'
import { reactFrameSource } from '../shared/reactFrame.ts'
import { findBrowserPath } from '../server/screenshot.ts'
import { fixtureUrl, pagePerTest } from './browser.ts'

type Inspect = { classes: string[]; backgroundColor: string; padding: number[] } | null
type Message = { type: string; reqId?: string; info?: Inspect }
/* the replay fixture collects every frame message on window.messages; the
   cast is inlined because puppeteer serialises each callback's source */
type Fixture = { messages: Message[]; testReady: boolean }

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
    await page.waitForFunction(
      () =>
        (window as unknown as Fixture).testReady &&
        (window as unknown as Fixture).messages.some((m) => m.type === 'doop:frame-ready'),
      {
        timeout: 60_000,
      },
    )
  }, 60_000)

  async function ask<T extends Message>(message: Record<string, unknown>, reply: string): Promise<T> {
    const reqId = `req-${++seq}`
    await page.evaluate((message) => document.querySelector('iframe')!.contentWindow!.postMessage(message, '*'), {
      ...message,
      reqId,
    })
    await page.waitForFunction(
      (reply, reqId) => (window as unknown as Fixture).messages.some((m) => m.type === reply && m.reqId === reqId),
      {},
      reply,
      reqId,
    )
    return page.evaluate(
      (reply, reqId) => (window as unknown as Fixture).messages.find((m) => m.type === reply && m.reqId === reqId) as T,
      reply,
      reqId,
    )
  }
  const render = (html: string) => ask({ type: 'doop:html', html }, 'doop:html-result')
  const inspectBody = async () =>
    (await ask<Message>({ type: 'doop:inspect', selector: 'body' }, 'doop:inspect-result')).info

  it('captures the initial JSX as editable elements that restyle without executing the component', async () => {
    const source = `import { useState } from 'react'
      export default function Screen() {
        const [count, setCount] = useState(0)
        return <button data-doop-on="click" data-doop-action="back" className="bg-brand" onClick={() => setCount(count + 1)}>{count}</button>
      }`
    const html = await buildReactFrame(source, [
      { name: '--color-brand', type: 'color', value: 'red', order: 0, updatedAt: 0, updatedBy: '' },
    ])
    expect(reactFrameSource(html)).toBe(source)
    expect(html).not.toMatch(/<script/i)
    expect(html).toContain('data-doop-action="back"')
    await render(html.replace('</head>', '<style>:root{--color-brand:blue}</style></head>'))
    const frame = page.frames().find((f) => f !== page.mainFrame())!
    await frame.$eval('button', (button) => button.click())
    expect(
      await frame.$eval('button', (button) => [button.textContent, getComputedStyle(button).backgroundColor]),
    ).toEqual(['0', 'rgb(0, 0, 255)'])
  })

  it('round-trips saved SVG, form controls, authored styles and significant text whitespace', async () => {
    const source = `export default () => <section>
      <style>{'.accent { color: rgb(1, 2, 3) }'}</style>
      <p className="accent" data-doop-id="title" title={'"quoted" & <tag>'} style={{'--gap':'4px', marginLeft:'var(--gap)'}}>
        {' A & B {draft} '}<strong>now</strong>{' !'}
      </p>
      <svg viewBox="0 0 24 24"><path strokeWidth="2" d="M1 1L4 4" /></svg>
      <input type="checkbox" defaultChecked /><textarea defaultValue={'line 1\\nline 2'} />
    </section>`
    const first = await buildReactFrame(source, [])
    const design = exportFrameJsx(first)
    expect(design.jsx).not.toContain('doop-jsx-source')
    expect(design.jsx).not.toContain('data-doop-jsx-utilities')
    expect(design.css).toContain('@layer')
    const second = await buildReactFrame(design.jsx, [])
    expect(exportFrameJsx(second)).toEqual(design)
    await render(second)
    const frame = page.frames().find((f) => f !== page.mainFrame())!
    expect(
      await frame.$eval('p', (el) => [
        el.textContent,
        el.title,
        el.dataset.doopId,
        getComputedStyle(el).marginLeft,
        getComputedStyle(el).color,
      ]),
    ).toEqual([' A & B {draft} now !', '"quoted" & <tag>', 'title', '4px', 'rgb(1, 2, 3)'])
    expect(await frame.$eval('svg path', (el) => el.getAttribute('stroke-width'))).toBe('2')
    expect(await frame.$eval('input', (el) => el.checked)).toBe(true)
    expect(await frame.$eval('textarea', (el) => el.value)).toBe('line 1\nline 2')
  })

  it('keeps document selectors and linked styles in cascade order after a JSX text edit', async () => {
    const first = await buildReactFrame('export default () => <h1>Before</h1>', [])
    const edited = first
      .replace('<html>', '<html class="layout" lang="en">')
      .replace('<body>', '<body class="glaze" style="padding: 7px">')
      .replace(
        '<style data-doop-jsx-utilities',
        '<link rel="stylesheet" href="/project.css" media="screen"><style data-doop-jsx-utilities',
      )
      .replace('</head>', '<style>html.layout > body.glaze > h1 { color: rgb(1, 2, 3) }</style></head>')
    const source = exportFrameJsx(edited).jsx.replace('Before', 'After')
    const second = await buildReactFrame(source, [])
    expect(exportFrameJsx(second).jsx).toBe(source)
    await page.setRequestInterception(true)
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/project.css')
        void request.respond({ contentType: 'text/css', body: 'body.glaze > h1 { letter-spacing: 3px }' })
      else void request.continue()
    })
    await page.setContent(second)
    expect(
      await page.evaluate(() => ({
        attributes: [document.documentElement.className, document.documentElement.lang, document.body.className],
        styles: [...document.head.querySelectorAll('link,style')].map((el) => el.getAttribute('href') ?? el.tagName),
        media: document.querySelector('link')?.media,
        letterSpacing: getComputedStyle(document.querySelector('h1')!).letterSpacing,
        heading: document.querySelector('h1')?.textContent,
        color: getComputedStyle(document.querySelector('h1')!).color,
        padding: getComputedStyle(document.body).padding,
      })),
    ).toEqual({
      attributes: ['layout', 'en', 'glaze'],
      styles: ['/project.css', 'STYLE', 'STYLE'],
      media: 'screen',
      letterSpacing: '3px',
      heading: 'After',
      color: 'rgb(1, 2, 3)',
      padding: '7px',
    })
  })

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
})

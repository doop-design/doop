import { beforeEach, describe, expect, it } from 'vitest'
import type { Frame, Page } from 'puppeteer-core'
import { findBrowserPath } from '../server/screenshot'
import { fixtureUrl, pagePerTest } from './browser'

/* the real loader (src/frame-shaders/loader.ts, built as it ships) in a frame the runtime holds, as the editor
   shows one: what it draws, what it keeps out of the document, what an export gets */
describe.skipIf(!findBrowserPath())('shader fills in a frame', () => {
  const pages = pagePerTest()
  let page: Page
  let frame: Frame

  beforeEach(async () => {
    page = await pages.open()
    await page.goto(fixtureUrl('shaders.html'))
    await page.waitForFunction(() => typeof (window as { mount?: unknown }).mount === 'function')
    await page.evaluate(() => (window as unknown as { mount: () => Promise<void> }).mount())
    frame = page.frames().find((f) => f !== page.mainFrame())!
    await frame.waitForFunction(() => typeof (window as { doopShaders?: unknown }).doopShaders === 'object', {
      timeout: 15_000,
    })
  }, 30_000)

  const settle = () =>
    frame.evaluate(() =>
      (
        window as unknown as { doopShaders: { settle: (o?: { freeze?: boolean }) => Promise<void> } }
      ).doopShaders.settle(),
    )

  /** The colour at a point of what the loader drew for an element, read back from its picture. */
  const drawnAt = (selector: string, x: number, y: number) =>
    frame.evaluate(
      async (selector, x, y) => {
        const el = document.querySelector(selector)!
        const url = (
          window as unknown as { doopShaders: { pixels: (el: Element) => string | null } }
        ).doopShaders.pixels(el)
        if (!url) return null
        const img = new Image()
        img.src = url
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(img, 0, 0)
        const scale = img.naturalWidth / el.getBoundingClientRect().width
        return Array.from(ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data)
      },
      selector,
      x,
      y,
    )

  it('draws the shader behind the content, not the fallback background', async () => {
    await settle()
    const centre = await drawnAt('section', 100, 100)
    expect(centre).not.toBeNull()
    /* drawn: not the element's own magenta, and opaque */
    expect(centre!.slice(0, 3)).not.toEqual([255, 0, 255])
    expect(centre![3]).toBe(255)
    /* the content paints over it: the heading's black box is on top on screen */
    const onTop = await frame.evaluate(() => document.elementFromPoint(20, 20)?.tagName)
    expect(onTop).toBe('H1')
  })

  it('keeps a still shader as a picture and lets its WebGL context go', async () => {
    await settle()
    const layers = await frame.evaluate(() => {
      const describe = (selector: string) => {
        const root = document.querySelector(selector)!.shadowRoot!
        const still = root.querySelector('.layer > img') as HTMLImageElement
        return {
          canvas: !!root.querySelector('.layer > canvas'),
          still: !still.hidden && still.src.startsWith('data:'),
        }
      }
      return { still: describe('section'), moving: describe('header') }
    })
    expect(layers.still).toEqual({ canvas: false, still: true })
    expect(layers.moving.canvas).toBe(true)
  })

  it('redraws a parameter change in place', async () => {
    await settle()
    const before = await drawnAt('section', 100, 100)
    await page.evaluate(() =>
      (window as unknown as { preview: (s: string, sh: string, p: string) => Promise<unknown> }).preview(
        '[data-doop-id="still1"]',
        'static-radial-gradient',
        '{"colors":["#ffff00","#ffff00"],"colorBack":"#ffff00"}',
      ),
    )
    await frame.waitForFunction(() =>
      document.querySelector('section')!.getAttribute('data-doop-shader-params')!.includes('ffff00'),
    )
    await settle()
    const after = await drawnAt('section', 100, 100)
    expect(after).not.toEqual(before)
    /* the same host, not a second layer */
    expect(
      await frame.evaluate(() => document.querySelector('section')!.shadowRoot!.querySelectorAll('.layer').length),
    ).toBe(1)
  })

  it('leaves the document clean and hands an export the picture', async () => {
    await settle()
    const light = await frame.evaluate(() => ({
      canvases: document.querySelectorAll('canvas').length,
      modules: document.querySelectorAll('script[data-v-shader-module]').length,
      paperStyle: document.querySelectorAll('style[data-paper-shader]').length,
    }))
    expect(light).toEqual({ canvases: 0, modules: 0, paperStyle: 0 })

    const html = (await page.evaluate(() =>
      (window as unknown as { snapshot: () => Promise<string | null> }).snapshot(),
    ))!
    expect(html).toContain('data-doop-shader="static-radial-gradient"')
    expect(html).not.toContain('data-v-shader-module')
    /* each shader's picture, placed where its canvas is */
    expect(html.match(/<img[^>]*src="data:image\/png/g)?.length).toBe(2)
  })

  /** Mounts a frame of its own in the page and answers its window, with the loader ready. */
  const mountOwn = async (html: string) => {
    await page.evaluate((h) => (window as unknown as { mount: (h: string) => Promise<void> }).mount(h), html)
    const own = page
      .frames()
      .filter((f) => f !== page.mainFrame())
      .at(-1)!
    await own.waitForFunction(() => typeof (window as { doopShaders?: unknown }).doopShaders === 'object')
    return own
  }
  const page2 = (head: string, body: string) =>
    `<!doctype html><html><head>${head}<script data-doop-shaders defer src="/shaders/doop-shaders.js"></scr` +
    `ipt></head><body style="margin:0">${body}</body></html>`

  it('mounts the new program when a moving shader becomes another', async () => {
    await settle()
    await frame.evaluate(() => {
      document.querySelector('header')!.shadowRoot!.querySelector('canvas')!.dataset.before = ''
    })
    await page.evaluate(() =>
      (window as unknown as { preview: (s: string, sh: string, p: string) => Promise<unknown> }).preview(
        '[data-doop-id="moving1"]',
        'grain-gradient',
        '{"speed":1}',
      ),
    )
    await settle()
    const canvas = await frame.evaluate(() => {
      const found = document.querySelector('header')!.shadowRoot!.querySelectorAll('canvas')
      return { count: found.length, old: [...found].some((c) => 'before' in c.dataset) }
    })
    expect(canvas).toEqual({ count: 1, old: false })
  })

  it('draws a shader taken off and put back, in the same shadow root', async () => {
    await settle()
    const preview = (shader: string | null, params: string | null) =>
      page.evaluate(
        (shader, params) =>
          (
            window as unknown as { preview: (s: string, sh: string | null, p: string | null) => Promise<unknown> }
          ).preview('[data-doop-id="still1"]', shader, params),
        shader,
        params,
      )
    await preview(null, null)
    await frame.waitForFunction(() => !document.querySelector('section')!.hasAttribute('data-doop-shader'))
    await settle()
    await preview('static-radial-gradient', '{"colors":["#ff0000","#0000ff"]}')
    await settle()
    expect(await frame.evaluate(() => !!document.querySelector('section')!.shadowRoot!.querySelector('.layer'))).toBe(
      true,
    )
    expect(await drawnAt('section', 100, 100)).not.toBeNull()
  })

  it('keeps a still of a shader naming a token in a frozen render', async () => {
    const own = await mountOwn(
      page2(
        '<style>:root { --brand: #ff0000 }</style>',
        `<section data-doop-shader="static-radial-gradient" data-doop-shader-params='{"colors":["var(--brand)","#0000ff"]}' style="width:200px;height:200px"></section>`,
      ),
    )
    await own.evaluate(() =>
      (window as unknown as { doopShaders: { settle: (o: { freeze: boolean }) => Promise<void> } }).doopShaders.settle({
        freeze: true,
      }),
    )
    /* no mount after that: Paper's own head style coming and going is not a token change */
    const mounts = await own.evaluate(async () => {
      let count = 0
      const getContext = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: [string]) {
        count++
        return getContext.apply(this, args)
      } as typeof getContext
      await new Promise((resolve) => setTimeout(resolve, 600))
      return count
    })
    expect(mounts).toBe(0)
    const still = await own.evaluate(() =>
      (window as unknown as { doopShaders: { pixels: (el: Element) => string | null } }).doopShaders.pixels(
        document.querySelector('section')!,
      ),
    )
    expect(still).toMatch(/^data:image\/png/)
  })

  it('asks once for a shader script that is not there', async () => {
    const own = await mountOwn(
      page2('', '<div data-doop-shader="no-such-shader" style="width:50px;height:50px"></div>'),
    )
    const asked = await own.evaluate(async () => {
      let count = 0
      new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes)
            if (node instanceof Element && node.matches('script[data-v-shader-module]')) count++
      }).observe(document.documentElement, { childList: true })
      await new Promise((resolve) => setTimeout(resolve, 800))
      return count
    })
    expect(asked).toBe(0)
    /* and an export of it goes to the server, whose render waits for its shaders, rather than leaving it out */
    expect(
      await page.evaluate(() => (window as unknown as { snapshot: () => Promise<string | null> }).snapshot()),
    ).toBe(null)
  })

  it('exports a frame whose hidden shader draws nothing, with the visible one', async () => {
    const own = await mountOwn(
      page2(
        '',
        `<div data-doop-shader="dithering" style="display:none;width:50px;height:50px"></div>` +
          `<section data-doop-shader="static-radial-gradient" style="display:block;width:120px;height:80px"></section>`,
      ),
    )
    await own.evaluate(() =>
      (window as unknown as { doopShaders: { settle: () => Promise<void> } }).doopShaders.settle(),
    )
    const html = await page.evaluate(() => (window as unknown as { snapshot: () => Promise<string | null> }).snapshot())
    expect(html).not.toBeNull()
    expect(html!.match(/<img[^>]*src="data:image\/png/g)?.length).toBe(1)
  })

  it('moves both shaders again when the frame is let go', async () => {
    const box = 'style="display:block;width:150px;height:100px"'
    const own = await mountOwn(
      page2(
        '',
        `<header data-doop-shader="mesh-gradient" data-doop-shader-params='{"speed":1}' ${box}></header>` +
          `<section data-doop-shader="grain-gradient" data-doop-shader-params='{"speed":1}' ${box}></section>`,
      ),
    )
    const canvases = () =>
      own.evaluate(async () => {
        await (window as unknown as { doopShaders: { settle: () => Promise<void> } }).doopShaders.settle()
        return [...document.querySelectorAll('header, section')].filter((el) => el.shadowRoot?.querySelector('canvas'))
          .length
      })
    expect(await canvases()).toBe(2)
    const pause = (on: boolean) =>
      own.evaluate(
        (on) => (window as unknown as { doopShaders: { pause: (on: boolean) => void } }).doopShaders.pause(on),
        on,
      )
    await pause(true)
    expect(await canvases()).toBe(0)
    await pause(false)
    expect(await canvases()).toBe(2)
  })

  it("fills the whole frame from the body, though the body's content is short", async () => {
    const body =
      '<!doctype html><html><head><script data-doop-shaders defer src="/shaders/doop-shaders.js"></scr' +
      'ipt></head><body style="margin:0;background:#00ffff" data-doop-shader="dithering"><p style="margin:0">One line</p></body></html>'
    await page.evaluate((html) => (window as unknown as { mount: (h: string) => Promise<void> }).mount(html), body)
    const second = page
      .frames()
      .filter((f) => f !== page.mainFrame())
      .at(-1)!
    await second.waitForFunction(() => typeof (window as { doopShaders?: unknown }).doopShaders === 'object')
    await second.evaluate(() =>
      (window as unknown as { doopShaders: { settle: () => Promise<void> } }).doopShaders.settle(),
    )
    const sizes = await second.evaluate(() => ({
      layer: document.body.shadowRoot!.querySelector('.layer')!.getBoundingClientRect().height,
      body: document.body.getBoundingClientRect().height,
      viewport: innerHeight,
    }))
    expect(sizes.body).toBeLessThan(sizes.viewport)
    expect(sizes.layer).toBe(sizes.viewport)
    const html = (await page.evaluate(() =>
      (window as unknown as { snapshot: () => Promise<string | null> }).snapshot(),
    ))!
    expect(html).toMatch(/<img[^>]*min-height: ?100vh/)
  })
  /* create_shader's definitions: the GLSL in the head, drawn by the same loader through Paper's mount */
  const customDef = (id: string, body: string) =>
    `<script type="x-shader/x-fragment" data-doop-shader-def="${id}" data-doop-shader-meta='{"name":"${id}","description":"","moves":false,"params":[{"name":"paint","description":"","type":"color","default":"#00ff00"}]}'>
#version 300 es
precision mediump float;
uniform vec4 u_paint;
out vec4 fragColor;
void main() {
  ${body}
}
</scr` + `ipt>`

  it("draws a frame's own GLSL, and the definition comes back with the document", async () => {
    const own = await mountOwn(
      page2(
        customDef('flat-paint', 'fragColor = u_paint;'),
        `<section data-doop-shader="flat-paint" data-doop-shader-params='{"paint":"#ff0000"}' style="width:120px;height:80px;background:#00ffff"></section>`,
      ),
    )
    await own.evaluate(() =>
      (window as unknown as { doopShaders: { settle: () => Promise<void> } }).doopShaders.settle(),
    )
    const report = await own.evaluate(() =>
      (window as unknown as { doopShaders: { report: () => unknown[] } }).doopShaders.report(),
    )
    expect(report).toEqual([{ shader: 'flat-paint', ok: true, notes: [] }])
    const red = await own.evaluate(async () => {
      const el = document.querySelector('section')!
      const url = (window as unknown as { doopShaders: { pixels: (el: Element) => string | null } }).doopShaders.pixels(
        el,
      )
      if (!url) return null
      const img = new Image()
      img.src = url
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      return Array.from(ctx.getImageData(4, 4, 1, 1).data)
    })
    expect(red).toEqual([255, 0, 0, 255])
    const html = await page.evaluate(() => (window as unknown as { snapshot: () => Promise<string | null> }).snapshot())
    expect(html).toContain('data-doop-shader-def="flat-paint"')
    expect(html).toContain('fragColor = u_paint;')
  })

  it('settles a frame whose shader attribute is not an id', async () => {
    const own = await mountOwn(
      page2('', `<section data-doop-shader='a"b]' style="width:120px;height:80px;background:#00ffff"></section>`),
    )
    await own.evaluate(() =>
      (window as unknown as { doopShaders: { settle: () => Promise<void> } }).doopShaders.settle(),
    )
  })

  it('reports GLSL that does not compile, settles and keeps no canvas', async () => {
    const own = await mountOwn(
      page2(
        customDef('broken-paint', 'fragColor = u_pain;'),
        `<section data-doop-shader="broken-paint" style="width:120px;height:80px;background:#00ffff"></section>`,
      ),
    )
    await own.evaluate(() =>
      (window as unknown as { doopShaders: { settle: () => Promise<void> } }).doopShaders.settle(),
    )
    const state = await own.evaluate(() => ({
      report: (
        window as unknown as { doopShaders: { report: () => { ok: boolean; error?: string }[] } }
      ).doopShaders.report(),
      canvases: document.querySelector('section')!.shadowRoot?.querySelectorAll('canvas').length ?? 0,
    }))
    expect(state.report[0]?.ok).toBe(false)
    expect(state.report[0]?.error).toMatch(/u_pain/)
    expect(state.canvases).toBe(0)
  })
})

import { createServer } from 'node:http'
import JSZip from 'jszip'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import type { Frame } from '../shared/types.ts'
import { writeCanvaPptx } from '../server/canva/writePptx.ts'
import { reloadEnv } from '../server/env.ts'
import { findBrowserPath } from '../server/screenshot.ts'

function frame(content: string, background: string = '#fff7ef'): Frame {
  return {
    id: 'slide',
    canvasId: 'canvas',
    name: 'Our holiday table',
    width: 1080,
    height: 1350,
    x: 0,
    y: 0,
    createdAt: 1,
    updatedAt: 1,
    updatedBy: 'owner',
    html: `<!doctype html><html><body style="margin:0;background:${background}">${content}</body></html>`,
  }
}

describe('Canva PowerPoint export', () => {
  it('rejects mixed frame sizes before opening a browser', async () => {
    await expect(writeCanvaPptx([frame('a'), { ...frame('b'), width: 500 }])).rejects.toThrow('same size')
  })

  it.skipIf(!findBrowserPath())(
    'preserves page order and emits independent editable text, rectangles and pictures',
    async () => {
      const bytes = await sharp({ create: { width: 3, height: 2, channels: 3, background: '#209a20' } })
        .png()
        .toBuffer()
      const image = `<img alt="Cake" width="450" height="300" src="data:image/png;base64,${bytes.toString('base64')}">`
      const headline =
        '<p style="position: absolute; left: 64px; top: 400px; font: bold 64px Arial">Menu &amp; orders</p>'
      const rectangle =
        '<div style="position:absolute;left:64px;top:550px;height:4px;width:950px;background:#b14949"></div>'
      const deck = await JSZip.loadAsync(
        await writeCanvaPptx([frame(image + headline + rectangle), frame('Second slide')]),
      )
      const main = await deck.file('ppt/presentation.xml')?.async('string')
      const first = await deck.file('ppt/slides/slide1.xml')?.async('string')
      const second = await deck.file('ppt/slides/slide2.xml')?.async('string')
      expect(main).toContain('<p:sldSz cx="10287000" cy="12858750"/>')
      expect(first).toContain('<a:t>Menu &amp; orders</a:t>')
      expect(first).toContain('typeface="Arial"')
      expect(first).toContain('name="Cake"')
      expect(first).toContain('<a:srgbClr val="B14949"')
      expect(first).not.toContain('Rendered artwork')
      expect(second).toContain('<a:t>Second slide</a:t>')
    },
  )

  it.skipIf(!findBrowserPath())('keeps a cropped Doop asset editable via the asset endpoint', async () => {
    const bytes = await sharp({ create: { width: 3, height: 2, channels: 3, background: '#209a20' } })
      .png()
      .toBuffer()
    const server = createServer((req, res) => {
      if (req.url !== '/a/cake.png') {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' }).end(bytes)
    })
    try {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Expected a TCP port')
      vi.stubEnv('BETTER_AUTH_URL', `http://127.0.0.1:${address.port}`)
      reloadEnv()
      const asset =
        '<img alt="Cake" style="position:absolute;left:-60px;top:30px" width="120" height="60" src="/a/cake.png">'
      const deck = await JSZip.loadAsync(await writeCanvaPptx([frame(asset)]))
      const slide = await deck.file('ppt/slides/slide1.xml')?.async('string')
      expect(slide).toContain('name="Cake"')
      expect(slide).toContain('<a:ext cx="571500" cy="571500"')
      expect(slide).not.toContain('Rendered artwork')
    } finally {
      vi.unstubAllEnvs()
      reloadEnv()
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
    }
  })

  it.skipIf(!findBrowserPath())('retains text as an editable object above a rasterized CSS gradient', async () => {
    const withText = frame(
      '<p style="position:absolute;top:400px;color:#ff0000;font:96px Arial">Headline</p>',
      'linear-gradient(#111,#333)',
    )
    const warnings: string[] = []
    const deck = await JSZip.loadAsync(await writeCanvaPptx([withText], (warning) => warnings.push(warning)))
    expect(warnings).toEqual([
      'Our holiday table: Complex content was rendered as an image. Supported text remains editable.',
    ])
    const slide = await deck.file('ppt/slides/slide1.xml')?.async('string')
    expect(slide).toContain('Rendered artwork')
    expect(slide).toContain('<a:t>Headline</a:t>')
    const picture = await deck.file(/^ppt\/media\/.*\.png$/)[0]?.async('nodebuffer')
    expect(picture).toBeDefined()
    if (!picture) return
    const rgb = await sharp(picture).removeAlpha().raw().toBuffer()
    let redPixels = 0
    for (let i = 0; i < rgb.length; i += 3) {
      if ((rgb[i] ?? 0) > 100 && (rgb[i + 1] ?? 255) < 100) redPixels++
    }
    expect(redPixels).toBe(0)
  })
})

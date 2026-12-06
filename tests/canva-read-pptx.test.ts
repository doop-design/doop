import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { readCanvaPptx } from '../server/canva/readPptx.ts'

const fixtures = {
  red: '<a:solidFill><a:srgbClr val="FF0000"/></a:solidFill>',
  green: '<a:solidFill><a:srgbClr val="4A7125"/></a:solidFill>',
}

function xfrm(x: number, y: number, w: number, h: number) {
  return `<a:xfrm><a:off x="${x * 9525}" y="${y * 9525}"/><a:ext cx="${w * 9525}" cy="${h * 9525}"/></a:xfrm>`
}

function textbox(content: string) {
  return `<p:sp><p:spPr>${xfrm(12, 30, 100, 40)}</p:spPr><p:txBody>
    <a:bodyPr anchor="ctr" tIns="0" rIns="0" bIns="0" lIns="0"/>
    <a:p><a:pPr algn="l"/><a:r><a:rPr sz="1800" b="true" i="true">${fixtures.red}<a:latin typeface="Inter"/></a:rPr><a:t>${content}</a:t></a:r></a:p>
  </p:txBody></p:sp>`
}

function photo(ref: string) {
  return `<p:sp><p:nvSpPr><p:cNvPr descr="Test photo"/></p:nvSpPr><p:spPr>${xfrm(0, 0, 70, 100)}<a:blipFill>
    <a:blip r:embed="${ref}"/>
  </a:blipFill></p:spPr></p:sp>`
}

function slide(content: string) {
  return `<p:sld><p:cSld><p:bg><p:bgPr>${fixtures.green}</p:bgPr></p:bg><p:spTree>${content}</p:spTree></p:cSld></p:sld>`
}

async function fixture() {
  const zip = new JSZip()
  zip.file(
    'ppt/presentation.xml',
    `<p:presentation><p:sldIdLst><p:sldId r:id="b"/><p:sldId r:id="a"/></p:sldIdLst>
    <p:sldSz cx="3048000" cy="1905000"/></p:presentation>`,
  )
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<Relationships>
    <Relationship Id="a" Target="slides/slide1.xml"/><Relationship Id="b" Target="/ppt/slides/slide2.xml"/>
  </Relationships>`,
  )
  zip.file('ppt/slides/slide1.xml', slide(textbox('Outro slide')))
  zip.file(
    'ppt/slides/slide2.xml',
    slide(`<p:grpSp><p:grpSpPr>
    <a:xfrm><a:off x="285750" y="476250"/><a:ext cx="952500" cy="952500"/><a:chOff x="0" y="0"/><a:chExt cx="1905000" cy="1905000"/></a:xfrm>
  </p:grpSpPr>${photo('photo')}${textbox('Olá &#x1F381; &amp; &lt;script&gt;')}${photo('external')}</p:grpSp>`),
  )
  zip.file(
    'ppt/slides/_rels/slide2.xml.rels',
    `<Relationships><Relationship Id="photo" Target="../media/image.png"/>
    <Relationship Id="external" TargetMode="External" Target="https://invalid.example/picture.png"/>
  </Relationships>`,
  )
  zip.file(
    'ppt/media/image.png',
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==',
      'base64',
    ),
  )
  return zip
}

describe('Canva PPTX import', () => {
  it('keeps presentation order, media, transformed geometry and escaped editable text', async () => {
    const zip = await fixture()
    const pages = await readCanvaPptx(await zip.generateAsync({ type: 'nodebuffer' }))
    expect(pages.map(({ width, height }) => [width, height])).toEqual([
      [320, 200],
      [320, 200],
    ])
    const first = pages[0]?.html ?? ''
    expect(first).toContain('body{background:#4A7125}')
    expect(first).toContain('left:30px;top:50px;width:35px;height:50px')
    expect(first).toContain('left:36px;top:65px;width:50px;height:20px')
    expect(first).toContain('alt="Test photo" src="data:image/png;base64,')
    expect(first).toContain(
      'font-family:&quot;Inter&quot;,sans-serif;font-size:24px;color:#FF0000;font-weight:700;font-style:italic',
    )
    expect(first).toContain('Olá 🎁 &amp; &lt;script&gt;')
    expect(first.indexOf('<img')).toBeLessThan(first.indexOf('Olá'))
    expect(first).not.toContain('<script>')
    expect(first).not.toContain('invalid.example')
    expect(pages[1]?.html).toContain('Outro slide')
  })

  it('uses native Canva page sizes and reports omitted elements without leaking external URLs', async () => {
    const zip = await fixture()
    const warnings: string[] = []
    const [first, second] = await readCanvaPptx(await zip.generateAsync({ type: 'nodebuffer' }), {
      pageSizes: [{ width: 320, height: 201 }],
      onWarning: (warning) => warnings.push(warning),
    })
    expect(first).toMatchObject({ width: 320, height: 201 })
    expect(second).toMatchObject({ width: 320, height: 200 })
    expect(warnings).toEqual(['Some images use a format or external link that could not be imported.'])
  })

  it('stores media outside the frame once per byte-identical asset', async () => {
    const zip = await fixture()
    zip.file('ppt/slides/slide2.xml', slide(photo('photo') + photo('photo')))
    const mimeTypes: string[] = []
    const pages = await readCanvaPptx(await zip.generateAsync({ type: 'nodebuffer' }), {
      storeAsset: async (bytes, mime) => {
        expect(bytes.readUInt32BE(0)).toBe(0x89504e47)
        mimeTypes.push(mime)
        return '/assets/fixture.png'
      },
    })
    expect(mimeTypes).toEqual(['image/png'])
    expect(pages[0]?.html.match(/\/assets\/fixture\.png/g)).toHaveLength(2)
    expect(pages[0]?.html).not.toContain('base64')
  })

  it('rejects entity declarations and oversized inflated XML', async () => {
    const zip = await fixture()
    zip.file('ppt/slides/slide2.xml', '<!DOCTYPE p:sld [<!ENTITY x "inline">]>' + slide(textbox('&x;')))
    await expect(readCanvaPptx(await zip.generateAsync({ type: 'nodebuffer' }))).rejects.toThrow(/Unsafe XML/)
    zip.file('ppt/slides/slide2.xml', slide(textbox('x'.repeat(4_000_001))))
    await expect(
      readCanvaPptx(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })),
    ).rejects.toThrow(/size limit/)
  })
})

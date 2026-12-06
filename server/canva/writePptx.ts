import pptxgen from 'pptxgenjs'
import type { Frame } from '../../shared/types.ts'
import { MAX_RENDER_PIXELS } from '../../shared/exportScale.ts'
import { MAX_CANVA_FRAMES } from '../../shared/canvaLimits.ts'
import { frameViewport, loadFramePage } from '../screenshot.ts'
import { env } from '../env.ts'

type Box = { x: number; y: number; w: number; h: number }
type Color = { hex: string; opacity: number }
type TextLayer = Box & {
  kind: 'text'
  value: string
  color: Color
  face: string
  size: number
  spacing: number
  bold: boolean
  italic: boolean
  underline: boolean
}
type PictureLayer = Box & { kind: 'picture'; data: string; alt: string }
type ShapeLayer = Box & { kind: 'shape'; color: Color }
type Layer = TextLayer | PictureLayer | ShapeLayer

interface SlideLayers {
  layers: Layer[]
  rasterizedGraphics: boolean
}

const EXPORT_CONTROL_LIMITS = {
  elements: 2000,
  images: 100,
  textCharacters: 12_000,
  rasterBytes: 16 * 1024 * 1024,
}
const MAX_PICTURE_BYTES = 48 * 1024 * 1024

/** @isolated - Gather rendered HTML as PowerPoint-compatible objects using only browser APIs. */
async function measureSlide(
  width: number,
  height: number,
  limits: typeof EXPORT_CONTROL_LIMITS,
  assetOrigin: string,
): Promise<SlideLayers> {
  const layers: (Layer | Promise<PictureLayer | undefined>)[] = []
  const liveRanges: Range[] = []
  const measure = document.createElement('canvas').getContext('2d')
  const base = document.createRange()
  const frame = { left: 0, top: 0, right: width, bottom: height }
  const root = getComputedStyle(document.documentElement)
  let rasterizedGraphics = false
  let textCharacters = 0
  let imageBytes = 0
  let imageCount = 0

  type Clip = typeof frame
  type Paint = { opacity: number; rasterOnly: boolean; clip: Clip }

  function color(value: string, opacity = 1): Color {
    if (!measure) return { hex: '000000', opacity: 0 }
    measure.fillStyle = '#000000'
    measure.fillStyle = value
    const hex = measure.fillStyle
    if (hex.startsWith('#')) return { hex: hex.slice(1).toUpperCase(), opacity }
    const legacy = /^rgba?\((.*)\)$/.exec(hex)
    let channels = legacy?.[1]?.split(',').map(Number)
    if (!channels) {
      measure.clearRect(0, 0, 1, 1)
      measure.fillRect(0, 0, 1, 1)
      const [r, g, b, a = 0] = measure.getImageData(0, 0, 1, 1).data
      channels = [r ?? 0, g ?? 0, b ?? 0, a / 255]
    }
    const [r = 0, g = 0, b = 0, a = 1] = channels
    return {
      hex: [r, g, b]
        .map((v) => Math.round(v).toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase(),
      opacity: a * opacity,
    }
  }

  function visible(rect: DOMRect, clip: Clip): boolean {
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.right > clip.left &&
      rect.bottom > clip.top &&
      rect.left < clip.right &&
      rect.top < clip.bottom
    )
  }

  function clipped(rect: DOMRect, clip: Clip): boolean {
    return (
      rect.left < clip.left - 0.25 ||
      rect.top < clip.top - 0.25 ||
      rect.right > clip.right + 0.25 ||
      rect.bottom > clip.bottom + 0.25
    )
  }

  function rectangle(rect: DOMRect, clip: Clip): Box {
    const x = Math.max(rect.left, clip.left)
    const y = Math.max(rect.top, clip.top)
    return { x, y, w: Math.min(rect.right, clip.right) - x, h: Math.min(rect.bottom, clip.bottom) - y }
  }

  function primaryFont(value: string): string {
    const name =
      value
        .split(',')[0]
        ?.trim()
        .replace(/^['"]|['"]$/g, '') || 'Arial'
    if (name === 'serif') return 'Times New Roman'
    if (name === 'monospace') return 'Courier New'
    if (['system-ui', '-apple-system', 'sans-serif', 'BlinkMacSystemFont'].includes(name)) return 'Arial'
    return name
  }

  function putText(node: Text, style: CSSStyleDeclaration, paint: Paint, underline: boolean) {
    if (!measure || !node.data.trim() || paint.opacity === 0) return
    textCharacters += node.length

    const size = Number.parseFloat(style.fontSize)
    const ink = color(style.color, paint.opacity)
    const fill = color(style.webkitTextFillColor, paint.opacity)
    if (!size || (!ink.opacity && !fill.opacity)) return
    if (
      textCharacters > limits.textCharacters ||
      paint.rasterOnly ||
      style.direction === 'rtl' ||
      style.writingMode !== 'horizontal-tb' ||
      (style.webkitTextFillColor !== style.color && fill.hex !== ink.hex) ||
      style.textShadow !== 'none' ||
      Number.parseFloat(style.webkitTextStrokeWidth) > 0
    ) {
      rasterizedGraphics = true
      return
    }

    const face = primaryFont(style.fontFamily)
    const italic = style.fontStyle !== 'normal'
    const bold = Number(style.fontWeight) >= 600
    measure.font = `${italic ? 'italic' : 'normal'} ${style.fontWeight} ${size}px ${style.fontFamily}`
    const metrics = measure.measureText('Mg')
    const ascent = metrics.fontBoundingBoxAscent
    const descent = metrics.fontBoundingBoxDescent
    const baselineOffset = (ascent - descent) / 2
    const spacing = Number.parseFloat(style.letterSpacing) || 0
    const ranges: Range[] = []
    const lines: TextLayer[] = []

    function pushLine(start: number, end: number) {
      const value = node.data.slice(start, end).replace(/[\t\r\n ]+/g, ' ')
      if (!value.trim()) return
      const range = new Range()
      range.setStart(node, start)
      range.setEnd(node, end)
      const rect = range.getBoundingClientRect()
      if (!visible(rect, paint.clip)) return
      if (clipped(rect, paint.clip)) {
        rasterizedGraphics = true
        return
      }
      const w = Math.max(rect.width, size * 0.4)
      const h = Math.max(rect.height, size * 1.4)
      lines.push({
        kind: 'text',
        value:
          style.textTransform === 'uppercase'
            ? value.toLocaleUpperCase()
            : style.textTransform === 'lowercase'
              ? value.toLocaleLowerCase()
              : value,
        x: rect.left,
        y: rect.top + rect.height / 2 - h / 2,
        w,
        h,
        color: fill,
        face,
        size,
        spacing,
        bold,
        italic,
        underline,
      })
      // A Range box and a PowerPoint text box both use the font's line metrics, but Canva normalizes these faces.
      const line = lines.at(-1)
      if (line) {
        const normalizedBaseline = /tt ramillas/i.test(face)
          ? size * 0.344
          : /coco gothic/i.test(face)
            ? size * 0.265
            : baselineOffset
        line.y += baselineOffset - normalizedBaseline
      }
      ranges.push(range)
    }

    base.selectNodeContents(node)
    const rects = base.getClientRects()
    if (rects.length === 1) {
      pushLine(0, node.length)
    } else {
      let start = 0
      let previousY: number | undefined
      for (let i = 0; i < node.length; i++) {
        base.setStart(node, i)
        base.setEnd(node, i + 1)
        const glyph = base.getBoundingClientRect()
        if (!glyph.width) continue
        if (previousY !== undefined && Math.abs(glyph.y - previousY) > 1) {
          pushLine(start, i)
          start = i
        }
        previousY = glyph.y
      }
      pushLine(start, node.length)
    }
    layers.push(...lines)
    liveRanges.push(...ranges)
  }

  function putImage(el: HTMLImageElement, rect: DOMRect, style: CSSStyleDeclaration, paint: Paint) {
    if (
      ++imageCount > limits.images ||
      !el.complete ||
      !el.naturalWidth ||
      !el.naturalHeight ||
      paint.rasterOnly ||
      paint.opacity !== 1 ||
      style.borderRadius !== '0px' ||
      style.padding !== '0px' ||
      style.objectFit !== 'fill'
    ) {
      rasterizedGraphics = true
      return
    }
    layers.push(picture(el, rect, rectangle(rect, paint.clip)))
  }

  async function picture(el: HTMLImageElement, imageBox: DOMRect, rect: Box): Promise<PictureLayer | undefined> {
    const alt = el.alt.slice(0, 300)
    const cropped = rect.w !== imageBox.width || rect.h !== imageBox.height
    if (!cropped && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/i.test(el.currentSrc)) {
      imageBytes += el.currentSrc.length * 0.75
      if (imageBytes <= limits.rasterBytes) return { kind: 'picture', data: el.currentSrc, alt, ...rect }
      rasterizedGraphics = true
      return
    }
    const copy = document.createElement('canvas')
    const scaleX = el.naturalWidth / imageBox.width
    const scaleY = el.naturalHeight / imageBox.height
    const sourceWidth = rect.w * scaleX
    const sourceHeight = rect.h * scaleY
    copy.width = Math.max(1, Math.round(Math.min(sourceWidth, rect.w * 2)))
    copy.height = Math.max(1, Math.round(Math.min(sourceHeight, rect.h * 2)))
    const context = copy.getContext('2d')
    if (!context || copy.width * copy.height > 16_000_000) {
      rasterizedGraphics = true
      return
    }
    try {
      const url = new URL(el.currentSrc)
      let image = el
      // The renderer is about:blank. Local Doop assets opt into CORS, so decode them in an anonymous image.
      if (url.origin === assetOrigin && url.pathname.startsWith('/a/')) {
        image = new Image()
        image.crossOrigin = 'anonymous'
        image.src = el.currentSrc
        const ready = await Promise.race([
          image.decode().then(() => true),
          new Promise<false>((resolve) => setTimeout(() => resolve(false), 3000)),
        ])
        if (!ready) throw new Error('The image did not load.')
      }
      context.drawImage(
        image,
        (rect.x - imageBox.left) * scaleX,
        (rect.y - imageBox.top) * scaleY,
        sourceWidth,
        sourceHeight,
        0,
        0,
        copy.width,
        copy.height,
      )
      const data = copy.toDataURL('image/png')
      imageBytes += data.length * 0.75
      if (imageBytes <= limits.rasterBytes) return { kind: 'picture', data, alt, ...rect }
    } catch {
      // A cross-origin image paints normally even when the browser cannot expose its bytes.
    }
    rasterizedGraphics = true
  }

  const all = document.querySelectorAll('*')
  if (all.length > limits.elements) return { layers: [], rasterizedGraphics: true }

  function visit(el: Element, parent: Paint, inheritedUnderline: boolean) {
    if (['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'HEAD'].includes(el.tagName)) return
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.contentVisibility === 'hidden') return
    const opacity = parent.opacity * Number(style.opacity)
    if (!opacity) return
    const rect = el.getBoundingClientRect()
    const propagatesBackground =
      el === document.documentElement ||
      (el === document.body && root.backgroundImage === 'none' && color(root.backgroundColor).opacity === 0)
    const box = propagatesBackground ? new DOMRect(0, 0, width, height) : rect
    const draw = style.visibility === 'visible' && visible(box, parent.clip)
    const transform =
      style.transform !== 'none' || style.rotate !== 'none' || style.scale !== 'none' || style.translate !== 'none'
    const effect =
      style.filter !== 'none' ||
      style.backdropFilter !== 'none' ||
      style.mixBlendMode !== 'normal' ||
      style.clipPath !== 'none' ||
      style.maskImage !== 'none'
    const rasterOnly = parent.rasterOnly || transform || effect
    const clip = {
      left: style.overflowX === 'visible' ? parent.clip.left : Math.max(parent.clip.left, rect.left + el.clientLeft),
      top: style.overflowY === 'visible' ? parent.clip.top : Math.max(parent.clip.top, rect.top + el.clientTop),
      right:
        style.overflowX === 'visible'
          ? parent.clip.right
          : Math.min(parent.clip.right, rect.left + el.clientLeft + el.clientWidth),
      bottom:
        style.overflowY === 'visible'
          ? parent.clip.bottom
          : Math.min(parent.clip.bottom, rect.top + el.clientTop + el.clientHeight),
    }
    const paint = { opacity, rasterOnly, clip }
    if (draw) {
      const background = color(style.backgroundColor, opacity)
      const border =
        Number.parseFloat(style.borderTopWidth) > 0 ||
        Number.parseFloat(style.borderBottomWidth) > 0 ||
        Number.parseFloat(style.borderLeftWidth) > 0 ||
        Number.parseFloat(style.borderRightWidth) > 0
      const decoration =
        border ||
        style.outlineStyle !== 'none' ||
        style.backgroundImage !== 'none' ||
        style.boxShadow !== 'none' ||
        ['::before', '::after'].some((part) => !['none', 'normal'].includes(getComputedStyle(el, part).content))
      if (decoration || rasterOnly || (background.opacity > 0 && style.borderRadius !== '0px'))
        rasterizedGraphics = true
      if (background.opacity > 0 && style.borderRadius === '0px') {
        layers.push({ kind: 'shape', color: background, ...rectangle(box, parent.clip) })
      }
      if (el instanceof HTMLImageElement) putImage(el, rect, style, { ...paint, clip: parent.clip })
      else if (
        el instanceof SVGElement ||
        [
          'VIDEO',
          'CANVAS',
          'IFRAME',
          'OBJECT',
          'EMBED',
          'INPUT',
          'SELECT',
          'TEXTAREA',
          'HR',
          'METER',
          'PROGRESS',
        ].includes(el.tagName)
      ) {
        rasterizedGraphics = true
        return
      }
    }

    const underline = inheritedUnderline || style.textDecorationLine.includes('underline')
    const children = Array.from(el.childNodes).sort((a, b) => {
      const z = (n: Node) => (n instanceof Element ? Number.parseInt(getComputedStyle(n).zIndex, 10) || 0 : 0)
      return z(a) - z(b)
    })
    for (const child of children) {
      if (child instanceof Text && style.visibility === 'visible') putText(child, style, paint, underline)
      else if (child instanceof Element) visit(child, paint, underline)
    }
  }

  visit(document.documentElement, { opacity: 1, rasterOnly: false, clip: frame }, false)

  const resolved = (await Promise.all(layers.map((layer) => Promise.resolve(layer)))).filter(
    (layer) => layer !== undefined,
  )
  if (rasterizedGraphics && liveRanges.length) {
    if (!CSS.highlights || typeof Highlight === 'undefined') return { layers: [], rasterizedGraphics }
    // Custom Highlights hide just the extracted glyphs; the DOM, layout, images and backgrounds stay intact.
    const mask = document.createElement('style')
    mask.textContent = '::highlight(doop-canva-text) { color: transparent; text-shadow: none }'
    document.head.append(mask)
    CSS.highlights.set('doop-canva-text', new Highlight(...liveRanges))
  }
  return {
    layers: rasterizedGraphics ? resolved.filter((layer) => layer.kind === 'text') : resolved,
    rasterizedGraphics,
  }
}

type ExportWarning = (message: string) => void

function xmlText(value: string) {
  return Array.from(value)
    .filter((character) => {
      const code = character.codePointAt(0) ?? 0
      return (
        code === 9 ||
        code === 10 ||
        code === 13 ||
        (code >= 32 && code <= 0xd7ff) ||
        (code >= 0xe000 && code <= 0xfffd) ||
        code >= 0x10000
      )
    })
    .join('')
}

function xmlAttribute(value: string) {
  // pptxgenjs escapes native text and object names, but inserts fontFace into XML verbatim.
  return xmlText(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

async function convertFrame(frame: Frame, slide: pptxgen.Slide, deck: pptxgen, onWarning?: ExportWarning) {
  const { page, close } = await loadFramePage(frame)
  const { width, height } = frameViewport(frame.width, frame.height)
  const inches = (px: number) => px / 96
  const shape = ({ x, y, w, h }: Box) => ({ x: inches(x), y: inches(y), w: inches(w), h: inches(h) })
  try {
    await page.setViewport(frameViewport(width, height))
    const { layers, rasterizedGraphics } = await page.evaluate(
      measureSlide,
      width,
      height,
      EXPORT_CONTROL_LIMITS,
      new URL(env.BETTER_AUTH_URL).origin,
    )
    let pictureBytes = 0
    if (rasterizedGraphics) {
      const data = await page.screenshot({ type: 'png', encoding: 'base64' })
      slide.addImage({
        data: `image/png;base64,${data}`,
        ...shape({ x: 0, y: 0, w: width, h: height }),
        objectName: 'Rendered artwork',
      })
      pictureBytes += data.length * 0.75
      const warning = 'Complex content was rendered as an image. Supported text remains editable.'
      slide.addNotes(warning)
      onWarning?.(`${frame.name}: ${warning}`)
    }
    for (const layer of layers) {
      const position = shape(layer)
      if (layer.kind === 'picture') {
        pictureBytes += layer.data.length * 0.75
        const altText = xmlText(layer.alt)
        slide.addImage({ ...position, data: layer.data, altText, objectName: altText || 'Picture' })
      } else if (layer.kind === 'shape') {
        slide.addShape(deck.ShapeType.rect, {
          ...position,
          line: { type: 'none' },
          fill: { color: layer.color.hex, transparency: (1 - layer.color.opacity) * 100 },
        })
      } else {
        slide.addText(xmlText(layer.value), {
          ...position,
          // A little room for font substitution and the italic overhang. CSS supplies the visual starting point.
          w: position.w + inches(layer.size * 0.45),
          fontSize: layer.size * 0.75 * (/coco gothic/i.test(layer.face) ? 1.006 : 1),
          charSpacing: layer.spacing * 0.75,
          fontFace: xmlAttribute(layer.face.slice(0, 120)),
          margin: 0,
          valign: 'middle',
          wrap: false,
          isTextBox: true,
          bold: layer.bold,
          italic: layer.italic,
          underline: layer.underline ? { style: 'sng' } : undefined,
          color: layer.color.hex,
          transparency: (1 - layer.color.opacity) * 100,
        })
      }
    }
    return pictureBytes
  } finally {
    await close()
  }
}

export async function writeCanvaPptx(frames: readonly Frame[], onWarning?: ExportWarning): Promise<Buffer> {
  const first = frames[0]
  if (!first) throw new Error('Select at least one frame to export to Canva.')
  if (frames.length > MAX_CANVA_FRAMES)
    throw new Error(`Canva export supports up to ${MAX_CANVA_FRAMES} frames at a time.`)
  const snapshots = frames.map((frame) => ({ ...frame }))
  const { width, height } = frameViewport(first.width, first.height)
  if (width * height > MAX_RENDER_PIXELS || Math.max(width, height) > 5376) {
    throw new Error('The selected frames are too large to export as a PowerPoint.')
  }
  if (snapshots.some((frame) => Math.round(frame.width) !== width || Math.round(frame.height) !== height)) {
    throw new Error('Select frames of the same size to export them as one Canva design.')
  }
  const deck = new pptxgen()
  deck.defineLayout({ name: 'Doop', width: width / 96, height: height / 96 })
  deck.layout = 'Doop'
  deck.title = first.name
  let pictureBytes = 0
  for (const frame of snapshots) {
    pictureBytes += await convertFrame(frame, deck.addSlide(), deck, onWarning)
    if (pictureBytes > MAX_PICTURE_BYTES)
      throw new Error('Export fewer frames to stay within the Canva transfer size limit.')
  }
  const bytes = await deck.write({ outputType: 'nodebuffer', compression: true })
  if (!Buffer.isBuffer(bytes)) throw new Error('Could not write the Canva export.')
  return bytes
}

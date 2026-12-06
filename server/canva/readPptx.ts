import { MAX_CANVA_FRAMES } from '../../shared/canvaLimits.ts'
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { Readable } from 'node:stream'
import JSZip from 'jszip'
import { XMLParser } from 'fast-xml-parser'
import { MAX_FRAME_HTML_BYTES } from '../limits.ts'

const EMU_PER_PIXEL = 9525
const MAX_DECK_BYTES = 50_000_000
const MAX_XML_BYTES = 4_000_000
const MAX_MEDIA_BYTES = 2_200_000
const MAX_EXPANDED_BYTES = 80_000_000

type Xml = { name: string; attrs: Record<string, string>; text: string; children: Xml[] }
type Font = { path: string; family: string; weight: string; style: string }
type Matrix = readonly [number, number, number, number, number, number]
type Box = { x: number; y: number; w: number; h: number }
type Slide = { width: number; height: number; html: string }
type AssetSink = (bytes: Buffer, mime: string) => Promise<string>
type ReadOptions = {
  storeAsset?: AssetSink
  pageSizes?: Pick<Slide, 'width' | 'height'>[]
  onWarning?: (warning: string) => void
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  preserveOrder: true,
  parseTagValue: false,
  trimValues: false,
  processEntities: false,
  maxNestedTags: 64,
})

function xmlEntity(value: string) {
  const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' }
  return value.replace(/&(amp|quot|apos|lt|gt|#[0-9]+|#x[\da-fA-F]+);/g, (all: string, entity: string) => {
    if (entity === 'amp' || entity === 'quot' || entity === 'apos' || entity === 'lt' || entity === 'gt') {
      return entities[entity]
    }
    const code = entity.startsWith('#x') ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1))
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : all
  })
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v))
}

function decodeXml(input: unknown, depth = 0): Xml[] {
  if (!Array.isArray(input) || depth > 64) return []
  const children: Xml[] = []
  for (const raw of input) {
    if (!isRecord(raw)) continue
    const attrs: Record<string, string> = Object.create(null)
    if (isRecord(raw[':@'])) {
      for (const [key, value] of Object.entries(raw[':@'])) {
        if (typeof value === 'string') attrs[key] = xmlEntity(value)
      }
    }
    for (const [name, value] of Object.entries(raw)) {
      if (name === '#text' && typeof value === 'string') {
        children.push({ name, attrs, text: xmlEntity(value), children: [] })
      } else if (name !== ':@' && !name.startsWith('?') && Array.isArray(value)) {
        const nodes = decodeXml(value, depth + 1)
        children.push({
          name: name.split(':').at(-1) ?? name,
          attrs,
          text: nodes
            .filter((n) => n.name === '#text')
            .map((n) => n.text)
            .join(''),
          children: nodes,
        })
      }
    }
  }
  return children
}

const child = (xml: Xml | undefined, name: string) => xml?.children.find((node) => node.name === name)
const num = (value: string | undefined, fallback = 0) => {
  const n = value === undefined || value === '' ? fallback : Number(value)
  return Number.isFinite(n) && Math.abs(n) < 1_000_000_000 ? n : fallback
}
const html = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
// The escaped control range prevents untrusted XML strings from breaking CSS syntax.
const cssString = (value: string) =>
  // oxlint-disable-next-line eslint/no-control-regex
  '"' + value.replace(/["\\<>\u0000-\u001f]/g, (ch) => '\\' + ch.codePointAt(0)?.toString(16) + ' ') + '"'
const px = (value: number) => `${Number(value.toFixed(4))}px`
const on = (value: string | undefined) => value === '1' || value === 'true'

function relationships(xml: Xml | undefined, source: string) {
  const paths = new Map<string, string>()
  for (const rel of xml?.children ?? []) {
    const { Id, Target, TargetMode } = rel.attrs
    if (!Id || !Target || TargetMode === 'External' || /[\\:#?]/.test(Target) || Target.startsWith('//')) continue
    const path = Target.startsWith('/') ? posix.normalize(Target).slice(1) : posix.join(posix.dirname(source), Target)
    if (path.startsWith('ppt/')) paths.set(Id, path)
  }
  return paths
}

function relsPath(path: string) {
  return posix.join(posix.dirname(path), '_rels', posix.basename(path) + '.rels')
}

function svgGeometry(shape: Xml | undefined) {
  const type = child(shape, 'prstGeom')?.attrs.prst
  return type === 'ellipse' ? 'border-radius:50%;' : type === 'roundRect' ? 'border-radius:12%;' : ''
}

function color(element: Xml | undefined, theme: Map<string, string>) {
  const direct = child(element, 'srgbClr')
  const scheme = child(element, 'schemeClr')
  const mapped = theme.get(scheme?.attrs.val ?? '')
  const rgb = direct?.attrs.val ?? mapped
  if (!rgb || !/^[0-9a-f]{6}$/i.test(rgb)) return ''
  const alpha = child(direct ?? scheme, 'alpha')
  const opacity = num(alpha?.attrs.val, 100000) / 100000
  return opacity === 1
    ? `#${rgb}`
    : `#${rgb}${Math.round(Math.min(1, Math.max(0, opacity)) * 255)
        .toString(16)
        .padStart(2, '0')}`
}

function themeColors(theme: Xml | undefined) {
  const colors = new Map<string, string>()
  for (const entry of child(child(theme, 'themeElements'), 'clrScheme')?.children ?? []) {
    const v = child(entry, 'srgbClr')?.attrs.val ?? child(entry, 'sysClr')?.attrs.lastClr
    if (v && /^[\da-f]{6}$/i.test(v)) colors.set(entry.name, v)
  }
  for (const [alias, key] of [
    ['tx1', 'dk1'],
    ['tx2', 'dk2'],
    ['bg1', 'lt1'],
    ['bg2', 'lt2'],
  ]) {
    const value = key ? colors.get(key) : undefined
    if (value && alias) colors.set(alias, value)
  }
  return colors
}

const identity: Matrix = [1, 0, 0, 1, 0, 0]

function compose(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ]
}

function box(node: Xml, groupChild = false): Box {
  const off = child(node, groupChild ? 'chOff' : 'off')?.attrs
  const ext = child(node, groupChild ? 'chExt' : 'ext')?.attrs
  return {
    x: num(off?.x) / EMU_PER_PIXEL,
    y: num(off?.y) / EMU_PER_PIXEL,
    w: num(ext?.cx) / EMU_PER_PIXEL,
    h: num(ext?.cy) / EMU_PER_PIXEL,
  }
}

function aroundCenter(t: Xml, f: Box): Matrix {
  const rad = (num(t.attrs.rot) * Math.PI) / 10_800_000
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const h = on(t.attrs.flipH) ? -1 : 1
  const v = on(t.attrs.flipV) ? -1 : 1
  const x = f.x + f.w / 2
  const y = f.y + f.h / 2
  return [cos * h, sin * h, -sin * v, cos * v, x - cos * h * x + sin * v * y, y - sin * h * x - cos * v * y]
}

function groupMatrix(t: Xml, parent: Matrix) {
  const outer = box(t)
  const inner = box(t, true)
  if (inner.w <= 0 || inner.h <= 0) return parent
  const sx = outer.w / inner.w
  const sy = outer.h / inner.h
  return compose(
    parent,
    compose(aroundCenter(t, outer), [sx, 0, 0, sy, outer.x - inner.x * sx, outer.y - inner.y * sy]),
  )
}

function geometry(t: Xml, parent: Matrix) {
  const f = box(t)
  const m = compose(parent, aroundCenter(t, f))
  const sx = Math.hypot(m[0], m[1]) || 1
  const sy = Math.hypot(m[2], m[3]) || 1
  const x = f.x + f.w / 2
  const y = f.y + f.h / 2
  const left = m[0] * x + m[2] * y + m[4] - (f.w * sx) / 2
  const top = m[1] * x + m[3] * y + m[5] - (f.h * sy) / 2
  const angle = (Math.atan2(m[1], m[0]) * 180) / Math.PI
  const flip = m[0] * m[3] - m[1] * m[2] < 0
  const transform = angle || flip ? `transform:rotate(${Number(angle.toFixed(5))}deg)${flip ? ' scaleY(-1)' : ''};` : ''
  return {
    sx,
    sy,
    style: `position:absolute;left:${px(left)};top:${px(top)};width:${px(f.w * sx)};height:${px(f.h * sy)};${transform}`,
  }
}

function fontName(value: string | undefined) {
  // Keep font names as CSS string literals. Theme placeholders use the generic fallback.
  return value && !value.startsWith('+') ? value.slice(0, 120) : 'Arial'
}

function textMarkup(body: Xml, scale: number, theme: Map<string, string>, fontsUsed: Set<string>) {
  const bp = child(body, 'bodyPr')?.attrs
  const anchor = bp?.anchor === 'ctr' ? 'center' : bp?.anchor === 'b' ? 'flex-end' : 'flex-start'
  const inset = (name: string, fallback: number) => px((scale * num(bp?.[name], fallback)) / EMU_PER_PIXEL)
  const paragraphs = body.children.filter((n) => n.name === 'p')
  const lines = paragraphs.map((paragraph) => {
    const pp = child(paragraph, 'pPr')
    const values = pp?.attrs
    const defaults = child(pp, 'defRPr')
    const alignment =
      values?.algn === 'ctr' ? 'center' : values?.algn === 'r' ? 'right' : values?.algn === 'just' ? 'justify' : 'left'
    const spacing = child(pp, 'lnSpc')
    const points = child(spacing, 'spcPts')
    const pct = child(spacing, 'spcPct')
    const runs = paragraph.children.filter((r) => r.name === 'r' || r.name === 'fld' || r.name === 'br')
    let largestSize = 0
    let baselineStyles = ''
    const spans = runs.map((run) => {
      if (run.name === 'br') return '<br>'
      const rp = child(run, 'rPr')
      const attr = { ...defaults?.attrs, ...rp?.attrs }
      const font = fontName(child(rp, 'latin')?.attrs.typeface ?? child(defaults, 'latin')?.attrs.typeface)
      fontsUsed.add(font)
      // Canva exports text sizes in slide points even inside its scaled wrapper groups.
      const size = num(attr.sz, 1800) / 75
      const foreground = color(child(rp, 'solidFill') ?? child(defaults, 'solidFill'), theme) || '#000000'
      const styles = [
        `font-family:${cssString(font)},sans-serif`,
        `font-size:${px(size)}`,
        `color:${foreground}`,
        `font-weight:${on(attr.b) ? '700' : '400'}`,
        `font-style:${on(attr.i) ? 'italic' : 'normal'}`,
      ]
      if (size > largestSize) {
        largestSize = size
        baselineStyles = [styles[0], styles[1], styles[3], styles[4]].join(';')
      }
      if (!attr.kern || size * 75 < num(attr.kern)) styles.push('font-kerning:none')
      if (attr.spc) styles.push(`letter-spacing:${px(num(attr.spc) / 75)}`)
      if (attr.u && attr.u !== 'none') styles.push('text-decoration:underline')
      return `<span style="${html(styles.join(';'))}">${html(child(run, 't')?.text ?? '')}</span>`
    })
    const line = points
      ? px(num(points.attrs.val) / 75)
      : pct
        ? px(((largestSize || 16) * num(pct.attrs.val, 100000)) / 100000)
        : px((largestSize || 16) * 1.2)
    return `<p style="margin:0;${html(baselineStyles)};text-align:${alignment};line-height:${line};white-space:${bp?.wrap === 'none' ? 'pre' : 'pre-wrap'}">${spans.join('') || '<br>'}</p>`
  })
  return `<div style="position:absolute;inset:${inset('tIns', 45720)} ${inset('rIns', 91440)} ${inset('bIns', 45720)} ${inset('lIns', 91440)};display:flex;flex-direction:column;justify-content:${anchor}">${lines.join('')}</div>`
}

function embeddedFonts(doc: Xml, rels: Map<string, string>): Font[] {
  const faces: Font[] = []
  for (const entry of child(doc, 'embeddedFontLst')?.children ?? []) {
    const family = fontName(child(entry, 'font')?.attrs.typeface)
    for (const variant of entry.children) {
      const path = rels.get(variant.attrs['r:id'] ?? '')
      if (!path?.startsWith('ppt/fonts/')) continue
      faces.push({
        family,
        path,
        style: /italic/i.test(variant.name) || /\bitalics?\b/i.test(family) ? 'italic' : 'normal',
        weight: /bold/i.test(variant.name) || /\bbold\b/i.test(family) ? '700' : '400',
      })
    }
  }
  return faces
}

function makeReader(zip: JSZip) {
  let total = 0
  const cached = new Map<string, Buffer>()
  return async function read(path: string, limit: number): Promise<Buffer | undefined> {
    const previous = cached.get(path)
    if (previous && previous.length <= limit) return previous
    const entry = zip.file(path)
    if (!entry) return undefined
    const chunks: Buffer[] = []
    let size = 0
    const stream = new Readable().wrap(entry.nodeStream())
    for await (const raw of stream) {
      if (!Buffer.isBuffer(raw)) throw new Error('Invalid PPTX archive data')
      size += raw.length
      total += raw.length
      if (size > limit || total > MAX_EXPANDED_BYTES) {
        stream.destroy()
        throw new Error('The Canva presentation exceeds the import size limit')
      }
      chunks.push(raw)
    }
    const bytes = Buffer.concat(chunks)
    if (path.startsWith('ppt/fonts/')) cached.set(path, bytes)
    return bytes
  }
}

type Reader = ReturnType<typeof makeReader>

async function readXml(read: Reader, path: string) {
  const value = (await read(path, MAX_XML_BYTES))?.toString('utf8')
  if (!value) return undefined
  if (/<!DOCTYPE|<!ENTITY/i.test(value)) throw new Error('Unsafe XML in the Canva presentation')
  const result: unknown = parser.parse(value)
  return decodeXml(result)[0]
}

async function fontCss(font: Font, read: Reader, save: AssetSink) {
  const buffer = await read(font.path, 700_000)
  if (!buffer || buffer.length < 12) return ''
  // Uncompressed embedded OpenType (EOT) stores the sfnt as its final FontData bytes.
  const eot = buffer.length >= 36 && buffer.readUInt16LE(34) === 0x504c
  const eotLength = eot ? buffer.readUInt32LE(4) : 0
  if (eot && (eotLength < 12 || eotLength > buffer.length - 36)) return ''
  const raw = eot ? buffer.subarray(buffer.length - eotLength) : buffer
  const opentype = raw.subarray(0, 4).toString('ascii') === 'OTTO'
  if (!opentype && raw.readUInt32BE(0) !== 0x00010000) return ''
  const format = opentype ? 'opentype' : 'truetype'
  const ext = opentype ? 'otf' : 'ttf'
  const url = await save(raw, `font/${ext}`)
  return `@font-face{font-family:${cssString(font.family)};font-weight:${font.weight};font-style:${font.style};src:url(${cssString(url)}) format('${format}');}`
}

async function mediaUrl(rel: string, rels: Map<string, string>, read: Reader, save: AssetSink) {
  const path = rels.get(rel)
  if (!path?.startsWith('ppt/media/')) return ''
  const bytes = await read(path, MAX_MEDIA_BYTES)
  if (!bytes) return ''
  // Infer from raster signatures. SVG, external links and other active parts stay out.
  const mime = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ? 'png'
    : bytes[0] === 255 && bytes[1] === 216
      ? 'jpeg'
      : bytes
            .subarray(0, 6)
            .toString('ascii')
            .match(/^GIF8[79]a$/)
        ? 'gif'
        : bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
          ? 'webp'
          : ''
  return mime ? await save(bytes, `image/${mime}`) : ''
}

async function imageMarkup(fill: Xml, alt: string, rels: Map<string, string>, read: Reader, save: AssetSink) {
  const blip = child(fill, 'blip')
  const alpha = num(child(blip, 'alphaModFix')?.attrs.amt, 100000) / 100000
  if (!blip || alpha <= 0) return ''
  const src = await mediaUrl(blip.attrs['r:embed'] ?? '', rels, read, save)
  if (!src) return ''
  const rect = child(fill, 'srcRect')?.attrs
  const toFrac = (s: string | undefined) => num(s) / 100000
  const l = toFrac(rect?.l)
  const t = toFrac(rect?.t)
  const w = 1 - l - toFrac(rect?.r)
  const h = 1 - t - toFrac(rect?.b)
  if (w <= 0 || h <= 0) return ''
  return `<img alt="${html(alt)}" src="${html(src)}" style="position:absolute;left:${(-100 * l) / w}%;top:${(-100 * t) / h}%;width:${100 / w}%;height:${100 / h}%;max-width:none;object-fit:fill;opacity:${Math.min(1, alpha)}"/>`
}

async function readSlide(
  xml: Xml,
  rels: Map<string, string>,
  read: Reader,
  dimensions: Pick<Slide, 'width' | 'height'>,
  faces: Font[],
  colors: Map<string, string>,
  save: AssetSink,
  warn: (message: string) => void,
): Promise<Slide> {
  const common = child(xml, 'cSld')
  const tree = child(common, 'spTree')
  if (!tree) throw new Error('Invalid slide in the Canva presentation')
  const fontsUsed = new Set<string>()
  const layers: string[] = []
  let layerBytes = 0
  async function visit(node: Xml, parent: Matrix) {
    for (const item of node.children) {
      if (item.name === 'grpSp') {
        const xfrm = child(child(item, 'grpSpPr'), 'xfrm')
        await visit(item, xfrm ? groupMatrix(xfrm, parent) : parent)
        continue
      }
      if (item.name !== 'sp' && item.name !== 'pic') {
        if (item.name === 'graphicFrame' || item.name === 'cxnSp' || item.name === 'AlternateContent') {
          warn('Some elements, such as charts, connectors, or embedded objects, could not be imported.')
        }
        continue
      }
      const props = child(item, 'spPr')
      const xfrm = child(props, 'xfrm')
      if (!xfrm) continue
      const { style, sy } = geometry(xfrm, parent)
      const tx = child(item, 'txBody')
      const bg = color(child(props, 'solidFill'), colors)
      const line = child(props, 'ln')
      const border = color(child(line, 'solidFill'), colors)
      const borderStyle = border
        ? `box-shadow:inset 0 0 0 ${px((sy * num(line?.attrs.w, 12700)) / EMU_PER_PIXEL)} ${border};`
        : ''
      const media = child(item, 'blipFill') ?? child(props, 'blipFill')
      const naming = child(child(item, item.name === 'pic' ? 'nvPicPr' : 'nvSpPr'), 'cNvPr')?.attrs
      const graphic = media ? await imageMarkup(media, naming?.descr ?? naming?.name ?? '', rels, read, save) : ''
      const embedded = child(media, 'blip')
      if (embedded && num(child(embedded, 'alphaModFix')?.attrs.amt, 100000) > 0 && !graphic) {
        warn('Some images use a format or external link that could not be imported.')
      }
      if (child(props, 'gradFill') || child(props, 'pattFill')) {
        warn('Some gradient or pattern fills could not be imported.')
      }
      const preset = child(props, 'prstGeom')?.attrs.prst
      if (child(props, 'custGeom') || (preset && !['rect', 'roundRect', 'ellipse'].includes(preset))) {
        warn('Some custom shapes or image masks were approximated by rectangles.')
      }
      if (!graphic && !tx && !bg && !border) continue
      const content = graphic + (tx ? textMarkup(tx, sy, colors, fontsUsed) : '')
      const part = `<div style="${style}box-sizing:border-box;${svgGeometry(props)}${bg ? `background:${bg};` : ''}${borderStyle}${graphic ? 'overflow:hidden;' : ''}">${content}</div>`
      layerBytes += Buffer.byteLength(part)
      if (layerBytes > MAX_FRAME_HTML_BYTES) throw new Error('An imported Canva slide exceeds the maximum frame size')
      layers.push(part)
    }
  }
  await visit(tree, identity)
  if (layers.length === 0) throw new Error('This Canva slide has no supported editable layers')
  const installed: string[] = []
  for (const font of faces) {
    if (!fontsUsed.has(font.family)) continue
    const css = await fontCss(font, read, save)
    if (css) installed.push(css)
    else warn('Some embedded fonts could not be imported and may be substituted.')
  }
  const bg = color(child(child(child(common, 'bg'), 'bgPr'), 'solidFill'), colors) || '#FFFFFF'
  const css = `html,body{margin:0;width:100%;height:100%;overflow:hidden}body{background:${bg}}` + installed.join('')
  const markup = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${layers.join('')}</body></html>`
  if (Buffer.byteLength(markup) > MAX_FRAME_HTML_BYTES)
    throw new Error('An imported Canva slide exceeds the maximum frame size')
  return { ...dimensions, html: markup }
}

export async function readCanvaPptx(
  bytes: Buffer,
  { storeAsset, pageSizes, onWarning }: ReadOptions = {},
): Promise<Slide[]> {
  if (bytes.length > MAX_DECK_BYTES) throw new Error('The Canva presentation exceeds the import size limit')
  const archive = await JSZip.loadAsync(bytes)
  if (Object.keys(archive.files).length > 3000) throw new Error('The Canva presentation contains too many parts')
  const read = makeReader(archive)
  const saved = new Map<string, Promise<string>>()
  const save: AssetSink = (bytes, mime) => {
    const key = createHash('sha256').update(mime).update(bytes).digest('hex')
    const existing = saved.get(key)
    if (existing) return existing
    const url = storeAsset?.(bytes, mime) ?? Promise.resolve(`data:${mime};base64,${bytes.toString('base64')}`)
    saved.set(key, url)
    return url
  }
  const path = 'ppt/presentation.xml'
  const doc = await readXml(read, path)
  const dimensions = child(doc, 'sldSz')?.attrs
  const width = Math.round(num(dimensions?.cx) / EMU_PER_PIXEL)
  const height = Math.round(num(dimensions?.cy) / EMU_PER_PIXEL)
  if (!doc || width < 1 || height < 1 || width * height > 24_000_000) {
    throw new Error('Invalid Canva presentation dimensions')
  }
  const slideIds = child(doc, 'sldIdLst')?.children ?? []
  if (!slideIds.length || slideIds.length > MAX_CANVA_FRAMES)
    throw new Error(`Import between 1 and ${MAX_CANVA_FRAMES} Canva slides at a time`)
  const rels = relationships(await readXml(read, relsPath(path)), path)
  const colors = themeColors(await readXml(read, 'ppt/theme/theme1.xml'))
  const faces = embeddedFonts(doc, rels)
  const slides: Slide[] = []
  const warned = new Set<string>()
  const warn = (message: string) => {
    if (warned.has(message)) return
    warned.add(message)
    onWarning?.(message)
  }
  for (const [index, id] of slideIds.entries()) {
    const part = rels.get(id.attrs['r:id'] ?? '')
    if (!part?.startsWith('ppt/slides/')) throw new Error('Missing slide in the Canva presentation')
    const xml = await readXml(read, part)
    if (!xml) throw new Error('Missing slide in the Canva presentation')
    const size = pageSizes?.[index]
    const usableSize =
      size &&
      Number.isInteger(size.width) &&
      Number.isInteger(size.height) &&
      size.width > 0 &&
      size.height > 0 &&
      size.width * size.height <= 24_000_000
    slides.push(
      await readSlide(
        xml,
        relationships(await readXml(read, relsPath(part)), part),
        read,
        usableSize ? size : { width, height },
        faces,
        colors,
        save,
        warn,
      ),
    )
  }
  return slides
}

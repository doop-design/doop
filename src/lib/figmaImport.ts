import { DOOP_ATTR, FIGMA_COMPONENT_ATTR } from '../../shared/doopAttrs.ts'

export type FigmaNodeType =
  | 'FRAME'
  | 'GROUP'
  | 'COMPONENT'
  | 'INSTANCE'
  | 'TEXT'
  | 'RECTANGLE'
  | 'ELLIPSE'
  | 'VECTOR'
  | 'LINE'
  | 'SECTION'

export interface FigmaColor {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly a?: number
}

export interface FigmaVector {
  readonly x: number
  readonly y: number
}

export type FigmaTransform = readonly [readonly [number, number, number], readonly [number, number, number]]

export interface FigmaColorStop {
  readonly position: number
  readonly color: FigmaColor
}

export interface FigmaSolidPaint {
  readonly type: 'SOLID'
  readonly color: FigmaColor
  readonly opacity?: number
  readonly visible?: boolean
}

export interface FigmaGradientPaint {
  readonly type: 'GRADIENT_LINEAR' | 'GRADIENT_RADIAL' | 'GRADIENT_ANGULAR' | 'GRADIENT_DIAMOND'
  readonly gradientTransform?: FigmaTransform
  readonly gradientHandlePositions?: readonly FigmaVector[]
  readonly gradientStops: readonly FigmaColorStop[]
  readonly opacity?: number
  readonly visible?: boolean
}

export interface FigmaOtherPaint {
  readonly type: 'IMAGE' | 'VIDEO' | 'PATTERN' | (string & {})
  readonly opacity?: number
  readonly visible?: boolean
}

export type FigmaPaint = FigmaSolidPaint | FigmaGradientPaint | FigmaOtherPaint

export interface FigmaEffect {
  readonly type: 'DROP_SHADOW' | 'INNER_SHADOW' | 'LAYER_BLUR' | 'BACKGROUND_BLUR' | (string & {})
  readonly visible?: boolean
  readonly color?: FigmaColor
  readonly offset?: FigmaVector
  readonly radius?: number
  readonly spread?: number
}

export interface FigmaVectorPath {
  readonly windingRule?: 'NONZERO' | 'EVENODD' | 'NONE'
  readonly data: string
}

export interface FigmaGeometryPath {
  readonly path?: string
  readonly data?: string
  readonly windingRule?: 'NONZERO' | 'EVENODD' | 'NONE'
}

export interface FigmaFontName {
  readonly family: string
  readonly style?: string
}

export type FigmaLineHeight =
  | { readonly value: number; readonly unit: 'PIXELS' | 'PERCENT' }
  | { readonly unit: 'AUTO' }

export interface FigmaLetterSpacing {
  readonly value: number
  readonly unit: 'PIXELS' | 'PERCENT'
}

/** REST API `style` shape on `TEXT` nodes. */
export interface FigmaTypeStyle {
  readonly fontFamily?: string
  readonly fontWeight?: number
  readonly fontSize?: number
  readonly letterSpacing?: number
  readonly lineHeightPx?: number
  readonly lineHeightPercent?: number
  readonly textAlignHorizontal?: 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFIED'
  readonly textAutoResize?: 'NONE' | 'WIDTH_AND_HEIGHT' | 'HEIGHT' | 'TRUNCATE'
  readonly italic?: boolean
}

export interface FigmaRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * Structural subset matching both `@figma/plugin-typings` SceneNodes and Figma REST API JSON nodes.
 * (`@figma/plugin-typings` ships ambient global declarations that conflict with DOM/Node globals,
 * so the importer models the exact JSON properties explicitly.)
 */
export interface FigmaNode {
  readonly id?: string
  readonly name?: string
  readonly type: FigmaNodeType | (string & {})
  readonly visible?: boolean
  readonly opacity?: number
  readonly x?: number
  readonly y?: number
  readonly width?: number
  readonly height?: number
  readonly absoluteBoundingBox?: FigmaRect
  readonly clipsContent?: boolean
  // Auto-layout
  readonly layoutMode?: 'NONE' | 'HORIZONTAL' | 'VERTICAL' | 'GRID'
  readonly primaryAxisAlignItems?: 'MIN' | 'CENTER' | 'MAX' | 'SPACE_BETWEEN'
  readonly counterAxisAlignItems?: 'MIN' | 'CENTER' | 'MAX' | 'BASELINE'
  readonly layoutWrap?: 'NO_WRAP' | 'WRAP'
  readonly itemSpacing?: number
  readonly counterAxisSpacing?: number
  readonly paddingTop?: number
  readonly paddingRight?: number
  readonly paddingBottom?: number
  readonly paddingLeft?: number
  readonly layoutSizingHorizontal?: 'FIXED' | 'HUG' | 'FILL'
  readonly layoutSizingVertical?: 'FIXED' | 'HUG' | 'FILL'
  readonly layoutPositioning?: 'AUTO' | 'ABSOLUTE'
  readonly layoutGrow?: number
  readonly layoutAlign?: 'MIN' | 'CENTER' | 'MAX' | 'STRETCH' | 'INHERIT'
  // Paints & borders
  readonly fills?: readonly FigmaPaint[]
  readonly strokes?: readonly FigmaPaint[]
  readonly strokeWeight?: number
  readonly strokeAlign?: 'INSIDE' | 'OUTSIDE' | 'CENTER'
  readonly cornerRadius?: number
  readonly topLeftRadius?: number
  readonly topRightRadius?: number
  readonly bottomRightRadius?: number
  readonly bottomLeftRadius?: number
  readonly rectangleCornerRadii?: readonly [number, number, number, number]
  readonly effects?: readonly FigmaEffect[]
  // Text (Plugin API flat fields & REST API `style`)
  readonly characters?: string
  readonly fontName?: FigmaFontName
  readonly fontSize?: number
  readonly fontWeight?: number
  readonly lineHeight?: FigmaLineHeight
  readonly letterSpacing?: FigmaLetterSpacing
  readonly textAlignHorizontal?: 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFIED'
  readonly textAutoResize?: 'NONE' | 'WIDTH_AND_HEIGHT' | 'HEIGHT' | 'TRUNCATE'
  readonly style?: FigmaTypeStyle
  // Vector geometry
  readonly vectorPaths?: readonly FigmaVectorPath[]
  readonly fillGeometry?: readonly FigmaGeometryPath[]
  readonly strokeGeometry?: readonly FigmaGeometryPath[]
  // Instance reference
  readonly componentId?: string
  // Children
  readonly children?: readonly FigmaNode[]
}

export interface FigmaImportOptions {
  /** Wrap the root frame in a standalone `<!doctype html>` Doop frame document. Defaults to `true`. */
  fullDocument?: boolean
  /** Document `<title>` when `fullDocument` is `true`. Defaults to `root.name` or `'Figma Import'`. */
  title?: string
  /** Emit `data-doop-name` attributes matching Figma layer names. Defaults to `true`. */
  includeLayerNames?: boolean
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function sanitizeFontFamily(family: string): string {
  return family.replace(/["'<>\\;\r\n]/g, '').trim()
}

function round(num: number): number {
  return Math.round(num * 1000) / 1000
}

function clamp01(num: number): number {
  return Math.min(1, Math.max(0, num))
}

function formatPx(value: number): string {
  return value === 0 ? '0' : `${round(value)}px`
}

function formatColor(color: FigmaColor, paintOpacity = 1): string {
  const r = Math.round(clamp01(color.r) * 255)
  const g = Math.round(clamp01(color.g) * 255)
  const b = Math.round(clamp01(color.b) * 255)
  const a = clamp01((color.a ?? 1) * paintOpacity)
  if (a >= 0.999) {
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
  }
  return `rgba(${r}, ${g}, ${b}, ${round(a)})`
}

function linearGradientAngleDeg(paint: FigmaGradientPaint): number {
  if (paint.gradientHandlePositions && paint.gradientHandlePositions.length >= 2) {
    const start = paint.gradientHandlePositions[0]!
    const end = paint.gradientHandlePositions[1]!
    const dx = end.x - start.x
    const dy = end.y - start.y
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90
    return Math.round(((deg % 360) + 360) % 360)
  }
  if (paint.gradientTransform) {
    const [row0, row1] = paint.gradientTransform
    const dx = row0[0]
    const dy = row1[0]
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90
    return Math.round(((deg % 360) + 360) % 360)
  }
  return 180
}

function paintToCssLayer(paint: FigmaPaint): string | null {
  if (paint.visible === false) return null
  const opacity = paint.opacity ?? 1
  if (paint.type === 'SOLID' && 'color' in paint) {
    return formatColor(paint.color, opacity)
  }
  if (paint.type === 'GRADIENT_LINEAR' && 'gradientStops' in paint && paint.gradientStops.length > 0) {
    const angle = linearGradientAngleDeg(paint)
    const stops = paint.gradientStops.map(
      (stop) => `${formatColor(stop.color, opacity)} ${round(stop.position * 100)}%`,
    )
    return `linear-gradient(${angle}deg, ${stops.join(', ')})`
  }
  if (paint.type === 'GRADIENT_RADIAL' && 'gradientStops' in paint && paint.gradientStops.length > 0) {
    const stops = paint.gradientStops.map(
      (stop) => `${formatColor(stop.color, opacity)} ${round(stop.position * 100)}%`,
    )
    return `radial-gradient(${stops.join(', ')})`
  }
  return null
}

function nodeBounds(node: FigmaNode): FigmaRect | null {
  if (node.absoluteBoundingBox) return node.absoluteBoundingBox
  if (node.width !== undefined && node.height !== undefined) {
    return { x: node.x ?? 0, y: node.y ?? 0, width: node.width, height: node.height }
  }
  return null
}

function visibleFills(node: FigmaNode): FigmaPaint[] {
  return (node.fills ?? []).filter((paint) => paint.visible !== false)
}

function firstSolidColor(paints: readonly FigmaPaint[] | undefined): string | null {
  for (let i = (paints?.length ?? 0) - 1; i >= 0; i--) {
    const paint = paints![i]!
    if (paint.visible === false) continue
    if (paint.type === 'SOLID' && 'color' in paint) {
      return formatColor(paint.color, paint.opacity ?? 1)
    }
  }
  return null
}

function applyFills(styles: Map<string, string>, fills: readonly FigmaPaint[]) {
  if (!fills.length) return
  // Figma draws later fills on top of earlier ones; CSS background lists front-most layer first.
  const layers: { css: string; type: FigmaPaint['type'] }[] = []
  for (let i = fills.length - 1; i >= 0; i--) {
    const paint = fills[i]!
    const css = paintToCssLayer(paint)
    if (css !== null) layers.push({ css, type: paint.type })
  }
  if (layers.length === 0) return

  if (layers.length === 1 && layers[0]!.type === 'SOLID') {
    styles.set('background-color', layers[0]!.css)
    return
  }

  const cssLayers = layers.map((layer) =>
    layer.type === 'SOLID' ? `linear-gradient(${layer.css}, ${layer.css})` : layer.css,
  )
  styles.set('background', cssLayers.join(', '))
}

function applyCornerRadius(styles: Map<string, string>, node: FigmaNode) {
  const radii =
    node.rectangleCornerRadii ??
    (node.topLeftRadius !== undefined ||
    node.topRightRadius !== undefined ||
    node.bottomRightRadius !== undefined ||
    node.bottomLeftRadius !== undefined
      ? ([
          node.topLeftRadius ?? node.cornerRadius ?? 0,
          node.topRightRadius ?? node.cornerRadius ?? 0,
          node.bottomRightRadius ?? node.cornerRadius ?? 0,
          node.bottomLeftRadius ?? node.cornerRadius ?? 0,
        ] as const)
      : null)

  if (radii) {
    const [tl, tr, br, bl] = radii
    if (tl === 0 && tr === 0 && br === 0 && bl === 0) return
    if (tl === tr && tr === br && br === bl) {
      styles.set('border-radius', formatPx(tl))
    } else {
      styles.set('border-radius', `${formatPx(tl)} ${formatPx(tr)} ${formatPx(br)} ${formatPx(bl)}`)
    }
    return
  }

  if (node.cornerRadius !== undefined && node.cornerRadius > 0) {
    styles.set('border-radius', formatPx(node.cornerRadius))
  }
}

function applyEffects(styles: Map<string, string>, node: FigmaNode, isText: boolean) {
  const shadows: string[] = []
  for (const effect of node.effects ?? []) {
    if (effect.visible === false) continue
    if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
      const color = effect.color ? formatColor(effect.color) : 'rgba(0, 0, 0, 0.25)'
      const ox = formatPx(effect.offset?.x ?? 0)
      const oy = formatPx(effect.offset?.y ?? 0)
      const blur = formatPx(effect.radius ?? 0)
      if (isText && effect.type === 'DROP_SHADOW') {
        shadows.push(`${ox} ${oy} ${blur} ${color}`)
      } else if (!isText) {
        const spread = effect.spread ? ` ${formatPx(effect.spread)}` : ''
        const inset = effect.type === 'INNER_SHADOW' ? 'inset ' : ''
        shadows.push(`${inset}${ox} ${oy} ${blur}${spread} ${color}`)
      }
    } else if (effect.type === 'LAYER_BLUR' && effect.radius) {
      styles.set('filter', `blur(${formatPx(effect.radius)})`)
    } else if (effect.type === 'BACKGROUND_BLUR' && effect.radius) {
      styles.set('backdrop-filter', `blur(${formatPx(effect.radius)})`)
    }
  }
  if (shadows.length > 0) {
    styles.set(isText ? 'text-shadow' : 'box-shadow', shadows.join(', '))
  }
}

function applySvgEffects(styles: Map<string, string>, node: FigmaNode) {
  const filters: string[] = []
  for (const effect of node.effects ?? []) {
    if (effect.visible === false) continue
    if (effect.type === 'DROP_SHADOW') {
      const color = effect.color ? formatColor(effect.color) : 'rgba(0, 0, 0, 0.25)'
      const ox = formatPx(effect.offset?.x ?? 0)
      const oy = formatPx(effect.offset?.y ?? 0)
      const blur = formatPx(effect.radius ?? 0)
      filters.push(`drop-shadow(${ox} ${oy} ${blur} ${color})`)
    } else if (effect.type === 'LAYER_BLUR' && effect.radius) {
      filters.push(`blur(${formatPx(effect.radius)})`)
    }
  }
  if (filters.length > 0) {
    styles.set('filter', filters.join(' '))
  }
}

function applyAutoLayout(styles: Map<string, string>, node: FigmaNode) {
  const mode = node.layoutMode
  if (!mode || mode === 'NONE') return

  if (mode === 'GRID') {
    styles.set('display', 'grid')
  } else {
    styles.set('display', 'flex')
    styles.set('flex-direction', mode === 'VERTICAL' ? 'column' : 'row')
  }

  if (node.layoutWrap === 'WRAP') {
    styles.set('flex-wrap', 'wrap')
  }

  const primaryAlign: Record<string, string> = {
    MIN: 'flex-start',
    CENTER: 'center',
    MAX: 'flex-end',
    SPACE_BETWEEN: 'space-between',
  }
  const counterAlign: Record<string, string> = {
    MIN: 'flex-start',
    CENTER: 'center',
    MAX: 'flex-end',
    BASELINE: 'baseline',
  }
  if (node.primaryAxisAlignItems && primaryAlign[node.primaryAxisAlignItems]) {
    styles.set('justify-content', primaryAlign[node.primaryAxisAlignItems]!)
  }
  if (node.counterAxisAlignItems && counterAlign[node.counterAxisAlignItems]) {
    styles.set('align-items', counterAlign[node.counterAxisAlignItems]!)
  }

  if (node.itemSpacing !== undefined && node.itemSpacing > 0) {
    if (
      node.layoutWrap === 'WRAP' &&
      node.counterAxisSpacing !== undefined &&
      node.counterAxisSpacing !== node.itemSpacing
    ) {
      styles.set('gap', `${formatPx(node.counterAxisSpacing)} ${formatPx(node.itemSpacing)}`)
    } else {
      styles.set('gap', formatPx(node.itemSpacing))
    }
  }

  const pt = node.paddingTop ?? 0
  const pr = node.paddingRight ?? 0
  const pb = node.paddingBottom ?? 0
  const pl = node.paddingLeft ?? 0
  if (pt || pr || pb || pl) {
    if (pt === pr && pr === pb && pb === pl) {
      styles.set('padding', formatPx(pt))
    } else if (pt === pb && pr === pl) {
      styles.set('padding', `${formatPx(pt)} ${formatPx(pr)}`)
    } else {
      styles.set('padding', `${formatPx(pt)} ${formatPx(pr)} ${formatPx(pb)} ${formatPx(pl)}`)
    }
  }
}

function applySizing(styles: Map<string, string>, node: FigmaNode, parentLayout: FigmaNode['layoutMode']) {
  const bounds = nodeBounds(node)
  const hMode = node.layoutSizingHorizontal
  const vMode = node.layoutSizingVertical
  let hasFixedWidth = false
  let hasFixedHeight = false

  if (hMode === 'FILL') {
    if (parentLayout === 'HORIZONTAL') styles.set('flex', '1 1 0%')
    else {
      styles.set('width', '100%')
      if (parentLayout === 'VERTICAL') styles.set('align-self', 'stretch')
    }
  } else if (hMode === 'HUG') {
    styles.set('width', 'fit-content')
  } else {
    if (
      bounds &&
      bounds.width >= 0 &&
      !(node.type === 'TEXT' && (node.textAutoResize ?? node.style?.textAutoResize) === 'WIDTH_AND_HEIGHT')
    ) {
      styles.set('width', formatPx(bounds.width))
      hasFixedWidth = hMode === 'FIXED' || (!hMode && node.layoutGrow !== 1)
    } else if (hMode === 'FIXED') {
      hasFixedWidth = true
    }
  }

  if (vMode === 'FILL') {
    if (parentLayout === 'VERTICAL') styles.set('flex', '1 1 0%')
    else {
      styles.set('height', '100%')
      if (parentLayout === 'HORIZONTAL') styles.set('align-self', 'stretch')
    }
  } else if (vMode === 'HUG') {
    styles.set('height', 'fit-content')
  } else {
    if (
      bounds &&
      bounds.height >= 0 &&
      !(
        node.type === 'TEXT' &&
        ['HEIGHT', 'WIDTH_AND_HEIGHT'].includes(node.textAutoResize ?? node.style?.textAutoResize ?? '')
      )
    ) {
      styles.set('height', formatPx(bounds.height))
      hasFixedHeight = vMode === 'FIXED' || (!vMode && node.layoutGrow !== 1)
    } else if (vMode === 'FIXED') {
      hasFixedHeight = true
    }
  }

  if ((parentLayout === 'HORIZONTAL' && hasFixedWidth) || (parentLayout === 'VERTICAL' && hasFixedHeight)) {
    styles.set('flex-shrink', '0')
  }

  if (!hMode && !vMode) {
    if (node.layoutGrow === 1) styles.set('flex-grow', '1')
    if (node.layoutAlign === 'STRETCH') styles.set('align-self', 'stretch')
  }
}

function inferFontWeight(styleName: string | undefined): number | undefined {
  if (!styleName) return undefined
  if (/thin/i.test(styleName)) return 100
  if (/extra\s*light|ultra\s*light/i.test(styleName)) return 200
  if (/light/i.test(styleName)) return 300
  if (/medium/i.test(styleName)) return 500
  if (/semi\s*bold|demi\s*bold/i.test(styleName)) return 600
  if (/extra\s*bold|ultra\s*bold/i.test(styleName)) return 800
  if (/black|heavy/i.test(styleName)) return 900
  if (/bold/i.test(styleName)) return 700
  if (/regular|normal/i.test(styleName)) return 400
  return undefined
}

function serializeStyleMap(styles: Map<string, string>): string {
  return [...styles.entries()].map(([k, v]) => `${k}: ${v}`).join('; ')
}

function attrsFor(
  node: FigmaNode,
  styles: Map<string, string>,
  options: Required<Pick<FigmaImportOptions, 'includeLayerNames'>>,
): string {
  const attrs: string[] = []
  if (options.includeLayerNames && node.name) {
    attrs.push(`${DOOP_ATTR.name}="${escapeHtml(node.name)}"`)
  }
  if (node.type === 'INSTANCE' && node.componentId) {
    attrs.push(`${FIGMA_COMPONENT_ATTR}="${escapeHtml(node.componentId)}"`)
  }
  const styleText = serializeStyleMap(styles)
  if (styleText) {
    attrs.push(`style="${escapeHtml(styleText)}"`)
  }
  return attrs.length > 0 ? ` ${attrs.join(' ')}` : ''
}

function collectVectorPaths(node: FigmaNode): {
  fills: { d: string; rule?: string }[]
  strokes: { d: string; rule?: string }[]
} {
  const fills: { d: string; rule?: string }[] = []
  const strokes: { d: string; rule?: string }[] = []

  for (const vp of node.vectorPaths ?? []) {
    if (vp.data) fills.push({ d: vp.data, rule: vp.windingRule === 'EVENODD' ? 'evenodd' : undefined })
  }
  for (const geo of node.fillGeometry ?? []) {
    const d = geo.path ?? geo.data
    if (d) fills.push({ d, rule: geo.windingRule === 'EVENODD' ? 'evenodd' : undefined })
  }
  for (const geo of node.strokeGeometry ?? []) {
    const d = geo.path ?? geo.data
    if (d) strokes.push({ d, rule: geo.windingRule === 'EVENODD' ? 'evenodd' : undefined })
  }
  return { fills, strokes }
}

interface ImportContext {
  nextGradientId: number
}

function renderGradientStops(paint: FigmaGradientPaint): string {
  const paintOpacity = paint.opacity ?? 1
  return paint.gradientStops
    .map((stop) => {
      const stopColor = formatColor({ r: stop.color.r, g: stop.color.g, b: stop.color.b, a: 1 })
      const stopOpacity = clamp01((stop.color.a ?? 1) * paintOpacity)
      const opacityAttr = stopOpacity < 0.999 ? ` stop-opacity="${round(stopOpacity)}"` : ''
      return `<stop offset="${round(clamp01(stop.position) * 100)}%" stop-color="${escapeHtml(stopColor)}"${opacityAttr} />`
    })
    .join('')
}

function svgPaintFill(
  paints: readonly FigmaPaint[] | undefined,
  context: ImportContext,
): { fill: string; def: string | null } {
  for (let i = (paints?.length ?? 0) - 1; i >= 0; i--) {
    const paint = paints![i]!
    if (paint.visible === false) continue
    if (paint.type === 'SOLID' && 'color' in paint) {
      return { fill: formatColor(paint.color, paint.opacity ?? 1), def: null }
    }
    if (paint.type === 'GRADIENT_LINEAR' && 'gradientStops' in paint && paint.gradientStops.length > 0) {
      const id = `figma-grad-${++context.nextGradientId}`
      let x1 = 0.5
      let y1 = 0
      let x2 = 0.5
      let y2 = 1
      if (paint.gradientHandlePositions && paint.gradientHandlePositions.length >= 2) {
        const start = paint.gradientHandlePositions[0]!
        const end = paint.gradientHandlePositions[1]!
        x1 = round(start.x)
        y1 = round(start.y)
        x2 = round(end.x)
        y2 = round(end.y)
      } else if (paint.gradientTransform) {
        const rad = ((linearGradientAngleDeg(paint) - 90) * Math.PI) / 180
        const dx = Math.cos(rad) * 0.5
        const dy = Math.sin(rad) * 0.5
        x1 = round(0.5 - dx)
        y1 = round(0.5 - dy)
        x2 = round(0.5 + dx)
        y2 = round(0.5 + dy)
      }
      return {
        fill: `url(#${id})`,
        def: `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${renderGradientStops(paint)}</linearGradient>`,
      }
    }
    if (paint.type === 'GRADIENT_RADIAL' && 'gradientStops' in paint && paint.gradientStops.length > 0) {
      const id = `figma-grad-${++context.nextGradientId}`
      let cx = 0.5
      let cy = 0.5
      let r = 0.5
      if (paint.gradientHandlePositions && paint.gradientHandlePositions.length >= 2) {
        const center = paint.gradientHandlePositions[0]!
        const edge = paint.gradientHandlePositions[1]!
        cx = round(center.x)
        cy = round(center.y)
        r = round(Math.hypot(edge.x - center.x, edge.y - center.y) || 0.5)
      }
      return {
        fill: `url(#${id})`,
        def: `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}">${renderGradientStops(paint)}</radialGradient>`,
      }
    }
  }
  return { fill: 'none', def: null }
}

function renderVectorSvg(
  node: FigmaNode,
  styles: Map<string, string>,
  options: Required<Pick<FigmaImportOptions, 'includeLayerNames'>>,
  context: ImportContext,
): string {
  const bounds = nodeBounds(node)
  const w = Math.max(1, round(bounds?.width ?? 24))
  const minLineHeight = node.type === 'LINE' ? Math.max(1, node.strokeWeight ?? 1) : 1
  const h = Math.max(minLineHeight, round(bounds?.height ?? (node.type === 'LINE' ? minLineHeight : 24)))
  if (node.type === 'LINE') styles.set('height', formatPx(h))
  const fillPaint = svgPaintFill(node.fills, context)
  const fillColor = fillPaint.fill
  const strokeColor = firstSolidColor(node.strokes) ?? (node.type === 'LINE' ? '#111111' : 'none')
  const strokeWeight = node.strokeWeight ?? (node.type === 'LINE' ? 1 : 0)

  const geometry = collectVectorPaths(node)
  const elements: string[] = []
  let usesFillPaint = false

  if (geometry.fills.length > 0 || geometry.strokes.length > 0) {
    for (const path of geometry.fills) {
      usesFillPaint = true
      const ruleAttr = path.rule ? ` fill-rule="${path.rule}"` : ''
      const strokeAttrs =
        geometry.strokes.length === 0 && strokeColor !== 'none' && strokeWeight > 0
          ? ` stroke="${escapeHtml(strokeColor)}" stroke-width="${round(strokeWeight)}"`
          : ''
      elements.push(`<path d="${escapeHtml(path.d)}" fill="${escapeHtml(fillColor)}"${ruleAttr}${strokeAttrs} />`)
    }
    for (const path of geometry.strokes) {
      const strokeFill = strokeColor === 'none' ? fillColor : strokeColor
      if (strokeColor === 'none') usesFillPaint = true
      elements.push(
        `<path d="${escapeHtml(path.d)}" fill="${escapeHtml(strokeFill)}"${path.rule ? ` fill-rule="${path.rule}"` : ''} />`,
      )
    }
  } else if (node.type === 'LINE') {
    const y = round(h / 2)
    elements.push(
      `<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="${escapeHtml(strokeColor)}" stroke-width="${round(Math.max(1, strokeWeight))}" />`,
    )
  } else if (node.type === 'ELLIPSE') {
    usesFillPaint = true
    const strokeAttrs =
      strokeColor !== 'none' && strokeWeight > 0
        ? ` stroke="${escapeHtml(strokeColor)}" stroke-width="${round(strokeWeight)}"`
        : ''
    elements.push(
      `<ellipse cx="${round(w / 2)}" cy="${round(h / 2)}" rx="${round(w / 2)}" ry="${round(h / 2)}" fill="${escapeHtml(fillColor)}"${strokeAttrs} />`,
    )
  }

  const defs = usesFillPaint && fillPaint.def ? `<defs>${fillPaint.def}</defs>` : ''
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" fill="none" xmlns="http://www.w3.org/2000/svg"${attrsFor(node, styles, options)}>${defs}${elements.join('')}</svg>`
}

function renderTextNode(
  node: FigmaNode,
  styles: Map<string, string>,
  options: Required<Pick<FigmaImportOptions, 'includeLayerNames'>>,
): string {
  styles.set('margin', '0')
  const color = firstSolidColor(node.fills)
  if (color) styles.set('color', color)

  const fontFamily = node.fontName?.family ?? node.style?.fontFamily
  if (fontFamily) {
    const safeFamily = sanitizeFontFamily(fontFamily)
    if (safeFamily) styles.set('font-family', `'${safeFamily}', sans-serif`)
  }

  const fontSize = node.fontSize ?? node.style?.fontSize
  if (fontSize !== undefined && fontSize > 0) styles.set('font-size', formatPx(fontSize))

  const fontWeight = node.fontWeight ?? node.style?.fontWeight ?? inferFontWeight(node.fontName?.style)
  if (fontWeight !== undefined) styles.set('font-weight', String(fontWeight))

  if (node.style?.italic || /italic/i.test(node.fontName?.style ?? '')) {
    styles.set('font-style', 'italic')
  }

  if (node.lineHeight) {
    if (node.lineHeight.unit === 'PIXELS') styles.set('line-height', formatPx(node.lineHeight.value))
    else if (node.lineHeight.unit === 'PERCENT') styles.set('line-height', String(round(node.lineHeight.value / 100)))
  } else if (node.style?.lineHeightPx !== undefined) {
    styles.set('line-height', formatPx(node.style.lineHeightPx))
  } else if (node.style?.lineHeightPercent !== undefined) {
    styles.set('line-height', String(round(node.style.lineHeightPercent / 100)))
  }

  if (node.letterSpacing) {
    if (node.letterSpacing.unit === 'PIXELS' && node.letterSpacing.value !== 0) {
      styles.set('letter-spacing', formatPx(node.letterSpacing.value))
    } else if (node.letterSpacing.unit === 'PERCENT' && node.letterSpacing.value !== 0) {
      styles.set('letter-spacing', `${round(node.letterSpacing.value / 100)}em`)
    }
  } else if (node.style?.letterSpacing !== undefined && node.style.letterSpacing !== 0) {
    styles.set('letter-spacing', formatPx(node.style.letterSpacing))
  }

  const textAlign = node.textAlignHorizontal ?? node.style?.textAlignHorizontal
  if (textAlign === 'CENTER') styles.set('text-align', 'center')
  else if (textAlign === 'RIGHT') styles.set('text-align', 'right')
  else if (textAlign === 'JUSTIFIED') styles.set('text-align', 'justify')
  else if (textAlign === 'LEFT') styles.set('text-align', 'left')

  const autoResize = node.textAutoResize ?? node.style?.textAutoResize
  if (autoResize === 'WIDTH_AND_HEIGHT') {
    styles.set('white-space', 'nowrap')
  } else if (autoResize === 'TRUNCATE') {
    styles.set('overflow', 'hidden')
    styles.set('text-overflow', 'ellipsis')
  }

  applyEffects(styles, node, true)
  const content = escapeHtml(node.characters ?? '').replaceAll('\n', '<br />')
  return `<p${attrsFor(node, styles, options)}>${content}</p>`
}

function renderNode(
  node: FigmaNode,
  parentBounds: FigmaRect | null,
  parentLayout: FigmaNode['layoutMode'],
  options: Required<Pick<FigmaImportOptions, 'includeLayerNames'>>,
  context: ImportContext,
): string {
  if (node.visible === false) return ''

  const styles = new Map<string, string>()
  const bounds = nodeBounds(node)
  const parentIsAutoLayout = parentLayout === 'HORIZONTAL' || parentLayout === 'VERTICAL' || parentLayout === 'GRID'
  const isAbsoluteChild = parentIsAutoLayout ? node.layoutPositioning === 'ABSOLUTE' : parentBounds !== null

  if (isAbsoluteChild && bounds) {
    const dx = node.absoluteBoundingBox && parentBounds ? bounds.x - parentBounds.x : (node.x ?? bounds.x)
    const dy = node.absoluteBoundingBox && parentBounds ? bounds.y - parentBounds.y : (node.y ?? bounds.y)
    styles.set('position', 'absolute')
    styles.set('left', formatPx(dx))
    styles.set('top', formatPx(dy))
  }

  if (node.opacity !== undefined && node.opacity < 1) {
    styles.set('opacity', String(round(clamp01(node.opacity))))
  }

  applySizing(styles, node, isAbsoluteChild ? 'NONE' : parentLayout)

  if (node.type === 'TEXT') {
    return renderTextNode(node, styles, options)
  }

  const geometry = collectVectorPaths(node)
  const hasVectorGeometry = geometry.fills.length > 0 || geometry.strokes.length > 0
  if (node.type === 'VECTOR' || node.type === 'LINE' || (node.type === 'ELLIPSE' && hasVectorGeometry)) {
    applySvgEffects(styles, node)
    return renderVectorSvg(node, styles, options, context)
  }

  applyFills(styles, visibleFills(node))

  const strokeColor = firstSolidColor(node.strokes)
  if (strokeColor && (node.strokeWeight ?? 0) > 0) {
    styles.set('border', `${formatPx(node.strokeWeight!)} solid ${strokeColor}`)
  }

  if (node.type === 'ELLIPSE') {
    styles.set('border-radius', '50%')
  } else {
    applyCornerRadius(styles, node)
  }

  applyEffects(styles, node, false)
  applyAutoLayout(styles, node)

  if (node.clipsContent) {
    styles.set('overflow', 'hidden')
  }

  const children = (node.children ?? []).filter((child) => child.visible !== false)
  const isAutoLayout = node.layoutMode === 'HORIZONTAL' || node.layoutMode === 'VERTICAL' || node.layoutMode === 'GRID'
  const hasAbsoluteChild = children.some((child) => child.layoutPositioning === 'ABSOLUTE')
  if (children.length > 0 && (!isAutoLayout || hasAbsoluteChild) && !styles.has('position')) {
    styles.set('position', 'relative')
  }

  const childHtml = children
    .map((child) => renderNode(child, bounds, node.layoutMode, options, context))
    .filter(Boolean)
    .join('\n')

  if (!childHtml) {
    return `<div${attrsFor(node, styles, options)}></div>`
  }
  return `<div${attrsFor(node, styles, options)}>\n${childHtml}\n</div>`
}

/**
 * Converts a Figma JSON node tree (`FRAME`, `GROUP`, `COMPONENT`, `INSTANCE`, `TEXT`,
 * `RECTANGLE`, `ELLIPSE`, `VECTOR`, `LINE`, `SECTION`) into a safe, responsive HTML+CSS Doop frame.
 */
export function importFigmaJson(root: FigmaNode, options: FigmaImportOptions = {}): string {
  const fullDocument = options.fullDocument ?? true
  const includeLayerNames = options.includeLayerNames ?? true
  const body = renderNode(root, null, undefined, { includeLayerNames }, { nextGradientId: 0 })

  if (!fullDocument) return body
  const title = escapeHtml(options.title ?? root.name ?? 'Figma Import')
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8" />',
    `<title>${title}</title>`,
    '<style>*, *::before, *::after { box-sizing: border-box; } body { margin: 0; }</style>',
    '</head>',
    '<body>',
    body,
    '</body>',
    '</html>',
  ].join('\n')
}

import { DOOP_ATTR } from './doopAttrs.ts'
import { DEFAULT_ICON_PACK, ICON_PACK_NAME } from './iconPack.ts'
import { withoutBlocks } from './htmlBlocks.ts'
import { headSlots } from './htmlSlots.ts'

/**
 * Native `<doop-icon>` support: frame HTML stores `<doop-icon name="prefix:icon" size="16"></doop-icon>`
 * (or bare names inheriting the canvas/workspace icon pack), and composition injects a deduplicated
 * `<style data-doop-icons>` block using CSS `mask-image` against `/icons/iconify/<prefix>/<name>.svg`
 * so icons follow `currentColor` across themes without hand-drawn SVG paths.
 */

export const ICON_STROKE_RE = /^(?:0?\.\d{1,2}|[1-3](?:\.\d{1,2})?)$/
const ICON_SIZE_RE = /^(\d{1,4}(?:\.\d{1,2})?)(px|rem|em|%)?$/
const COLOR_SAFE_RE =
  /^(?:var\(--[a-zA-Z0-9_-]+\)|#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20}|(?:rgb|rgba|hsl|hsla|oklch|oklab|color-mix)\([^;{}<>\\]+\))$/

const ICON_BLOCK = new RegExp(`\\b${DOOP_ATTR.icons}\\b`, 'i')

const SELF_CLOSING_ICON = /<doop-icon\b((?:[^>"']|"[^"]*"|'[^']*')*)\/>/gi
const OPEN_ICON_TAG = /<doop-icon\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi
const ATTR_PAIR = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g

export interface ParsedDoopIcon {
  readonly rawName: string
  readonly prefix: string
  readonly icon: string
  readonly size?: string
  readonly rawSize?: string
  readonly stroke?: string
  readonly rawStroke?: string
  readonly color?: string
  readonly rawColor?: string
}

/** Expand `<doop-icon ... />` to `<doop-icon ...></doop-icon>` so HTML5 parsers never swallow siblings. */
export function normalizeDoopIcons(html: string): string {
  if (!html.includes('<doop-icon') && !html.includes('<DOOP-ICON')) return html
  return html.replace(SELF_CLOSING_ICON, (_match, attrs: string) => `<doop-icon${attrs.trimEnd()}></doop-icon>`)
}

/** Resolve `prefix:icon` or bare `icon` against `defaultPack` (falling back to `DEFAULT_ICON_PACK`). */
export function resolveIconRef(rawName: string, defaultPack?: string | null): { prefix: string; icon: string } | null {
  const trimmed = rawName.trim().toLowerCase()
  if (!trimmed) return null
  const colon = trimmed.indexOf(':')
  let prefix: string
  let icon: string
  if (colon >= 0) {
    prefix = trimmed.slice(0, colon)
    icon = trimmed.slice(colon + 1)
  } else {
    prefix = defaultPack && ICON_PACK_NAME.test(defaultPack) ? defaultPack : DEFAULT_ICON_PACK
    icon = trimmed
  }
  if (!ICON_PACK_NAME.test(prefix) || !ICON_PACK_NAME.test(icon)) return null
  return { prefix, icon }
}

/** Normalize a CSS size attribute (`16` -> `16px`, `1.25rem` stays `1.25rem`). */
function normalizeIconSize(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const match = ICON_SIZE_RE.exec(raw.trim())
  if (!match) return undefined
  return match[2] ? `${match[1]}${match[2]}` : `${match[1]}px`
}

function normalizeIconStroke(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  return ICON_STROKE_RE.test(trimmed) ? trimmed : undefined
}

function normalizeIconColor(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  return COLOR_SAFE_RE.test(trimmed) ? trimmed : undefined
}

function readAttrs(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const match of raw.matchAll(ATTR_PAIR)) {
    const key = match[1]!.toLowerCase()
    out[key] = match[2] ?? match[3] ?? match[4] ?? ''
  }
  return out
}

/** Extract all valid `<doop-icon>` usages from an HTML document or fragment. */
export function parseDoopIcons(html: string, defaultPack?: string | null): ParsedDoopIcon[] {
  if (!html.includes('<doop-icon') && !html.includes('<DOOP-ICON')) return []
  const items: ParsedDoopIcon[] = []
  for (const match of html.matchAll(OPEN_ICON_TAG)) {
    const attrs = readAttrs(match[1] ?? '')
    const rawName = attrs.name
    if (!rawName || !rawName.trim()) continue
    const ref = resolveIconRef(rawName, defaultPack)
    if (!ref) continue
    const stroke = normalizeIconStroke(attrs.stroke)
    const color = normalizeIconColor(attrs.color)
    items.push({
      rawName,
      prefix: ref.prefix,
      icon: ref.icon,
      size: attrs.size?.trim(),
      rawSize: attrs.size,
      stroke,
      rawStroke: stroke ? attrs.stroke : undefined,
      color,
      rawColor: color ? attrs.color : undefined,
    })
  }
  return items
}

/** Tokens referenced by `color="var(--...)"` attributes on `<doop-icon>` elements. */
export function iconColorTokens(html: string): string[] {
  const tokens = new Set<string>()
  for (const icon of parseDoopIcons(html)) {
    if (!icon.color) continue
    const match = /^var\((--[a-zA-Z0-9_-]+)\)$/.exec(icon.color)
    if (match) tokens.add(match[1]!)
  }
  return [...tokens]
}

function escapeAttrSelector(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/**
 * Build a deduplicated stylesheet for every `<doop-icon>` in `html`.
 * Returns `''` when the document has no valid `<doop-icon>` elements.
 */
export function iconsCss(html: string, opts: { iconPack?: string | null; iconOrigin?: string } = {}): string {
  const icons = parseDoopIcons(html, opts.iconPack)
  if (!icons.length) return ''
  const origin = (opts.iconOrigin ?? '').replace(/\/+$/, '')
  const lines: string[] = [
    'doop-icon{display:inline-block;flex:none;width:1em;height:1em;vertical-align:-0.125em;background-color:currentColor;-webkit-mask-repeat:no-repeat;-webkit-mask-position:center;-webkit-mask-size:contain;mask-repeat:no-repeat;mask-position:center;mask-size:contain}',
  ]
  const sizes = new Map<string, string>()
  const colors = new Map<string, string>()
  const masks = new Map<
    string,
    { rawName: string; prefix: string; icon: string; stroke?: string; rawStroke?: string }
  >()
  for (const item of icons) {
    if (item.size) {
      const cssSize = normalizeIconSize(item.size)
      if (cssSize) sizes.set(item.rawSize ?? item.size, cssSize)
    }
    if (item.color) colors.set(item.rawColor ?? item.color, item.color)
    const maskKey = `${item.rawName}\u0000${item.rawStroke ?? item.stroke ?? ''}`
    if (!masks.has(maskKey)) {
      masks.set(maskKey, {
        rawName: item.rawName,
        prefix: item.prefix,
        icon: item.icon,
        stroke: item.stroke,
        rawStroke: item.rawStroke,
      })
    }
  }
  for (const [raw, cssSize] of sizes) {
    lines.push(`doop-icon[size="${escapeAttrSelector(raw)}"]{width:${cssSize};height:${cssSize}}`)
  }
  for (const [raw, cssColor] of colors) {
    lines.push(`doop-icon[color="${escapeAttrSelector(raw)}"]{color:${cssColor}}`)
  }
  const baseMasks: string[] = []
  const strokeMasks: string[] = []
  for (const { rawName, prefix, icon, stroke, rawStroke } of masks.values()) {
    const query = stroke ? `?stroke=${encodeURIComponent(stroke)}` : ''
    const url = `${origin}/icons/iconify/${prefix}/${icon}.svg${query}`
    if (stroke) {
      strokeMasks.push(
        `doop-icon[name="${escapeAttrSelector(rawName)}"][stroke="${escapeAttrSelector(rawStroke ?? stroke)}"]{-webkit-mask-image:url("${url}");mask-image:url("${url}")}`,
      )
    } else {
      baseMasks.push(
        `doop-icon[name="${escapeAttrSelector(rawName)}"]{-webkit-mask-image:url("${url}");mask-image:url("${url}")}`,
      )
    }
  }
  lines.push(...baseMasks, ...strokeMasks)
  return lines.join('\n')
}

export function stripIconBlocks(html: string): string {
  return html.includes(DOOP_ATTR.icons) ? withoutBlocks(html, 'style', ICON_BLOCK, { line: true }) : html
}

/** Insert or replace `<style data-doop-icons>` at the end of `<head>` (or document start for fragments). */
export function placeIconBlock(html: string, css: string): string {
  const clean = stripIconBlocks(html)
  if (!css) return clean
  const block = `<style ${DOOP_ATTR.icons}>\n${css}\n</style>`
  const { start, headOpenEnd, headClose, bodyStart } = headSlots(clean)
  const insert = (at: number, text: string) => `${clean.slice(0, at)}${text}${clean.slice(at)}`
  if (headClose !== undefined) return insert(headClose, `${block}\n`)
  if (headOpenEnd !== undefined) return insert(headOpenEnd, `\n${block}`)
  if (bodyStart !== undefined) return insert(bodyStart, `<head>\n${block}\n</head>`)
  return insert(start, `${block}\n`)
}

import { parse, parseFragment, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import safeParse from 'postcss-safe-parser'
import selectorParser from 'postcss-selector-parser'
import { findComponent, parseStyle, USE_TAG, type ComponentDef } from '../../shared/components.ts'
import { DOOP_ATTR_PREFIX } from '../../shared/doopAttrs.ts'

export type StyleMap = Readonly<Record<string, string | number>>

export type DevComponentRef = Pick<ComponentDef, 'id' | 'name' | 'code'> &
  Partial<Pick<ComponentDef, 'status' | 'createdAt' | 'props'>>

export interface DevCodegenInput {
  /** HTML snippet or full frame HTML document. */
  html: string
  /** Optional raw CSS stylesheet rules. */
  css?: string
  /** Optional computed or inline style map for the target element. */
  styles?: StyleMap
  /** Optional component definitions used to turn `<doop-use>` tags into JSX imports. */
  components?: readonly DevComponentRef[]
  /** React component export name for TSX output. Defaults to `'GeneratedComponent'`. */
  componentName?: string
  /** Base class name when synthesizing rules from `styles`. Defaults to `'root'`. */
  className?: string
  /** Known design token names (e.g. `['--color-primary']`). */
  tokenNames?: readonly string[]
}

export interface CssModulesOutput {
  css: string
  classNames: Record<string, string>
}

export interface DevCodegenOutput {
  css: string
  cssModules: CssModulesOutput
  tailwind: string
  reactTsx: string
}

export interface BoxSides {
  top: number
  right: number
  bottom: number
  left: number
  topLabel: string
  rightLabel: string
  bottomLabel: string
  leftLabel: string
}

export interface BoxModel {
  margin: BoxSides
  border: BoxSides
  padding: BoxSides
  content: {
    width: number
    height: number
    widthLabel: string
    heightLabel: string
  }
}

export interface TokenAudit {
  /** Count of bound `var(--...)` references matching known tokens (or all `var(--...)` if `tokenNames` is omitted). */
  boundCount: number
  /** Unique bound token names encountered. */
  boundTokens: string[]
  /** Unique `var(--...)` references not found in `tokenNames` (empty when `tokenNames` is omitted). */
  unknownTokens: string[]
  /** Unique hardcoded color literals found outside custom property declarations. */
  hardcodedColors: string[]
  /** Total hardcoded color literal occurrences. */
  hardcodedCount: number
  /** Ratio `boundCount / (boundCount + hardcodedCount)`, or `1` when neither is present. */
  coverageRatio: number
}

const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])

const JSX_ATTR_MAP: Readonly<Record<string, string>> = {
  class: 'className',
  for: 'htmlFor',
  tabindex: 'tabIndex',
  readonly: 'readOnly',
  maxlength: 'maxLength',
  minlength: 'minLength',
  colspan: 'colSpan',
  rowspan: 'rowSpan',
  autocomplete: 'autoComplete',
  autofocus: 'autoFocus',
  crossorigin: 'crossOrigin',
  novalidate: 'noValidate',
  srcset: 'srcSet',
  usemap: 'useMap',
  contenteditable: 'contentEditable',
  spellcheck: 'spellCheck',
  'stroke-width': 'strokeWidth',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-dashoffset': 'strokeDashoffset',
  'stroke-miterlimit': 'strokeMiterlimit',
  'stroke-opacity': 'strokeOpacity',
  'fill-rule': 'fillRule',
  'fill-opacity': 'fillOpacity',
  'clip-rule': 'clipRule',
  'clip-path': 'clipPath',
  'stop-color': 'stopColor',
  'stop-opacity': 'stopOpacity',
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
  'text-anchor': 'textAnchor',
  'dominant-baseline': 'dominantBaseline',
  'font-family': 'fontFamily',
  'font-size': 'fontSize',
  'font-weight': 'fontWeight',
}

const DISPLAY_MAP: Readonly<Record<string, string>> = {
  flex: 'flex',
  'inline-flex': 'inline-flex',
  grid: 'grid',
  'inline-grid': 'inline-grid',
  block: 'block',
  'inline-block': 'inline-block',
  inline: 'inline',
  none: 'hidden',
  contents: 'contents',
}

const FLEX_DIRECTION_MAP: Readonly<Record<string, string>> = {
  row: 'flex-row',
  'row-reverse': 'flex-row-reverse',
  column: 'flex-col',
  'column-reverse': 'flex-col-reverse',
}

const FLEX_WRAP_MAP: Readonly<Record<string, string>> = {
  wrap: 'flex-wrap',
  nowrap: 'flex-nowrap',
  'wrap-reverse': 'flex-wrap-reverse',
}

const JUSTIFY_MAP: Readonly<Record<string, string>> = {
  'flex-start': 'justify-start',
  start: 'justify-start',
  'flex-end': 'justify-end',
  end: 'justify-end',
  center: 'justify-center',
  'space-between': 'justify-between',
  'space-around': 'justify-around',
  'space-evenly': 'justify-evenly',
}

const ALIGN_ITEMS_MAP: Readonly<Record<string, string>> = {
  'flex-start': 'items-start',
  start: 'items-start',
  'flex-end': 'items-end',
  end: 'items-end',
  center: 'items-center',
  stretch: 'items-stretch',
  baseline: 'items-baseline',
}

const ALIGN_SELF_MAP: Readonly<Record<string, string>> = {
  auto: 'self-auto',
  'flex-start': 'self-start',
  start: 'self-start',
  'flex-end': 'self-end',
  end: 'self-end',
  center: 'self-center',
  stretch: 'self-stretch',
  baseline: 'self-baseline',
}

const FONT_SIZE_MAP: Readonly<Record<string, string>> = {
  '12px': 'text-xs',
  '0.75rem': 'text-xs',
  '14px': 'text-sm',
  '0.875rem': 'text-sm',
  '16px': 'text-base',
  '1rem': 'text-base',
  '18px': 'text-lg',
  '1.125rem': 'text-lg',
  '20px': 'text-xl',
  '1.25rem': 'text-xl',
  '24px': 'text-2xl',
  '1.5rem': 'text-2xl',
  '30px': 'text-3xl',
  '1.875rem': 'text-3xl',
  '36px': 'text-4xl',
  '2.25rem': 'text-4xl',
  '48px': 'text-5xl',
  '3rem': 'text-5xl',
  '60px': 'text-6xl',
  '3.75rem': 'text-6xl',
  '72px': 'text-7xl',
  '4.5rem': 'text-7xl',
}

const FONT_WEIGHT_MAP: Readonly<Record<string, string>> = {
  '100': 'font-thin',
  '200': 'font-extralight',
  '300': 'font-light',
  '400': 'font-normal',
  normal: 'font-normal',
  '500': 'font-medium',
  '600': 'font-semibold',
  '700': 'font-bold',
  bold: 'font-bold',
  '800': 'font-extrabold',
  '900': 'font-black',
}

const LINE_HEIGHT_MAP: Readonly<Record<string, string>> = {
  '1': 'leading-none',
  '1.25': 'leading-tight',
  '1.375': 'leading-snug',
  '1.5': 'leading-normal',
  '1.625': 'leading-relaxed',
  '2': 'leading-loose',
}

const LETTER_SPACING_MAP: Readonly<Record<string, string>> = {
  '-0.05em': 'tracking-tighter',
  '-0.025em': 'tracking-tight',
  '0': 'tracking-normal',
  '0px': 'tracking-normal',
  '0em': 'tracking-normal',
  '0.025em': 'tracking-wide',
  '0.05em': 'tracking-wider',
  '0.1em': 'tracking-widest',
}

const RADIUS_MAP: Readonly<Record<string, string>> = {
  '0': 'rounded-none',
  '0px': 'rounded-none',
  '2px': 'rounded-xs',
  '4px': 'rounded-sm',
  '6px': 'rounded-md',
  '8px': 'rounded-lg',
  '12px': 'rounded-xl',
  '16px': 'rounded-2xl',
  '24px': 'rounded-3xl',
  '9999px': 'rounded-full',
  '50%': 'rounded-full',
}

const BORDER_WIDTH_MAP: Readonly<Record<string, string>> = {
  '0': 'border-0',
  '0px': 'border-0',
  '1px': 'border',
  '2px': 'border-2',
  '4px': 'border-4',
  '8px': 'border-8',
}

const SPACING_PREFIX: Readonly<Record<string, string>> = {
  'padding-top': 'pt',
  'padding-right': 'pr',
  'padding-bottom': 'pb',
  'padding-left': 'pl',
  'margin-top': 'mt',
  'margin-right': 'mr',
  'margin-bottom': 'mb',
  'margin-left': 'ml',
  gap: 'gap',
  'row-gap': 'gap-y',
  'column-gap': 'gap-x',
  width: 'w',
  height: 'h',
  'min-width': 'min-w',
  'min-height': 'min-h',
  'max-width': 'max-w',
  'max-height': 'max-h',
  top: 'top',
  right: 'right',
  bottom: 'bottom',
  left: 'left',
  inset: 'inset',
}

const VALID_JS_IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const COLOR_LITERAL_RE =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|(?:rgba?|hsla?|oklch|oklab|lab|lch)\([^)]*\)/gi
const VAR_REF_RE = /var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,[^()]*(?:\([^()]*\)[^()]*)*)?\)/g

function isElement(node: Tree.Node): node is Tree.Element {
  return 'tagName' in node
}

function isTextNode(node: Tree.Node): node is Tree.TextNode {
  return node.nodeName === '#text'
}

function toKebabCase(prop: string): string {
  if (prop.startsWith('--')) return prop
  return prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)
}

function toCamelCase(text: string): string {
  return text.replace(/-([a-zA-Z0-9])/g, (_, ch: string) => ch.toUpperCase())
}

function toPascalCase(text: string): string {
  const cleaned = text
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('')
  if (!cleaned) return 'Component'
  return /^[0-9]/.test(cleaned) ? `C${cleaned}` : cleaned
}

function normalizeStyleMap(styles: StyleMap | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!styles) return out
  for (const [key, raw] of Object.entries(styles)) {
    const val = typeof raw === 'number' ? String(raw) : raw.trim()
    if (!val) continue
    out[toKebabCase(key.trim())] = val
  }
  return out
}

function escapeArbitraryValue(value: string): string {
  return value.trim().replace(/\s+/g, '_')
}

function normalizeHex(raw: string): string | null {
  const lower = raw.trim().toLowerCase()
  if (lower === '#fff' || lower === '#ffffff' || /^rgb\(\s*255\s*,\s*255\s*,\s*255\s*\)$/.test(lower)) return 'white'
  if (lower === '#000' || lower === '#000000' || /^rgb\(\s*0\s*,\s*0\s*,\s*0\s*\)$/.test(lower)) return 'black'
  return null
}

function spacingScaleToken(raw: string): string | null {
  const val = raw.trim().toLowerCase()
  if (val === '0' || val === '0px') return '0'
  if (val === '1px') return 'px'
  if (val === 'auto') return 'auto'
  if (val === '100%') return 'full'
  if (val === 'fit-content') return 'fit'
  if (val === 'min-content') return 'min'
  if (val === 'max-content') return 'max'

  const varMatch = /^var\(\s*(--spacing-([a-zA-Z0-9_-]+))\s*\)$/.exec(val)
  if (varMatch?.[2]) return varMatch[2]

  const pxMatch = /^(-?\d+(?:\.\d+)?)px$/.exec(val)
  if (pxMatch) {
    const px = Number(pxMatch[1])
    if (px === 0) return '0'
    if (px < 0) return null
    const step = px / 4
    if (Number.isInteger(step) || Math.abs(step * 2 - Math.round(step * 2)) < 1e-6) {
      return String(step)
    }
    return null
  }

  const remMatch = /^(\d+(?:\.\d+)?)rem$/.exec(val)
  if (remMatch) {
    const step = Number(remMatch[1]) * 4
    if (Number.isInteger(step) || Math.abs(step * 2 - Math.round(step * 2)) < 1e-6) {
      return String(step)
    }
  }

  return null
}

function colorUtility(prefix: string, raw: string, tokenSet: ReadonlySet<string> | null): string {
  const val = raw.trim()
  const lower = val.toLowerCase()
  if (lower === 'transparent') return `${prefix}-transparent`
  if (lower === 'currentcolor') return `${prefix}-current`
  if (lower === 'inherit') return `${prefix}-inherit`
  const named = normalizeHex(val)
  if (named) return `${prefix}-${named}`

  const varMatch = /^var\(\s*(--[a-zA-Z0-9_-]+)\s*\)$/.exec(val)
  if (varMatch?.[1]) {
    const tokenName = varMatch[1]
    if (tokenName.startsWith('--color-') && (!tokenSet || tokenSet.has(tokenName))) {
      return `${prefix}-${tokenName.slice('--color-'.length)}`
    }
    return `${prefix}-[${tokenName.startsWith('--') ? `var(${tokenName})` : tokenName}]`
  }

  return `${prefix}-[${escapeArbitraryValue(val)}]`
}

function spacingUtility(prefix: string, raw: string): string {
  const val = raw.trim()
  if (val === '100vw' && prefix === 'w') return 'w-screen'
  if (val === '100vh' && prefix === 'h') return 'h-screen'
  if (val === '100vw' && prefix === 'min-w') return 'min-w-screen'
  if (val === '100vh' && prefix === 'min-h') return 'min-h-screen'

  const neg = val.startsWith('-') && (prefix.startsWith('m') || ['top', 'right', 'bottom', 'left'].includes(prefix))
  const token = spacingScaleToken(neg ? val.slice(1) : val)
  if (token !== null) return `${neg ? '-' : ''}${prefix}-${token}`
  return `${prefix}-[${escapeArbitraryValue(val)}]`
}

function boxShorthandUtilities(base: 'p' | 'm', raw: string): string[] {
  const parts = raw.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 1) return [spacingUtility(base, parts[0]!)]
  if (parts.length === 2) {
    return [spacingUtility(`${base}y`, parts[0]!), spacingUtility(`${base}x`, parts[1]!)]
  }
  if (parts.length === 3) {
    return [
      spacingUtility(`${base}t`, parts[0]!),
      spacingUtility(`${base}x`, parts[1]!),
      spacingUtility(`${base}b`, parts[2]!),
    ]
  }
  if (parts.length >= 4) {
    return [
      spacingUtility(`${base}t`, parts[0]!),
      spacingUtility(`${base}r`, parts[1]!),
      spacingUtility(`${base}b`, parts[2]!),
      spacingUtility(`${base}l`, parts[3]!),
    ]
  }
  return []
}

function radiusUtility(raw: string, tokenSet: ReadonlySet<string> | null): string {
  const val = raw.trim().toLowerCase()
  const canonical = RADIUS_MAP[val]
  if (canonical) return canonical
  const varMatch = /^var\(\s*(--radius-([a-zA-Z0-9_-]+))\s*\)$/.exec(raw.trim())
  if (varMatch?.[1] && varMatch[2] && (!tokenSet || tokenSet.has(varMatch[1]))) {
    return `rounded-${varMatch[2]}`
  }
  return `rounded-[${escapeArbitraryValue(raw)}]`
}

function borderShorthandUtilities(raw: string, tokenSet: ReadonlySet<string> | null): string[] {
  const val = raw.trim()
  if (val.toLowerCase() === 'none' || val === '0') return ['border-0']
  const out: string[] = []
  const parts = splitValueTokens(val)
  for (const part of parts) {
    const lower = part.toLowerCase()
    if (/^\d+(?:\.\d+)?(?:px|rem|em)$/.test(lower) || lower === '0') {
      out.push(BORDER_WIDTH_MAP[lower] ?? `border-[${escapeArbitraryValue(part)}]`)
    } else if (['solid', 'dashed', 'dotted', 'double'].includes(lower)) {
      out.push(`border-${lower}`)
    } else {
      out.push(colorUtility('border', part, tokenSet))
    }
  }
  return out
}

function splitValueTokens(value: string): string[] {
  const tokens: string[] = []
  let current = ''
  let depth = 0
  let quote = ''
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!
    if (quote) {
      current += ch
      if (ch === quote && value[i - 1] !== '\\') quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      current += ch
    } else if (ch === '(') {
      depth++
      current += ch
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1)
      current += ch
    } else if (/\s/.test(ch) && depth === 0) {
      if (current) {
        tokens.push(current)
        current = ''
      }
    } else {
      current += ch
    }
  }
  if (current) tokens.push(current)
  return tokens
}

function mapDeclarationToTailwind(prop: string, rawValue: string, tokenSet: ReadonlySet<string> | null): string[] {
  const value = rawValue.trim()
  const lower = value.toLowerCase()
  if (!value || prop.startsWith('--')) return []

  if (prop === 'display') return [DISPLAY_MAP[lower] ?? `[display:${escapeArbitraryValue(value)}]`]
  if (prop === 'position' && ['relative', 'absolute', 'fixed', 'sticky', 'static'].includes(lower)) return [lower]
  if (prop === 'flex-direction') return [FLEX_DIRECTION_MAP[lower] ?? `[flex-direction:${escapeArbitraryValue(value)}]`]
  if (prop === 'flex-wrap') return [FLEX_WRAP_MAP[lower] ?? `[flex-wrap:${escapeArbitraryValue(value)}]`]
  if (prop === 'justify-content') return [JUSTIFY_MAP[lower] ?? `justify-[${escapeArbitraryValue(value)}]`]
  if (prop === 'align-items') return [ALIGN_ITEMS_MAP[lower] ?? `items-[${escapeArbitraryValue(value)}]`]
  if (prop === 'align-self') return [ALIGN_SELF_MAP[lower] ?? `self-[${escapeArbitraryValue(value)}]`]
  if (prop === 'flex-grow') {
    if (value === '1') return ['grow']
    if (value === '0') return ['grow-0']
    return [`grow-[${escapeArbitraryValue(value)}]`]
  }
  if (prop === 'flex-shrink') {
    if (value === '1') return ['shrink']
    if (value === '0') return ['shrink-0']
    return [`shrink-[${escapeArbitraryValue(value)}]`]
  }
  if (prop === 'flex') {
    if (lower === '1 1 0%' || lower === '1') return ['flex-1']
    if (lower === '1 1 auto') return ['flex-auto']
    if (lower === '0 1 auto') return ['flex-initial']
    if (lower === 'none') return ['flex-none']
    return [`flex-[${escapeArbitraryValue(value)}]`]
  }
  if (prop === 'grid-template-columns') {
    const repeat = /^repeat\(\s*(\d+)\s*,\s*minmax\(\s*0\s*,\s*1fr\s*\)\s*\)$/i.exec(value)
    return [repeat?.[1] ? `grid-cols-${repeat[1]}` : `grid-cols-[${escapeArbitraryValue(value)}]`]
  }
  if (prop === 'grid-template-rows') {
    const repeat = /^repeat\(\s*(\d+)\s*,\s*minmax\(\s*0\s*,\s*1fr\s*\)\s*\)$/i.exec(value)
    return [repeat?.[1] ? `grid-rows-${repeat[1]}` : `grid-rows-[${escapeArbitraryValue(value)}]`]
  }
  if (prop === 'padding') return boxShorthandUtilities('p', value)
  if (prop === 'margin') return boxShorthandUtilities('m', value)
  const spacingPrefix = SPACING_PREFIX[prop]
  if (spacingPrefix) return [spacingUtility(spacingPrefix, value)]

  if (prop === 'color') return [colorUtility('text', value, tokenSet)]
  if (prop === 'background-color') return [colorUtility('bg', value, tokenSet)]
  if (prop === 'background') {
    if (/gradient\(|url\(/i.test(value)) return [`bg-[${escapeArbitraryValue(value)}]`]
    return [colorUtility('bg', value, tokenSet)]
  }
  if (prop === 'border-color') return [colorUtility('border', value, tokenSet)]
  if (prop === 'border-width') return [BORDER_WIDTH_MAP[lower] ?? `border-[${escapeArbitraryValue(value)}]`]
  if (prop === 'border-style' && ['solid', 'dashed', 'dotted', 'double', 'none'].includes(lower)) {
    return [`border-${lower}`]
  }
  if (prop === 'border') return borderShorthandUtilities(value, tokenSet)
  if (prop === 'border-radius') return [radiusUtility(value, tokenSet)]

  if (prop === 'font-size') {
    const varMatch = /^var\(\s*(--text-([a-zA-Z0-9_-]+))\s*\)$/.exec(value)
    if (varMatch?.[1] && varMatch[2] && (!tokenSet || tokenSet.has(varMatch[1]))) return [`text-${varMatch[2]}`]
    return [FONT_SIZE_MAP[lower] ?? `text-[${escapeArbitraryValue(value)}]`]
  }
  if (prop === 'font-weight') return [FONT_WEIGHT_MAP[lower] ?? `font-[${escapeArbitraryValue(value)}]`]
  if (prop === 'font-family') {
    const varMatch = /^var\(\s*(--font-([a-zA-Z0-9_-]+))\s*\)$/.exec(value)
    if (varMatch?.[1] && varMatch[2] && (!tokenSet || tokenSet.has(varMatch[1]))) return [`font-${varMatch[2]}`]
    return [`font-[${escapeArbitraryValue(value)}]`]
  }
  if (prop === 'line-height') return [LINE_HEIGHT_MAP[lower] ?? `leading-[${escapeArbitraryValue(value)}]`]
  if (prop === 'letter-spacing') return [LETTER_SPACING_MAP[lower] ?? `tracking-[${escapeArbitraryValue(value)}]`]
  if (prop === 'text-align' && ['left', 'center', 'right', 'justify'].includes(lower)) return [`text-${lower}`]
  if (prop === 'text-transform') {
    if (['uppercase', 'lowercase', 'capitalize'].includes(lower)) return [lower]
    if (lower === 'none') return ['normal-case']
  }
  if (prop === 'text-decoration' || prop === 'text-decoration-line') {
    if (lower === 'underline' || lower === 'line-through') return [lower]
    if (lower === 'none') return ['no-underline']
  }
  if (prop === 'white-space' && ['nowrap', 'pre', 'pre-wrap', 'pre-line', 'normal'].includes(lower)) {
    return [`whitespace-${lower}`]
  }
  if (prop === 'overflow' && ['hidden', 'auto', 'scroll', 'visible', 'clip'].includes(lower))
    return [`overflow-${lower}`]
  if (prop === 'overflow-x' && ['hidden', 'auto', 'scroll', 'visible', 'clip'].includes(lower)) {
    return [`overflow-x-${lower}`]
  }
  if (prop === 'overflow-y' && ['hidden', 'auto', 'scroll', 'visible', 'clip'].includes(lower)) {
    return [`overflow-y-${lower}`]
  }
  if (prop === 'box-sizing') {
    if (lower === 'border-box') return ['box-border']
    if (lower === 'content-box') return ['box-content']
  }
  if (prop === 'opacity') {
    const num = Number(value)
    if (Number.isFinite(num) && num >= 0 && num <= 1) {
      return [`opacity-${Math.round(num * 100)}`]
    }
    return [`opacity-[${escapeArbitraryValue(value)}]`]
  }
  if (prop === 'box-shadow') {
    if (lower === 'none') return ['shadow-none']
    return [`shadow-[${escapeArbitraryValue(value)}]`]
  }
  if (prop === 'cursor' && ['pointer', 'default', 'not-allowed', 'text', 'move', 'wait'].includes(lower)) {
    return [`cursor-${lower}`]
  }

  return [`[${prop}:${escapeArbitraryValue(value)}]`]
}

/** Converts CSS declarations into a deduplicated Tailwind v4 utility class list. */
export function stylesToTailwind(styles: StyleMap, tokenNames?: readonly string[]): string {
  const tokenSet = tokenNames ? new Set(tokenNames) : null
  const normalized = normalizeStyleMap(styles)
  const classes: string[] = []
  const seen = new Set<string>()
  for (const [prop, value] of Object.entries(normalized)) {
    for (const cls of mapDeclarationToTailwind(prop, value, tokenSet)) {
      if (!seen.has(cls)) {
        seen.add(cls)
        classes.push(cls)
      }
    }
  }
  return classes.join(' ')
}

function extractBodyNodes(html: string): { nodes: Tree.ChildNode[]; styles: string[] } {
  const trimmed = html.trim()
  if (!trimmed) return { nodes: [], styles: [] }
  const isFullDoc = /<!doctype\s+html|<html\b|<body\b/i.test(trimmed)
  const styles: string[] = []

  const collectStyles = (node: Tree.Node) => {
    if (isElement(node)) {
      if (node.tagName === 'style') {
        const text = node.childNodes.map((child) => (isTextNode(child) ? child.value : '')).join('')
        if (text.trim()) styles.push(text)
      } else {
        for (const child of node.childNodes) collectStyles(child)
      }
    } else if ('childNodes' in node) {
      for (const child of node.childNodes) collectStyles(child)
    }
  }

  if (isFullDoc) {
    const doc = parse(trimmed)
    collectStyles(doc)
    const htmlEl = doc.childNodes.find((n): n is Tree.Element => isElement(n) && n.tagName === 'html')
    const bodyEl = htmlEl?.childNodes.find((n): n is Tree.Element => isElement(n) && n.tagName === 'body')
    return { nodes: bodyEl?.childNodes ?? [], styles }
  }

  const fragment = parseFragment(trimmed)
  collectStyles(fragment)
  return { nodes: fragment.childNodes, styles }
}

/** Extracts inline declarations (plus `width`/`height` fallbacks) from the first element node. */
export function extractRootStyles(
  html: string,
  fallbackSize?: { width?: number; height?: number },
): Record<string, string> {
  const { nodes } = extractBodyNodes(html)
  const firstEl = nodes.find(
    (node): node is Tree.Element => isElement(node) && node.tagName !== 'style' && node.tagName !== 'script',
  )
  const styleAttr = firstEl?.attrs.find((attr) => attr.name === 'style')?.value
  const out: Record<string, string> = {}
  for (const [prop, val] of parseStyle(styleAttr)) {
    out[prop] = val
  }
  if (!out.width && fallbackSize?.width) out.width = `${fallbackSize.width}px`
  if (!out.height && fallbackSize?.height) out.height = `${fallbackSize.height}px`
  return out
}

function formatCssRule(selector: string, declarations: readonly (readonly [string, string])[]): string {
  const body = declarations.map(([prop, val]) => `  ${prop}: ${val};`).join('\n')
  return `${selector} {\n${body}\n}`
}

function buildFormattedCss(input: DevCodegenInput, extractedStyles: readonly string[]): string {
  const chunks: string[] = []
  const rawSources = [...(input.css?.trim() ? [input.css] : []), ...extractedStyles]

  for (const source of rawSources) {
    const root = safeParse(source)
    for (const node of root.nodes ?? []) {
      if (node.type === 'rule') {
        const decls: [string, string][] = []
        node.each((child) => {
          if (child.type === 'decl') decls.push([child.prop.trim(), child.value.trim()])
        })
        if (decls.length > 0) chunks.push(formatCssRule(node.selector.trim(), decls))
      } else if (node.type === 'atrule') {
        chunks.push(node.toString().trim())
      }
    }
  }

  const rootStyles = normalizeStyleMap(input.styles)
  if (Object.keys(rootStyles).length > 0) {
    const baseClass = (input.className ?? 'root').replace(/^\.+/, '') || 'root'
    chunks.push(formatCssRule(`.${baseClass}`, Object.entries(rootStyles)))
  } else if (chunks.length === 0) {
    const inlineStyles = extractRootStyles(input.html)
    if (Object.keys(inlineStyles).length > 0) {
      const baseClass = (input.className ?? 'root').replace(/^\.+/, '') || 'root'
      chunks.push(formatCssRule(`.${baseClass}`, Object.entries(inlineStyles)))
    }
  }

  return chunks.join('\n\n')
}

function toCssModules(css: string): CssModulesOutput {
  const classNames: Record<string, string> = {}
  if (!css.trim()) return { css: '', classNames }

  const root = safeParse(css)
  const processor = selectorParser((selectors) => {
    selectors.walkClasses((node) => {
      const original = node.value
      const camel = toCamelCase(original)
      classNames[original] = camel
      node.value = camel
    })
  })

  root.walkRules((rule) => {
    rule.selector = processor.processSync(rule.selector)
  })

  return { css: root.toString().trim(), classNames }
}

const JSX_TEXT_ESCAPE: Readonly<Record<string, string>> = {
  '{': "{'{'}",
  '}': "{'}'}",
  '<': "{'<'}",
  '>': "{'>'}",
}

function escapeJsxText(text: string): string {
  return text.replace(/[{}<>]/g, (ch) => JSX_TEXT_ESCAPE[ch] ?? ch)
}

function escapeJsString(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

function escapeJsxAttr(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function styleAttrToJsxObject(styleAttr: string): string {
  const entries: string[] = []
  for (const [prop, val] of parseStyle(styleAttr)) {
    const key = prop.startsWith('--') ? `'${escapeJsString(prop)}'` : toCamelCase(prop)
    entries.push(`${key}: '${escapeJsString(val)}'`)
  }
  return `{{ ${entries.join(', ')} }}`
}

interface ImportTracker {
  /** importPath -> Map<exportName, localName> */
  byPath: Map<string, Map<string, string>>
  usedLocals: Set<string>
}

function registerImport(tracker: ImportTracker, importPath: string, exportName: string): string {
  let bucket = tracker.byPath.get(importPath)
  if (!bucket) {
    bucket = new Map<string, string>()
    tracker.byPath.set(importPath, bucket)
  }
  const existing = bucket.get(exportName)
  if (existing) return existing

  let local = exportName
  let suffix = 2
  while (tracker.usedLocals.has(local)) {
    local = `${exportName}${suffix++}`
  }
  tracker.usedLocals.add(local)
  bucket.set(exportName, local)
  return local
}

function formatImports(tracker: ImportTracker): string {
  const lines: string[] = []
  for (const [importPath, symbols] of tracker.byPath) {
    const specifiers = [...symbols.entries()].map(([exported, local]) =>
      exported === local ? exported : `${exported} as ${local}`,
    )
    lines.push(`import { ${specifiers.join(', ')} } from '${escapeJsString(importPath)}'`)
  }
  return lines.join('\n')
}

function isInternalAttr(name: string): boolean {
  return name.startsWith(DOOP_ATTR_PREFIX)
}

function renderJsxAttrs(el: Tree.Element, isComponent: boolean, booleanProps: ReadonlySet<string>): string {
  const parts: string[] = []
  for (const attr of el.attrs) {
    const rawName = attr.name
    if (isInternalAttr(rawName)) continue
    if (isComponent && (rawName === 'component' || rawName === 'overrides')) continue

    const name = isComponent
      ? rawName.startsWith('aria-') || rawName.startsWith('data-')
        ? rawName
        : toCamelCase(rawName)
      : (JSX_ATTR_MAP[rawName.toLowerCase()] ?? rawName)

    if (rawName === 'style') {
      const styleExpr = styleAttrToJsxObject(attr.value)
      if (styleExpr !== '{{  }}') parts.push(`style=${styleExpr}`)
      continue
    }

    if (attr.value === '') {
      parts.push(name)
      continue
    }

    if (isComponent && (booleanProps.has(rawName) || attr.value === 'true' || attr.value === 'false')) {
      if (attr.value === 'true') parts.push(name)
      else if (attr.value === 'false') parts.push(`${name}={false}`)
      else parts.push(`${name}="${escapeJsxAttr(attr.value)}"`)
      continue
    }

    parts.push(`${name}="${escapeJsxAttr(attr.value)}"`)
  }
  return parts.length > 0 ? ` ${parts.join(' ')}` : ''
}

function renderJsxNode(
  node: Tree.ChildNode,
  depth: number,
  components: readonly DevComponentRef[],
  tracker: ImportTracker,
): string | null {
  const pad = '  '.repeat(depth)

  if (isTextNode(node)) {
    const trimmed = node.value.replace(/\s+/g, ' ').trim()
    if (!trimmed) return null
    return `${pad}${escapeJsxText(trimmed)}`
  }

  if (!isElement(node)) return null
  if (node.tagName === 'style' || node.tagName === 'script') return null

  if (node.tagName === 'template' && 'content' in node) {
    const template = node as Tree.Template
    const inner = template.content.childNodes
      .map((child) => renderJsxNode(child, depth, components, tracker))
      .filter((line): line is string => line !== null)
    return inner.length > 0 ? inner.join('\n') : null
  }

  if (node.tagName === USE_TAG) {
    const ref = node.attrs.find((attr) => attr.name === 'component')?.value?.trim() || 'Component'
    const def = components.length > 0 ? findComponent(components, ref) : undefined
    const exportCandidate = def?.code?.name?.trim()
    const exportName =
      exportCandidate && VALID_JS_IDENT_RE.test(exportCandidate) ? exportCandidate : toPascalCase(def?.name ?? ref)
    const importPath = def?.code?.path?.trim() || `./components/${exportName}`
    const localName = registerImport(tracker, importPath, exportName)
    const boolProps = new Set((def?.props ?? []).filter((prop) => prop.type === 'boolean').map((prop) => prop.name))
    const attrs = renderJsxAttrs(node, true, boolProps)
    const children = node.childNodes
      .map((child) => renderJsxNode(child, depth + 1, components, tracker))
      .filter((line): line is string => line !== null)
    if (children.length === 0) return `${pad}<${localName}${attrs} />`
    return `${pad}<${localName}${attrs}>\n${children.join('\n')}\n${pad}</${localName}>`
  }

  const tag = node.tagName
  const attrs = renderJsxAttrs(node, false, new Set())
  if (VOID_ELEMENTS.has(tag)) return `${pad}<${tag}${attrs} />`

  const children = node.childNodes
    .map((child) => renderJsxNode(child, depth + 1, components, tracker))
    .filter((line): line is string => line !== null)

  if (children.length === 0) return `${pad}<${tag}${attrs} />`
  if (
    children.length === 1 &&
    !children[0]!.includes('\n') &&
    children[0]!.trim().length < 60 &&
    !children[0]!.trim().startsWith('<')
  ) {
    return `${pad}<${tag}${attrs}>${children[0]!.trim()}</${tag}>`
  }
  return `${pad}<${tag}${attrs}>\n${children.join('\n')}\n${pad}</${tag}>`
}

function buildReactTsx(
  nodes: readonly Tree.ChildNode[],
  componentName: string,
  components: readonly DevComponentRef[],
): string {
  const safeName = VALID_JS_IDENT_RE.test(componentName) ? componentName : toPascalCase(componentName)
  const tracker: ImportTracker = { byPath: new Map(), usedLocals: new Set() }
  const visible = nodes.filter(
    (node) =>
      (isElement(node) && node.tagName !== 'style' && node.tagName !== 'script') ||
      (isTextNode(node) && node.value.trim().length > 0),
  )

  const bodyLines =
    visible.length === 0
      ? ['    null']
      : visible.length === 1
        ? [renderJsxNode(visible[0]!, 2, components, tracker) ?? '    null']
        : [
            '    <>',
            ...visible
              .map((child) => renderJsxNode(child, 3, components, tracker))
              .filter((line): line is string => line !== null),
            '    </>',
          ]

  const imports = formatImports(tracker)
  const fnBlock = `export function ${safeName}() {\n  return (\n${bodyLines.join('\n')}\n  )\n}`
  return imports ? `${imports}\n\n${fnBlock}` : fnBlock
}

/**
 * Generates CSS, CSS Modules, Tailwind v4 class list, and React TSX from an HTML/CSS snippet,
 * optional computed/inline styles, and an optional component registry.
 */
export function generateDevCode(input: DevCodegenInput): DevCodegenOutput {
  const { nodes, styles: embeddedStyles } = extractBodyNodes(input.html)
  const css = buildFormattedCss(input, embeddedStyles)
  const cssModules = toCssModules(css)
  const mergedForTailwind =
    input.styles && Object.keys(input.styles).length > 0 ? input.styles : extractRootStyles(input.html)
  const tailwind = stylesToTailwind(mergedForTailwind, input.tokenNames)
  const reactTsx = buildReactTsx(nodes, input.componentName ?? 'GeneratedComponent', input.components ?? [])

  return { css, cssModules, tailwind, reactTsx }
}

function parseLengthPx(raw: string | undefined): { num: number; label: string } {
  if (!raw) return { num: 0, label: '0' }
  const trimmed = raw.trim()
  if (!trimmed || trimmed === 'none' || trimmed === 'auto') return { num: 0, label: trimmed || '0' }
  const pxMatch = /^(-?\d+(?:\.\d+)?)px$/i.exec(trimmed)
  if (pxMatch) return { num: Number(pxMatch[1]), label: trimmed }
  const remMatch = /^(-?\d+(?:\.\d+)?)(?:rem|em)$/i.exec(trimmed)
  if (remMatch) return { num: Number(remMatch[1]) * 16, label: trimmed }
  const bare = Number(trimmed)
  if (Number.isFinite(bare)) return { num: bare, label: String(bare) }
  return { num: 0, label: trimmed }
}

function expandShorthand(
  raw: string | undefined,
): [string | undefined, string | undefined, string | undefined, string | undefined] {
  if (!raw) return [undefined, undefined, undefined, undefined]
  const parts = splitValueTokens(raw)
  if (parts.length === 1) return [parts[0], parts[0], parts[0], parts[0]]
  if (parts.length === 2) return [parts[0], parts[1], parts[0], parts[1]]
  if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]]
  if (parts.length >= 4) return [parts[0], parts[1], parts[2], parts[3]]
  return [undefined, undefined, undefined, undefined]
}

function buildSides(
  shorthand: string | undefined,
  topRaw: string | undefined,
  rightRaw: string | undefined,
  bottomRaw: string | undefined,
  leftRaw: string | undefined,
): BoxSides {
  const [st, sr, sb, sl] = expandShorthand(shorthand)
  const top = parseLengthPx(topRaw ?? st)
  const right = parseLengthPx(rightRaw ?? sr)
  const bottom = parseLengthPx(bottomRaw ?? sb)
  const left = parseLengthPx(leftRaw ?? sl)
  return {
    top: top.num,
    right: right.num,
    bottom: bottom.num,
    left: left.num,
    topLabel: top.label,
    rightLabel: right.label,
    bottomLabel: bottom.label,
    leftLabel: left.label,
  }
}

function extractBorderWidth(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (trimmed.toLowerCase() === 'none') return '0'
  const match = /^(\d+(?:\.\d+)?(?:px|rem|em)?)\b/i.exec(trimmed)
  return match?.[1]
}

/** Extracts numeric and label box model sides (`margin`, `border`, `padding`, `content`) from a style map. */
export function inspectBoxModel(styles: StyleMap): BoxModel {
  const map = normalizeStyleMap(styles)

  const borderFallback = extractBorderWidth(map.border)
  const margin = buildSides(
    map.margin,
    map['margin-top'],
    map['margin-right'],
    map['margin-bottom'],
    map['margin-left'],
  )
  const border = buildSides(
    map['border-width'] ?? borderFallback,
    map['border-top-width'] ?? extractBorderWidth(map['border-top']),
    map['border-right-width'] ?? extractBorderWidth(map['border-right']),
    map['border-bottom-width'] ?? extractBorderWidth(map['border-bottom']),
    map['border-left-width'] ?? extractBorderWidth(map['border-left']),
  )
  const padding = buildSides(
    map.padding,
    map['padding-top'],
    map['padding-right'],
    map['padding-bottom'],
    map['padding-left'],
  )
  const width = parseLengthPx(map.width)
  const height = parseLengthPx(map.height)

  return {
    margin,
    border,
    padding,
    content: {
      width: width.num,
      height: height.num,
      widthLabel: width.label,
      heightLabel: height.label,
    },
  }
}

function collectDeclarationValues(cssOrHtml: string): string[] {
  const trimmed = cssOrHtml.trim()
  if (!trimmed) return []
  const cleaned = trimmed.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '')

  const values: string[] = []
  const pushFromCss = (css: string) => {
    const root = safeParse(css)
    root.walkDecls((decl) => {
      // Custom property declarations define tokens; they are not hardcoded usages.
      if (decl.prop.trim().startsWith('--')) return
      values.push(decl.value)
    })
  }

  if (/<[a-z][\w-]*[\s>]/i.test(cleaned)) {
    const { nodes, styles } = extractBodyNodes(cleaned)
    for (const styleText of styles) pushFromCss(styleText)
    const walk = (node: Tree.Node) => {
      if (isElement(node)) {
        for (const attr of node.attrs) {
          const name = attr.name.toLowerCase()
          if (name === 'style') {
            for (const [prop, val] of parseStyle(attr.value)) {
              if (!prop.startsWith('--')) values.push(val)
            }
          } else if (name === 'fill' || name === 'stroke' || name === 'stop-color' || name === 'color') {
            values.push(attr.value)
          }
        }
        for (const child of node.childNodes) walk(child)
      }
    }
    for (const node of nodes) walk(node)
    return values
  }

  if (cleaned.includes('{')) {
    pushFromCss(cleaned)
    return values
  }

  // Declaration fragment (`color: var(--ink); background: #fff;`)
  pushFromCss(`:scope { ${cleaned} }`)
  return values
}

/**
 * Audits design token usage in CSS or HTML, reporting bound `var(--token)` references
 * versus hardcoded color literals outside custom property definitions.
 */
export function auditTokenUsage(cssOrHtml: string, tokenNames?: readonly string[]): TokenAudit {
  const known = tokenNames !== undefined ? new Set(tokenNames) : null
  const values = collectDeclarationValues(cssOrHtml)

  let boundCount = 0
  let hardcodedCount = 0
  const boundSet = new Set<string>()
  const unknownSet = new Set<string>()
  const hardcodedSet = new Set<string>()

  for (const rawValue of values) {
    // Strip var(...) calls first so fallback colors inside var(--x, #fff) aren't flagged as hardcoded.
    const withoutVars = rawValue.replace(VAR_REF_RE, (_, name: string) => {
      if (known === null || known.has(name)) {
        boundCount++
        boundSet.add(name)
      } else {
        unknownSet.add(name)
      }
      return ' '
    })

    for (const match of withoutVars.matchAll(COLOR_LITERAL_RE)) {
      const normalized = match[0].trim().toLowerCase()
      hardcodedCount++
      hardcodedSet.add(normalized)
    }
  }

  const total = boundCount + hardcodedCount
  return {
    boundCount,
    boundTokens: [...boundSet],
    unknownTokens: [...unknownSet],
    hardcodedColors: [...hardcodedSet],
    hardcodedCount,
    coverageRatio: total === 0 ? 1 : boundCount / total,
  }
}

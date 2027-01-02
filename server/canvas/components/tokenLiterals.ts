import safeParse from 'postcss-safe-parser'
import { resolveToken, type DesignToken, type TokenType } from '../../../shared/designTokens.ts'
import { designColors } from '../../../shared/printColors.ts'
import { declarationsOnly, normalHex } from '../frames/authoredCss.ts'

/**
 * The values some CSS writes out although a design token holds them. A value counts only when it
 * is the token's exactly, and only for a property the token's type is made for: 8px of padding is
 * no reason to name a radius.
 */

/** A literal and the token that holds it. Colors go by value alone, wherever they stand. */
export interface TokenLiteral {
  property?: string
  value: string
  token: string
}

const PROPERTY_TYPES: readonly (readonly [RegExp, readonly TokenType[]])[] = [
  [/^border(-[a-z]+)*-radius$/, ['radius']],
  [/^((padding|margin)(-[a-z]+)*|(row-|column-)?gap)$/, ['spacing']],
  [/^(min-|max-)?(width|height|inline-size|block-size)$/, ['spacing', 'container']],
  [/^font-size$/, ['fontSize']],
  [/^line-height$/, ['lineHeight']],
  [/^letter-spacing$/, ['letterSpacing']],
]

/** Properties whose words are names, never colors: `Arial Black`. A mask's color is only its alpha. */
export const COLORLESS = /^(?:-webkit-)?(?:font|mask|animation|transition|grid|counter|content)(?:-|$)/

export const COLOR_CALL = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/gi

/** One spelling for a value: `.50REM` is `0.5rem`; `#ABC` is `#aabbcc`, and `white` is `#ffffff`. */
export function spelled(value: string): string {
  const text = value.trim().toLowerCase().replace(/\s+/g, ' ')
  const [, number = '', unit = ''] = /^([+-]?\d*(?:\.\d+)?)([a-z%]*)$/.exec(text) ?? []
  if (/\d/.test(number)) return `${Number(number)}${unit}`
  if (/^(?:white|black|rgba?\([^()]*\))$/.test(text)) return designColors(`:${text};`)[0]?.hex ?? text
  return (text.startsWith('#') && normalHex(text)) || text
}

/** A value without its calls whose name `drops` picks, whatever is nested in them. One whose
 *  content `keeps` picks stays. */
export function withoutCalls(
  value: string,
  drops: (before: string) => boolean,
  keeps: (inside: string) => boolean = () => false,
): string {
  let kept = ''
  let inside = ''
  let depth = 0
  let before = ''
  for (const piece of value.split(/([()])/)) {
    if (depth) {
      depth += piece === '(' ? 1 : piece === ')' ? -1 : 0
      if (depth) inside += piece
      else if (keeps(inside)) kept += `(${inside})`
    } else if (piece === '(' && drops(before)) {
      depth = 1
      inside = ''
    } else kept += piece
    before = piece
  }
  return kept
}

/** What a declaration's value says itself: no strings, and no var(), whose fallback stands in for
 *  a token rather than replacing one. */
export function authoredValue(value: string): string {
  return withoutCalls(declarationsOnly(value), (before) => /\bvar$/i.test(before))
}

/** The size and line height a `font` shorthand sets: `600 14px/1.5 Inter`. A size is its only
 *  number with a unit, an oblique's angle aside. */
function fontParts(value: string): { property: string; part: string }[] {
  const [before = '', after = ''] = value.split('/')
  const size = before.split(/[\s,]+/).find((part) => /^[\d.]+(?!deg|grad|rad|turn)[a-z%]+$/i.test(part))
  const lineHeight = after.trim().split(/[\s,]+/)[0]
  return [
    ...(size ? [{ property: 'font-size', part: size }] : []),
    ...(lineHeight ? [{ property: 'line-height', part: lineHeight }] : []),
  ]
}

/** The parts of a declaration's value a token could stand for, each with the property it sets. */
function partsOf(property: string, value: string): { property: string; part: string }[] {
  const plain = withoutCalls(value, () => true)
  return property === 'font' ? fontParts(plain) : plain.split(/[\s/]+/).map((part) => ({ property, part }))
}

/** Tokens by type and value. One that changes with the theme is left out: naming it would change
 *  the design under another theme. So is zero, which needs no name. */
export function tokensByValue(tokens: readonly DesignToken[], themes: readonly string[]): Map<string, string> {
  const found = new Map<string, string>()
  for (const token of tokens) {
    const value = resolveToken(tokens, token.name)
    if (!value || themes.some((theme) => resolveToken(tokens, token.name, theme) !== value)) continue
    const spelling = spelled(value)
    const key = `${token.type} ${spelling}`
    if (parseFloat(spelling) !== 0 && !found.has(key)) found.set(key, token.name)
  }
  return found
}

/** Each value `css` hardcodes that a token holds, once, in the order written. */
export function tokenLiterals(
  css: string,
  tokens: readonly DesignToken[],
  themes: readonly string[] = [],
): TokenLiteral[] {
  const byValue = tokensByValue(tokens, themes)
  if (!byValue.size) return []
  const found = new Map<string, TokenLiteral>()
  safeParse(css).walkDecls((decl) => {
    const property = decl.prop.toLowerCase()
    const value = authoredValue(decl.value)
    const colors = COLORLESS.test(property)
      ? []
      : [...designColors(`:${value};`).map(({ hex }) => hex), ...(value.match(COLOR_CALL) ?? []).map(spelled)]
    for (const color of colors) {
      const token = byValue.get(`color ${color}`)
      if (token) found.set(token, { value: color, token })
    }
    for (const { property: sets, part } of partsOf(property, value)) {
      const types = PROPERTY_TYPES.find(([names]) => names.test(sets))?.[1] ?? []
      const literal = spelled(part)
      const token = types.map((type) => byValue.get(`${type} ${literal}`)).find(Boolean)
      if (token && !found.has(token)) found.set(token, { property: sets, value: literal, token })
    }
  })
  return [...found.values()]
}

import postcss, { type AtRule, type Declaration, type Rule } from 'postcss'
import safeParse from 'postcss-safe-parser'
import { effectiveValue, sortTokens, tailwindName, type DesignToken } from './designTokens.ts'

export type TokenCssMode = 'light-dark' | 'media' | 'data-theme'

export interface ExportLightDarkCssOptions {
  /** Dark-mode output format. Defaults to `'light-dark'`. */
  mode?: TokenCssMode
  /** Theme key holding dark overrides in `token.themes`. Defaults to `'dark'`. */
  darkTheme?: string
  /** Optional light theme key in `token.themes` (falls back to `token.value`). */
  lightTheme?: string
  /** Emit `color-scheme: light dark;` in `:root`. Defaults to `true` when dark overrides exist or mode is `'light-dark'`. */
  includeColorScheme?: boolean
  /** Attribute/class selector used in `'data-theme'` mode (and for non-color overrides in `'light-dark'` mode). */
  darkSelector?: string
  /** Append a Tailwind v4 `@theme inline { ... }` block mapping namespaced tokens. */
  includeThemeInline?: boolean
  /** Indentation per nesting level. Defaults to two spaces. */
  indent?: string
}

export interface ParsedCssToken {
  name: string
  value: string
  themes?: Record<string, string>
}

export interface ParsedCssTokens {
  /** All parsed custom properties in encounter order. */
  tokens: ParsedCssToken[]
  /** Convenience map of token name to light/default value. */
  light: Record<string, string>
  /** Convenience map of token name to dark override. */
  dark: Record<string, string>
  /** All themed overrides keyed by theme name (`dark`, `brand`, ...). */
  themes: Record<string, Record<string, string>>
}

export interface TokenDiffChange {
  name: string
  from: { value: string; themes?: Record<string, string> }
  to: { value: string; themes?: Record<string, string> }
  /** Fields that changed (`'value'` and/or `'theme:<name>'`). */
  fields: string[]
}

export interface TokenCssDiff {
  added: ParsedCssToken[]
  removed: DesignToken[]
  changed: TokenDiffChange[]
  unchanged: string[]
}

const DEFAULT_DARK_SELECTOR = '[data-theme="dark"]'
const DARK_MEDIA_RE = /prefers-color-scheme\s*:\s*dark/i
const THEME_ATTR_RE = /\[data-(?:doop-)?theme\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s\]"']+))\]/i
const CUSTOM_PROP_RE = /^--[a-zA-Z0-9_-]+$/

function isRootSelector(selector: string): boolean {
  return selector
    .split(',')
    .map((part) => part.trim())
    .some((part) => part === ':root')
}

function themeFromSelector(selector: string): string | null {
  const parts = selector.split(',').map((part) => part.trim())
  for (const part of parts) {
    const match = THEME_ATTR_RE.exec(part)
    if (match) {
      const name = match[1] ?? match[2] ?? match[3]
      if (name) return name
    }
    if (part === '.dark' || part === ':root.dark') return 'dark'
  }
  return null
}

/** Splits `light-dark(a, b)` into `[a, b]` while respecting nested parens and quotes. */
function splitLightDark(raw: string): [string, string] | null {
  const trimmed = raw.trim()
  if (!/^light-dark\s*\(/i.test(trimmed) || !trimmed.endsWith(')')) return null
  const openIndex = trimmed.indexOf('(')
  const inner = trimmed.slice(openIndex + 1, -1)
  let depth = 0
  let quote = ''
  let commaIndex = -1

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]
    if (quote) {
      if (ch === quote && inner[i - 1] !== '\\') quote = ''
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '(') {
      depth++
    } else if (ch === ')') {
      depth--
      if (depth < 0) return null
    } else if (ch === ',' && depth === 0) {
      if (commaIndex !== -1) return null
      commaIndex = i
    }
  }

  if (depth !== 0 || commaIndex === -1) return null
  const light = inner.slice(0, commaIndex).trim()
  const dark = inner.slice(commaIndex + 1).trim()
  if (!light || !dark) return null
  return [light, dark]
}

function normalizeValue(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

function tailwindNames(tokens: readonly DesignToken[]): Map<string, string> {
  const raw = new Set(tokens.map((token) => token.name))
  const counts = new Map<string, number>()
  for (const token of tokens) {
    const name = tailwindName(token)
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return new Map(
    tokens.map((token) => {
      const name = tailwindName(token)
      const collides = (counts.get(name) ?? 0) > 1 || (name !== token.name && raw.has(name))
      return [token.name, collides ? token.name : name]
    }),
  )
}

function rewriteTokenRefs(value: string, renamed: Map<string, string>): string {
  return value.replace(/var\(\s*(--[a-zA-Z0-9_-]+)((?:\s|\/\*[\s\S]*?\*\/)*[,)])/g, (whole, name: string, end) =>
    renamed.has(name) ? `var(${renamed.get(name)}${end}` : whole,
  )
}

/**
 * Exports Doop design tokens as CSS custom properties using CSS `light-dark()`,
 * `@media (prefers-color-scheme: dark)`, or `[data-theme="dark"]`, with an optional
 * Tailwind v4 `@theme inline` block.
 */
export function exportTokensAsLightDarkCss(
  tokens: readonly DesignToken[],
  options: ExportLightDarkCssOptions = {},
): string {
  if (!tokens.length) return ''

  const mode = options.mode ?? 'light-dark'
  const darkTheme = options.darkTheme ?? 'dark'
  const lightTheme = options.lightTheme
  const darkSelector = options.darkSelector ?? DEFAULT_DARK_SELECTOR
  const indent = options.indent ?? '  '
  const sorted = sortTokens(tokens)

  const entries = sorted.map((token) => {
    const light = lightTheme ? effectiveValue(token, lightTheme) : token.value
    const override = token.themes?.[darkTheme]
    const hasDark = override !== undefined && normalizeValue(override) !== normalizeValue(light)
    const dark = hasDark ? override : undefined
    return { token, light, dark }
  })

  const hasAnyDark = entries.some((entry) => entry.dark !== undefined)
  const includeColorScheme = options.includeColorScheme ?? (mode === 'light-dark' || (mode === 'media' && hasAnyDark))

  const rootLines: string[] = []
  if (includeColorScheme) rootLines.push(`${indent}color-scheme: light dark;`)

  const fallbackDarkLines: string[] = []

  for (const { token, light, dark } of entries) {
    if (mode === 'light-dark') {
      if (dark !== undefined && token.type === 'color') {
        rootLines.push(`${indent}${token.name}: light-dark(${light}, ${dark});`)
      } else {
        rootLines.push(`${indent}${token.name}: ${light};`)
        if (dark !== undefined) fallbackDarkLines.push(`${indent}${token.name}: ${dark};`)
      }
    } else {
      rootLines.push(`${indent}${token.name}: ${light};`)
      if (dark !== undefined) fallbackDarkLines.push(`${indent}${token.name}: ${dark};`)
    }
  }

  const blocks: string[] = [`:root {\n${rootLines.join('\n')}\n}`]

  if (fallbackDarkLines.length > 0) {
    if (mode === 'media') {
      const inner = fallbackDarkLines.map((line) => `${indent}${line}`).join('\n')
      blocks.push(`@media (prefers-color-scheme: dark) {\n${indent}:root {\n${inner}\n${indent}}\n}`)
    } else {
      blocks.push(`${darkSelector} {\n${fallbackDarkLines.join('\n')}\n}`)
    }
  }

  if (options.includeThemeInline) {
    const renamed = tailwindNames(sorted)
    const themeLines = entries.map(({ token, light, dark }) => {
      const twName = renamed.get(token.name) ?? token.name
      if (twName !== token.name) return `${indent}${twName}: var(${token.name});`
      const rewrittenLight = rewriteTokenRefs(light, renamed)
      if (mode === 'light-dark' && dark !== undefined && token.type === 'color') {
        return `${indent}${twName}: light-dark(${rewrittenLight}, ${rewriteTokenRefs(dark, renamed)});`
      }
      return `${indent}${twName}: ${rewrittenLight};`
    })
    blocks.push(`@theme inline {\n${themeLines.join('\n')}\n}`)
  }

  return blocks.join('\n\n')
}

function recordThemeValue(
  themes: Record<string, Record<string, string>>,
  dark: Record<string, string>,
  theme: string,
  name: string,
  value: string,
) {
  let bucket = themes[theme]
  if (!bucket) {
    bucket = {}
    themes[theme] = bucket
  }
  bucket[name] = value
  if (theme === 'dark') dark[name] = value
}

/**
 * Parses CSS custom property declarations from `:root`, `[data-theme="..."]`,
 * `[data-doop-theme="..."]`, `.dark`, `@media (prefers-color-scheme: dark)`,
 * `@theme` / `@theme inline`, and `light-dark(light, dark)` values. Comments are ignored.
 */
export function parseCssTokens(css: string): ParsedCssTokens {
  const light: Record<string, string> = {}
  const dark: Record<string, string> = {}
  const themes: Record<string, Record<string, string>> = {}
  const order: string[] = []
  const seen = new Set<string>()

  const track = (name: string) => {
    if (!seen.has(name)) {
      seen.add(name)
      order.push(name)
    }
  }

  const root = safeParse(css)

  const handleDecl = (decl: Declaration, scope: 'light' | { theme: string }) => {
    const name = decl.prop.trim()
    if (!CUSTOM_PROP_RE.test(name)) return
    const value = decl.value.trim()
    if (!value) return
    track(name)

    if (scope === 'light') {
      const pair = splitLightDark(value)
      if (pair) {
        light[name] = pair[0]
        recordThemeValue(themes, dark, 'dark', name, pair[1])
      } else {
        light[name] = value
      }
      return
    }

    recordThemeValue(themes, dark, scope.theme, name, value)
  }

  const walkRule = (rule: Rule, mediaDark: boolean) => {
    const selector = rule.selector.trim()
    const explicitTheme = themeFromSelector(selector)
    if (explicitTheme) {
      rule.each((child) => {
        if (child.type === 'decl') handleDecl(child, { theme: explicitTheme })
      })
      return
    }
    if (isRootSelector(selector)) {
      const scope = mediaDark ? ({ theme: 'dark' } as const) : 'light'
      rule.each((child) => {
        if (child.type === 'decl') handleDecl(child, scope)
      })
    }
  }

  const walkAtRule = (atRule: AtRule) => {
    const name = atRule.name.toLowerCase()
    if (name === 'theme') {
      atRule.each((child) => {
        if (child.type === 'decl') handleDecl(child, 'light')
      })
      return
    }
    if (name === 'media' && DARK_MEDIA_RE.test(atRule.params)) {
      atRule.each((child) => {
        if (child.type === 'rule') walkRule(child, true)
      })
    }
  }

  // Fallback check: accept PostCSS root nodes uniformly even if css contains syntax quirks.
  const nodes = root.nodes ?? postcss.root().nodes
  for (const node of nodes) {
    if (node.type === 'rule') walkRule(node, false)
    else if (node.type === 'atrule') walkAtRule(node)
  }

  const tokens: ParsedCssToken[] = order.map((name) => {
    const tokenThemes: Record<string, string> = {}
    for (const [themeName, bucket] of Object.entries(themes)) {
      const value = bucket[name]
      if (value !== undefined) tokenThemes[themeName] = value
    }
    const baseValue = light[name] ?? dark[name] ?? Object.values(tokenThemes)[0] ?? ''
    return Object.keys(tokenThemes).length > 0
      ? { name, value: baseValue, themes: tokenThemes }
      : { name, value: baseValue }
  })

  return { tokens, light, dark, themes }
}

/**
 * Compares the current Doop design token list against a target CSS stylesheet.
 * Reports added, removed, changed, and unchanged tokens by normalized value and theme overrides.
 */
export function diffCssTokens(currentTokens: readonly DesignToken[], targetCss: string): TokenCssDiff {
  const parsed = parseCssTokens(targetCss)
  const currentByName = new Map(currentTokens.map((token) => [token.name, token]))
  const targetByName = new Map(parsed.tokens.map((token) => [token.name, token]))

  const added: ParsedCssToken[] = []
  const removed: DesignToken[] = []
  const changed: TokenDiffChange[] = []
  const unchanged: string[] = []

  for (const current of currentTokens) {
    const target = targetByName.get(current.name)
    if (!target) {
      removed.push(current)
      continue
    }

    const fields: string[] = []
    if (normalizeValue(current.value) !== normalizeValue(target.value)) {
      fields.push('value')
    }

    const themeNames = new Set([...Object.keys(current.themes ?? {}), ...Object.keys(target.themes ?? {})])
    for (const themeName of [...themeNames].sort()) {
      const fromVal = current.themes?.[themeName]
      const toVal = target.themes?.[themeName]
      if (fromVal === undefined && toVal === undefined) continue
      if (fromVal === undefined || toVal === undefined || normalizeValue(fromVal) !== normalizeValue(toVal)) {
        fields.push(`theme:${themeName}`)
      }
    }

    if (fields.length > 0) {
      changed.push({
        name: current.name,
        from: {
          value: current.value,
          ...(current.themes && Object.keys(current.themes).length > 0 ? { themes: { ...current.themes } } : {}),
        },
        to: {
          value: target.value,
          ...(target.themes && Object.keys(target.themes).length > 0 ? { themes: { ...target.themes } } : {}),
        },
        fields,
      })
    } else {
      unchanged.push(current.name)
    }
  }

  for (const target of parsed.tokens) {
    if (!currentByName.has(target.name)) {
      added.push(target)
    }
  }

  return { added, removed, changed, unchanged }
}

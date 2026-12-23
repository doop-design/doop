import { DOOP_ATTR } from '../shared/doopAttrs.ts'

/* What the CSS an author wrote into a frame says: its colors and its fonts. */

const DOOP_STYLE = new RegExp(
  `<style\\b[^>]*\\b(?:${DOOP_ATTR.tokens}|${DOOP_ATTR.fonts}|${DOOP_ATTR.componentCss})\\b[^>]*>[\\s\\S]*?</style>`,
  'gi',
)

/** The CSS the author wrote: their <style> blocks and style attributes, without the blocks Doop writes. */
export function authoredCss(html: string): { sheets: string[]; inline: string[] } {
  const own = html.replace(DOOP_STYLE, '')
  const sheets = [...own.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((match) => match[1] ?? '')
  const inline = [...own.matchAll(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((match) => match[1] ?? match[2] ?? '')
  return { sheets, inline }
}

/** `#abc` and `#AABBCC` as one key; alpha forms are left alone. */
export function normalHex(hex: string): string | null {
  const body = hex.slice(1).toLowerCase()
  if (body.length === 3) return `#${[...body].map((digit) => digit + digit).join('')}`
  return body.length === 6 ? `#${body}` : null
}

/** What CSS says once comments, strings and url(…) are gone: `#abc` in those is no color. */
export function declarationsOnly(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/url\([^)]*\)/gi, ' ')
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, ' ')
}

/** Hex colors in declaration values: a sheet's rule bodies (never its selectors), or a style attribute. */
export function hexesIn(css: string, { sheet }: { sheet: boolean }): Set<string> {
  const clean = declarationsOnly(css)
  const bodies = sheet ? [...clean.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1] ?? '') : [clean]
  const found = new Set<string>()
  for (const body of bodies) {
    for (const decl of body.matchAll(/:([^;]+)/g)) {
      for (const match of (decl[1] ?? '').matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
        const hex = normalHex(match[0])
        if (hex) found.add(hex)
      }
    }
  }
  return found
}

const GENERIC_FONTS = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'inherit',
  'initial',
  'unset',
  '-apple-system',
  'blinkmacsystemfont',
])

/** The first named family of each font-family declaration, `var(--…)` and generics left out. */
function fontsIn(css: string): Set<string> {
  const found = new Set<string>()
  for (const match of css.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
    const first = (match[1] ?? '')
      .split(',')[0]
      ?.trim()
      .replace(/^['"]|['"]$/g, '')
    if (!first || first.startsWith('var(') || GENERIC_FONTS.has(first.toLowerCase())) continue
    found.add(first)
  }
  return found
}

/** The colors and fonts a document's own CSS names, each once, in the order they come. */
export function styleIn(html: string): { colors: string[]; fonts: string[] } {
  const { sheets, inline } = authoredCss(html)
  const colors = new Set([
    ...sheets.flatMap((sheet) => [...hexesIn(sheet, { sheet: true })]),
    ...inline.flatMap((style) => [...hexesIn(style, { sheet: false })]),
  ])
  return { colors: [...colors], fonts: [...new Set([...sheets, ...inline].flatMap((block) => [...fontsIn(block)]))] }
}

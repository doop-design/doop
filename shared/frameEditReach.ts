/**
 * Whether an `edit_frame_html` find/replace can change how a frame looks, and so whether the
 * agent is asked to screenshot it (#648). The strings usually say so — a tag, a `style=`
 * attribute, a declaration — but a bare value (`#111` → `#c00`) is styling inside CSS and copy
 * inside a paragraph, so the frame's document decides by where the value sits.
 */
export type EditReach = 'visual' | 'text'

const MARKUP = /[<>]/
const STYLE_ATTRIBUTE = /\b(?:style|class|id)\s*=/
/** A declaration needs a property name AND its colon: `Top stories` is prose, `top: 0` styling. */
const CSS_DECLARATION =
  /\b(?:color|background|border|outline|box-shadow|text-shadow|font|line-height|letter-spacing|text-align|text-decoration|opacity|display|position|inset|top|right|bottom|left|z-index|width|height|min|max|margin|padding|gap|flex|grid|transform|transition|animation|overflow|cursor|fill|stroke|content|filter|backdrop|aspect-ratio|scale|rotate|translate)\s*:/i
/** `margin-inline-start: 0`, and other property names the spec grows. */
const HYPHENATED_DECLARATION = /(?:^|[\s;"'{])[a-z]+(?:-[a-z]+)+\s*:\s*\S/i

function insideStyleBlock(html: string, index: number): boolean {
  const open = html.lastIndexOf('<style', index)
  if (open < 0) return false
  return html.lastIndexOf('</style', index) < open
}

/** A `style="..."` (or single-quoted) attribute whose value spans `index`. */
function insideStyleAttribute(html: string, index: number): boolean {
  const tagStart = html.lastIndexOf('<', index)
  const tagEnd = html.indexOf('>', index)
  if (tagStart < 0 || tagEnd < 0) return false
  const tag = html.slice(tagStart, tagEnd)
  const offset = index - tagStart
  for (const match of tag.matchAll(/\bstyle\s*=\s*(["'])([\s\S]*?)\1/gi)) {
    const valueStart = (match.index ?? 0) + match[0].indexOf(match[1]!) + 1
    const valueEnd = valueStart + match[2]!.length
    if (offset >= valueStart && offset < valueEnd) return true
  }
  return false
}

export function editReach(find: string, replace: string, htmlAfter?: string): EditReach {
  for (const side of [find, replace]) {
    if (
      MARKUP.test(side) ||
      STYLE_ATTRIBUTE.test(side) ||
      CSS_DECLARATION.test(side) ||
      HYPHENATED_DECLARATION.test(side)
    )
      return 'visual'
  }
  if (htmlAfter) {
    /* the replacement is in the document now; the find may not be, verbatim */
    for (const [needle, html] of [
      [replace, htmlAfter],
      [find, htmlAfter],
    ] as const) {
      if (!needle) continue
      const at = html.indexOf(needle)
      if (at >= 0 && (insideStyleBlock(html, at) || insideStyleAttribute(html, at))) return 'visual'
    }
  }
  return 'text'
}

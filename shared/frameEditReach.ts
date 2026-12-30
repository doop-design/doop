/**
 * Whether an `edit_frame_html` find/replace can change how a frame looks, and so whether the
 * agent is asked to screenshot it (#648). The strings usually say so — a tag, a `style=`
 * attribute, a declaration — but a bare value (`#111` → `#c00`) is styling inside CSS and copy
 * inside a paragraph, so the frame's document decides by where the value sits.
 */
export type EditReach = 'visual' | 'text'

const MARKUP = /[<>]/
/** Attributes whose value is appearance: a swap or a resize shows even when the string is
 *  a filename or a bare token. `placeholder`, `alt`, `value` and the like are copy. */
const VISUAL_ATTRS = ['style', 'class', 'id', 'src', 'srcset', 'poster', 'width', 'height']
const STYLE_ATTRIBUTE = new RegExp(`\\b(?:${VISUAL_ATTRS.join('|')})\\s*=`)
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

/** A visual attribute's value spanning `index`, so a bare filename or class token inside one
 *  is classified by where it sits rather than by what it looks like. */
function insideVisualAttribute(html: string, index: number): boolean {
  const tagStart = html.lastIndexOf('<', index)
  const tagEnd = html.indexOf('>', index)
  if (tagStart < 0 || tagEnd < 0) return false
  const tag = html.slice(tagStart, tagEnd)
  const offset = index - tagStart
  const valueAt = new RegExp(`\\b(?:${VISUAL_ATTRS.join('|')})\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'gi')
  for (const match of tag.matchAll(valueAt)) {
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
      if (at >= 0 && (insideStyleBlock(html, at) || insideVisualAttribute(html, at))) return 'visual'
    }
  }
  return 'text'
}

import type { ElementInfo, StylePatch } from './frameBridge'

/**
 * Padding and gap as the Design panel edits them: side by side, whatever shorthand the
 * document wrote. While a shorthand holds a `var()` its longhands read empty, and writing one
 * of them makes the browser save the rest empty too, which drops them when the frame is opened
 * again. So a side is read out of the shorthand, and an edit to one writes its siblings out.
 */

const PADDING = ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'] as const
const GAP = ['row-gap', 'column-gap'] as const

export type SpacingProperty = (typeof PADDING)[number] | (typeof GAP)[number]
export type SpacingInfo = Pick<ElementInfo, 'inline' | 'padding' | 'rowGap' | 'columnGap' | 'spacingVars'>

const isGap = (property: SpacingProperty) => property === 'row-gap' || property === 'column-gap'

/** The values of a shorthand, split at the spaces outside its functions. */
function shorthandParts(value: string): string[] {
  const parts: string[] = []
  let depth = 0
  let part = ''
  for (const char of value.trim()) {
    if (char === '(') depth++
    if (char === ')') depth--
    if (depth === 0 && /\s/.test(char)) {
      if (part) parts.push(part)
      part = ''
    } else part += char
  }
  return part ? [...parts, part] : parts
}

/** Whether a part of a shorthand is several lengths once its token is read ("8px 12px"),
 *  which no single side can take. */
function holdsSeveral(part: string, vars: SpacingInfo['spacingVars']): boolean {
  const [, name = '', fallback = ''] = /^var\(\s*(--[^\s,)]+)\s*(?:,(.*))?\)$/s.exec(part) ?? []
  if (!name) return false
  if (vars[name]) return shorthandParts(vars[name]).length > 1
  const spare = shorthandParts(fallback)
  return spare.length > 1 || spare.some((value) => holdsSeveral(value, vars))
}

/** The spacing as it is laid out, in px: what a field shows and a detached token leaves. */
export function spacingLiteral(info: SpacingInfo, property: SpacingProperty): string {
  const value =
    property === 'row-gap'
      ? info.rowGap
      : property === 'column-gap'
        ? info.columnGap
        : info.padding[PADDING.indexOf(property)]
  return `${value ?? 0}px`
}

/** What the element's own style gives one side or axis, read out of the shorthand when that
 *  is where it is written; undefined when the style says nothing about it. */
export function spacingValue(info: SpacingInfo, property: SpacingProperty): string | undefined {
  const own = info.inline[property]
  if (own) return own
  const shorthand = info.inline[isGap(property) ? 'gap' : 'padding']
  if (!shorthand) return undefined
  const parts = shorthandParts(shorthand)
  /* the parts no longer line up with the sides */
  if (parts.some((part) => holdsSeveral(part, info.spacingVars))) return spacingLiteral(info, property)
  /* CSS's own fill-in: a missing left repeats the right, a missing bottom the top */
  const sides: readonly SpacingProperty[] = isGap(property) ? GAP : PADDING
  const index = sides.indexOf(property)
  return parts[index] ?? parts[index - 2] ?? parts[0]
}

/** The styles that set these sides or axes to a value and leave the others as they are. A linked
 *  part's styles are saved beside its component's, whose shorthand stays: only the edit is sent. */
export function spacingPatch(
  info: SpacingInfo,
  properties: readonly SpacingProperty[],
  value: string,
  linked = false,
): StylePatch {
  const patch: StylePatch = {}
  for (const property of linked ? [] : properties) {
    for (const sibling of isGap(property) ? GAP : PADDING) {
      const kept = info.inline[sibling] === '' ? spacingValue(info, sibling) : undefined
      if (kept) patch[sibling] = kept
    }
  }
  for (const property of properties) patch[property] = value
  return patch
}

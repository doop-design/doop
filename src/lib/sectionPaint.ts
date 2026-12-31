import { resolveToken, type DesignToken } from '../../shared/designTokens'
import type { CanvasSection } from '../../shared/types'
import { parseColor, toHex } from './colorModel'

export function sectionToken(tokens: readonly DesignToken[] | undefined, name: string | undefined) {
  if (!name || !tokens?.some((token) => token.name === name && token.type === 'color')) return null
  const paint = parseColor(resolveToken(tokens, name))
  if (!paint) return null
  return { hex: toHex(paint), opacity: paint.a < 1 ? Math.round(paint.a * 100) : undefined }
}

export function sectionPaint(section: CanvasSection, tokens?: readonly DesignToken[]) {
  const fill = sectionToken(tokens, section.colorToken)
  const border = sectionToken(tokens, section.strokeToken)
  const color = fill?.hex ?? section.color
  const stroke = border?.hex ?? section.stroke
  const tokenOpacity = fill ? fill.opacity : section.colorToken ? section.colorTokenOpacity : undefined
  const fillOpacity = section.fillOpacity ?? tokenOpacity ?? (color ? 16 : 5)
  return { color, stroke, fillOpacity, tokenOpacity }
}

export function parseHex(input: string) {
  const hex = input.trim().replace(/^#/, '').toLowerCase()
  if (!/^([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(hex)) return null
  const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex
  const at = (i: number) => parseInt(full.slice(i, i + 2), 16)
  return { r: at(0), g: at(2), b: at(4), a: full.length === 8 ? Number((at(6) / 255).toFixed(3)) : 1 }
}

export function colorAlpha(color: string): number {
  const text = color.trim().toLowerCase()
  if (text === 'transparent') return 0
  if (text.startsWith('#')) return parseHex(text)?.a ?? 1
  const alpha =
    /^(?:rgba?|hsla?)\([^,]+,[^,]+,[^,]+,\s*([^,\s]+)\s*\)$/.exec(text)?.[1] ?? /\/\s*([^\s)]+)\s*\)$/.exec(text)?.[1]
  if (alpha === undefined) return 1
  const value = parseFloat(alpha) / (alpha.endsWith('%') ? 100 : 1)
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1
}

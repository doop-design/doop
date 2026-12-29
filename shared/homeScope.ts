/** A workspace or a folder inside it, besides the three fixed Home views. */
export type HomeScope = 'all' | 'mine' | 'shared' | 'archived' | `ws:${string}`

export function isHomeScope(value: unknown): value is HomeScope {
  return (
    value === 'all' ||
    value === 'mine' ||
    value === 'shared' ||
    value === 'archived' ||
    (typeof value === 'string' && /^ws:[\w-]+(?:\/[\w-]+)?$/.test(value))
  )
}

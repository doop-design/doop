import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { ICON_STROKE_RE } from '../../shared/iconTag.ts'

/**
 * Serves `lucide/*` icons directly from the installed `lucide-react` package's ESM icon data
 * so Doop avoids Iconify 429 rate limits and answers Lucide requests locally in <1 ms.
 */

const ICON_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20})$/
const SIZE_RE = /^(?:\d{1,4}(?:\.\d{1,2})?|auto|unset|none)$/
const NODE_BLOCK_RE = /\bnode\s*:\s*\[([\s\S]*?)\]\s*(?:,\s*(?:aliases|name|size)|})/
const TUPLE_RE = /\[\s*"(path|circle|rect|line|polyline|polygon|ellipse)"\s*,\s*\{([^}]*)\}\s*\]/g
const ATTR_RE = /(?:"([a-zA-Z0-9-]+)"|([a-zA-Z0-9-]+))\s*:\s*"([^"]*)"/g

const require = createRequire(import.meta.url)

const LUCIDE_ICONS_DIR: string | null = (() => {
  try {
    const pkgPath = require.resolve('lucide-react/package.json')
    const dir = path.join(path.dirname(pkgPath), 'dist', 'esm', 'icons')
    return fs.existsSync(dir) ? dir : null
  } catch {
    return null
  }
})()

const parsedCache = new Map<string, string | null>()

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function readLucideInner(name: string): string | null {
  if (!LUCIDE_ICONS_DIR || !ICON_NAME_RE.test(name)) return null
  if (parsedCache.has(name)) return parsedCache.get(name) ?? null
  const filePath = path.join(LUCIDE_ICONS_DIR, `${name}.mjs`)
  let inner: string | null = null
  try {
    const source = fs.readFileSync(filePath, 'utf8')
    const block = NODE_BLOCK_RE.exec(source)?.[1]
    if (block) {
      const elements: string[] = []
      for (const match of block.matchAll(TUPLE_RE)) {
        const tag = match[1]!
        const rawAttrs = match[2]!
        const attrs: string[] = []
        for (const attr of rawAttrs.matchAll(ATTR_RE)) {
          const key = attr[1] ?? attr[2]
          const val = attr[3]
          if (!key || val === undefined || key === 'key') continue
          attrs.push(`${key}="${escapeAttr(val)}"`)
        }
        elements.push(attrs.length ? `<${tag} ${attrs.join(' ')}/>` : `<${tag}/>`)
      }
      if (elements.length) inner = elements.join('')
    }
  } catch {
    inner = null
  }
  parsedCache.set(name, inner)
  return inner
}

/** True when `name` exists locally in `lucide-react` and parses to SVG elements. */
export function hasLocalLucide(name: string): boolean {
  return readLucideInner(name) !== null
}

/** Render a Lucide icon SVG from local `lucide-react`, or null to fall back to Iconify. */
export function localLucideSvg(name: string, query: Record<string, unknown>): Buffer | null {
  /* Iconify-only transform params fall back to the upstream proxy. */
  if (query.rotate !== undefined || query.flip !== undefined || query.box !== undefined) return null
  const inner = readLucideInner(name)
  if (!inner) return null
  const rawColor = typeof query.color === 'string' && COLOR_RE.test(query.color) ? query.color : 'currentColor'
  const rawWidth = typeof query.width === 'string' && SIZE_RE.test(query.width) ? query.width : '1em'
  const rawHeight = typeof query.height === 'string' && SIZE_RE.test(query.height) ? query.height : '1em'
  const rawStroke =
    typeof query.stroke === 'string' && ICON_STROKE_RE.test(query.stroke.trim()) ? query.stroke.trim() : '2'
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${rawWidth}" height="${rawHeight}" viewBox="0 0 24 24" fill="none" stroke="${rawColor}" stroke-width="${rawStroke}" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`,
    'utf8',
  )
}

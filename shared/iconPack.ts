/**
 * Iconify icon packs a canvas or workspace can choose as its default UI icon set.
 * Any valid Iconify prefix (`a-z0-9-`) works at runtime; this curated roster drives
 * the UI pickers and Dev Mode React import codegen.
 */

export interface IconPackSpec {
  readonly id: string
  readonly label: string
  readonly reactPackage: string | null
  readonly reactStyle: 'lucide' | 'tabler' | 'phosphor' | 'iconify'
}

export const ICON_PACKS: readonly IconPackSpec[] = [
  { id: 'lucide', label: 'Lucide', reactPackage: 'lucide-react', reactStyle: 'lucide' },
  { id: 'ph', label: 'Phosphor', reactPackage: '@phosphor-icons/react', reactStyle: 'phosphor' },
  { id: 'tabler', label: 'Tabler', reactPackage: '@tabler/icons-react', reactStyle: 'tabler' },
  { id: 'heroicons', label: 'Heroicons', reactPackage: null, reactStyle: 'iconify' },
  { id: 'material-symbols', label: 'Material Symbols', reactPackage: null, reactStyle: 'iconify' },
  { id: 'ri', label: 'Remix Icon', reactPackage: null, reactStyle: 'iconify' },
  { id: 'solar', label: 'Solar', reactPackage: null, reactStyle: 'iconify' },
] as const

export const DEFAULT_ICON_PACK = 'lucide'

export const ICON_PACK_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function isValidIconPack(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 40 && ICON_PACK_NAME.test(value)
}

/** Trim and lowercase an icon pack input; empty/nullish clears it to undefined. */
export function normalizeIconPack(value: unknown): string | undefined {
  if (value == null) return undefined
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().toLowerCase()
  return trimmed.length === 0 ? undefined : trimmed
}

export function findIconPack(id: string | null | undefined): IconPackSpec | undefined {
  if (!id) return undefined
  return ICON_PACKS.find((pack) => pack.id === id)
}

export function iconPackBrief(pack: string, source: 'canvas' | 'workspace'): string {
  const spec = findIconPack(pack)
  const label = spec ? `${spec.label} (${pack})` : pack
  return `Default icon pack (${source}): ${label}. Prefer <doop-icon name="${pack}:<icon>" size="16"></doop-icon> (or omit "${pack}:") instead of hand-drawing SVG icon paths, and call search_icons with pack="${pack}" to find exact icon names.`
}

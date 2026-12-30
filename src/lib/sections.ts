import { DEFAULT_THEME, frameTheme, withFrameTheme } from '../../shared/designTokens'
import { DOOP_ATTR_PREFIX } from '../../shared/doopAttrs'
import { stackOf } from '../../shared/frameStack'
import type { Frame } from '../../shared/types'

/** Pure HTML/DOM markers stored inside a section frame's markup (no DB migration). */
export const SECTION_ATTR = {
  marker: `${DOOP_ATTR_PREFIX}section`,
  title: `${DOOP_ATTR_PREFIX}section-title`,
  color: `${DOOP_ATTR_PREFIX}section-color`,
  status: `${DOOP_ATTR_PREFIX}section-status`,
  role: `${DOOP_ATTR_PREFIX}section-role`,
  style: `${DOOP_ATTR_PREFIX}section-style`,
} as const

export const SECTION_STATUSES = ['draft', 'review', 'ready', 'archived'] as const
export type SectionStatus = (typeof SECTION_STATUSES)[number]

export const SECTION_COLORS = ['slate', 'blue', 'violet', 'emerald', 'amber', 'rose'] as const
export type SectionColor = (typeof SECTION_COLORS)[number]

export const DEFAULT_SECTION_COLOR: SectionColor = 'slate'
export const DEFAULT_SECTION_STATUS: SectionStatus = 'draft'
export const DEFAULT_SECTION_TITLE = 'Section'

export interface SectionPadding {
  top: number
  right: number
  bottom: number
  left: number
}

/** Extra top clearance leaves room for the section header badge above wrapped frames. */
export const DEFAULT_SECTION_PADDING: SectionPadding = {
  top: 72,
  right: 48,
  bottom: 48,
  left: 48,
}

export interface SectionColorPreset {
  id: SectionColor
  bg: string
  border: string
  titleText: string
}

export const SECTION_COLOR_PRESETS: Record<SectionColor, SectionColorPreset> = {
  slate: { id: 'slate', bg: '#f4f5f7', border: '#cbd5e1', titleText: '#1e293b' },
  blue: { id: 'blue', bg: '#eff6ff', border: '#93c5fd', titleText: '#1e3a8a' },
  violet: { id: 'violet', bg: '#f5f3ff', border: '#c4b5fd', titleText: '#4c1d95' },
  emerald: { id: 'emerald', bg: '#ecfdf5', border: '#6ee7b7', titleText: '#064e3b' },
  amber: { id: 'amber', bg: '#fffbeb', border: '#fcd34d', titleText: '#78350f' },
  rose: { id: 'rose', bg: '#fff1f2', border: '#fda4af', titleText: '#881337' },
}

export interface SectionStatusStyle {
  id: SectionStatus
  label: string
  bg: string
  text: string
  border: string
}

export const SECTION_STATUS_STYLES: Record<SectionStatus, SectionStatusStyle> = {
  draft: { id: 'draft', label: 'Draft', bg: '#e2e8f0', text: '#334155', border: '#cbd5e1' },
  review: { id: 'review', label: 'Review', bg: '#fef3c7', text: '#92400e', border: '#fcd34d' },
  ready: { id: 'ready', label: 'Ready', bg: '#d1fae5', text: '#065f46', border: '#6ee7b7' },
  archived: { id: 'archived', label: 'Archived', bg: '#f1f5f9', text: '#64748b', border: '#cbd5e1' },
}

export interface SectionMeta {
  title: string
  color: SectionColor
  status: SectionStatus
}

export type SectionMetaPatch = Partial<SectionMeta>

export type SectionFrameLike = Pick<Frame, 'id' | 'x' | 'y' | 'width' | 'height' | 'html'> & {
  name?: string
  locked?: boolean
  hidden?: boolean
  z?: number
  createdAt?: number
}

export interface WrapSectionOptions {
  title?: string
  color?: SectionColor
  status?: SectionStatus
  padding?: number | Partial<SectionPadding>
}

export interface SectionWrapResult {
  x: number
  y: number
  width: number
  height: number
  z: number
  name: string
  html: string
  meta: SectionMeta
  frameIds: string[]
}

export interface FramePosition {
  id: string
  x: number
  y: number
}

export interface SectionContainmentOptions {
  /** When true (default), transitively include frames inside nested sections. */
  includeNested?: boolean
}

export interface MoveSectionOptions {
  /** When true (default), locked child frames stay in place. */
  skipLocked?: boolean
}

export function isSectionColor(value: unknown): value is SectionColor {
  return typeof value === 'string' && (SECTION_COLORS as readonly string[]).includes(value)
}

export function isSectionStatus(value: unknown): value is SectionStatus {
  return typeof value === 'string' && (SECTION_STATUSES as readonly string[]).includes(value)
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

function unescapeHtml(text: string): string {
  return text.replace(/&(amp|quot|#39|apos|lt|gt);/g, (entity, name: string) => {
    switch (name) {
      case 'amp':
        return '&'
      case 'quot':
        return '"'
      case '#39':
      case 'apos':
        return "'"
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      default:
        return entity
    }
  })
}

interface OpeningTagMatch {
  start: number
  end: number
  tagName: string
  attrs: string
}

const SKIP_BLOCK_RE = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi
const SECTION_HOST_TAG_RE = /<(html|body|section|div)\b([^>]*)>/gi

function readAttr(attrs: string, name: string): string | null {
  const re = new RegExp(
    `(?:^|\\s)${escapeRegExp(name)}(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+)))?(?=$|\\s)`,
    'i',
  )
  const match = re.exec(attrs)
  if (!match) return null
  if (match[1] !== undefined) return unescapeHtml(match[1])
  if (match[2] !== undefined) return unescapeHtml(match[2])
  if (match[3] !== undefined) return unescapeHtml(match[3])
  return ''
}

function setAttr(attrs: string, name: string, value: string): string {
  const escaped = escapeHtml(value)
  const re = new RegExp(`(^|\\s)${escapeRegExp(name)}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'=<>\`]+))?(?=$|\\s)`, 'i')
  if (re.test(attrs)) {
    return attrs.replace(re, (_, lead: string) => `${lead}${name}="${escaped}"`)
  }
  return `${attrs} ${name}="${escaped}"`
}

function isTruthyMarker(value: string | null): boolean {
  if (value === null) return false
  const normalized = value.trim().toLowerCase()
  return normalized !== '0' && normalized !== 'false'
}

/** Locate the opening tag that declares `data-doop-section`, ignoring comments, scripts and styles. */
function findSectionOpeningTag(html: string): OpeningTagMatch | null {
  if (!html.includes(SECTION_ATTR.marker)) return null
  const masked = html.replace(SKIP_BLOCK_RE, (block) => ' '.repeat(block.length))
  SECTION_HOST_TAG_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = SECTION_HOST_TAG_RE.exec(masked)) !== null) {
    const attrs = html.slice(match.index + 1 + match[1]!.length, match.index + match[0].length - 1)
    if (isTruthyMarker(readAttr(attrs, SECTION_ATTR.marker))) {
      return {
        start: match.index,
        end: match.index + match[0].length,
        tagName: match[1]!,
        attrs,
      }
    }
  }
  return null
}

/** Whether a frame carries a truthy `data-doop-section` marker on a root/container tag. */
export function isSectionFrame(frame: Pick<Frame, 'html'>): boolean {
  return findSectionOpeningTag(frame.html) !== null
}

/** Extract section metadata from a section frame, or null for ordinary frames. */
export function parseSectionMeta(frame: Pick<Frame, 'html'> & { name?: string }): SectionMeta | null {
  const tag = findSectionOpeningTag(frame.html)
  if (!tag) return null
  const rawTitle = readAttr(tag.attrs, SECTION_ATTR.title)?.trim()
  const rawColor = readAttr(tag.attrs, SECTION_ATTR.color)?.trim()
  const rawStatus = readAttr(tag.attrs, SECTION_ATTR.status)?.trim()
  return {
    title: rawTitle || frame.name?.trim() || DEFAULT_SECTION_TITLE,
    color: isSectionColor(rawColor) ? rawColor : DEFAULT_SECTION_COLOR,
    status: isSectionStatus(rawStatus) ? rawStatus : DEFAULT_SECTION_STATUS,
  }
}

function sectionStyleBody(meta: SectionMeta): string {
  const preset = SECTION_COLOR_PRESETS[meta.color]
  const status = SECTION_STATUS_STYLES[meta.status]
  return [
    ':root {',
    `  --doop-section-bg: ${preset.bg};`,
    `  --doop-section-border: ${preset.border};`,
    `  --doop-section-title: ${preset.titleText};`,
    `  --doop-section-badge-bg: ${status.bg};`,
    `  --doop-section-badge-text: ${status.text};`,
    `  --doop-section-badge-border: ${status.border};`,
    '}',
    '*, *::before, *::after { box-sizing: border-box; }',
    'html, body { margin: 0; width: 100%; height: 100%; background: var(--doop-section-bg); font-family: system-ui, -apple-system, sans-serif; }',
    'body { border: 1.5px dashed var(--doop-section-border); border-radius: 14px; padding: 16px 20px; display: flex; flex-direction: column; gap: 12px; }',
    '.doop-section-header { display: flex; align-items: center; gap: 10px; min-height: 28px; }',
    '.doop-section-title { font-size: 14px; font-weight: 600; color: var(--doop-section-title); letter-spacing: -0.01em; line-height: 1.3; }',
    '.doop-section-status { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 999px; font-size: 11px; font-weight: 600; background: var(--doop-section-badge-bg); color: var(--doop-section-badge-text); border: 1px solid var(--doop-section-badge-border); }',
    '.doop-section-body { flex: 1 1 auto; min-height: 0; }',
  ].join('\n')
}

/** Generate clean, self-contained HTML for a canvas section frame. */
export function createSectionHtml(input: Partial<SectionMeta> = {}): string {
  const meta: SectionMeta = {
    title: input.title?.trim() || DEFAULT_SECTION_TITLE,
    color: isSectionColor(input.color) ? input.color : DEFAULT_SECTION_COLOR,
    status: isSectionStatus(input.status) ? input.status : DEFAULT_SECTION_STATUS,
  }
  const statusStyle = SECTION_STATUS_STYLES[meta.status]
  return [
    '<!doctype html>',
    `<html lang="en" ${SECTION_ATTR.marker}="1" ${SECTION_ATTR.title}="${escapeHtml(meta.title)}" ${SECTION_ATTR.color}="${meta.color}" ${SECTION_ATTR.status}="${meta.status}">`,
    '<head>',
    '<meta charset="utf-8" />',
    `<title>${escapeHtml(meta.title)}</title>`,
    `<style ${SECTION_ATTR.style}="1">`,
    sectionStyleBody(meta),
    '</style>',
    '</head>',
    '<body>',
    '<header class="doop-section-header">',
    `<span class="doop-section-title" ${SECTION_ATTR.role}="title">${escapeHtml(meta.title)}</span>`,
    `<span class="doop-section-status" ${SECTION_ATTR.role}="status" data-status="${meta.status}">${escapeHtml(statusStyle.label)}</span>`,
    '</header>',
    '<main class="doop-section-body"></main>',
    '</body>',
    '</html>',
  ].join('\n')
}

const SECTION_STYLE_BLOCK_RE = new RegExp(
  `(<style\\b[^>]*\\b${escapeRegExp(SECTION_ATTR.style)}(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'=<>\`]+))?[^>]*>)([\\s\\S]*?)(<\\/style>)`,
  'i',
)
const SECTION_TITLE_SPAN_RE = new RegExp(
  `(<([a-z0-9-]+)\\b[^>]*\\b${escapeRegExp(SECTION_ATTR.role)}\\s*=\\s*(?:"title"|'title'|title)[^>]*>)([\\s\\S]*?)(<\\/\\2>)`,
  'i',
)
const SECTION_STATUS_SPAN_RE = new RegExp(
  `(<([a-z0-9-]+)\\b([^>]*\\b${escapeRegExp(SECTION_ATTR.role)}\\s*=\\s*(?:"status"|'status'|status)[^>]*)>)([\\s\\S]*?)(<\\/\\2>)`,
  'i',
)

/** Update section title, color, or status without touching custom body/user content. */
export function updateSectionMeta(html: string, patch: SectionMetaPatch): string {
  const tag = findSectionOpeningTag(html)
  if (!tag) return html

  const current: SectionMeta = {
    title: readAttr(tag.attrs, SECTION_ATTR.title)?.trim() || DEFAULT_SECTION_TITLE,
    color: (() => {
      const c = readAttr(tag.attrs, SECTION_ATTR.color)?.trim()
      return isSectionColor(c) ? c : DEFAULT_SECTION_COLOR
    })(),
    status: (() => {
      const s = readAttr(tag.attrs, SECTION_ATTR.status)?.trim()
      return isSectionStatus(s) ? s : DEFAULT_SECTION_STATUS
    })(),
  }

  const next: SectionMeta = {
    title: patch.title !== undefined && patch.title.trim() ? patch.title.trim() : current.title,
    color: patch.color !== undefined && isSectionColor(patch.color) ? patch.color : current.color,
    status: patch.status !== undefined && isSectionStatus(patch.status) ? patch.status : current.status,
  }

  if (
    next.title === current.title &&
    next.color === current.color &&
    next.status === current.status &&
    readAttr(tag.attrs, SECTION_ATTR.title) !== null &&
    readAttr(tag.attrs, SECTION_ATTR.color) !== null &&
    readAttr(tag.attrs, SECTION_ATTR.status) !== null
  ) {
    return html
  }

  let nextAttrs = tag.attrs
  nextAttrs = setAttr(nextAttrs, SECTION_ATTR.title, next.title)
  nextAttrs = setAttr(nextAttrs, SECTION_ATTR.color, next.color)
  nextAttrs = setAttr(nextAttrs, SECTION_ATTR.status, next.status)
  let updated = `${html.slice(0, tag.start)}<${tag.tagName}${nextAttrs}>${html.slice(tag.end)}`

  updated = updated.replace(SECTION_STYLE_BLOCK_RE, (_, open: string, _css: string, close: string) => {
    return `${open}\n${sectionStyleBody(next)}\n${close}`
  })

  if (next.title !== current.title) {
    updated = updated.replace(
      SECTION_TITLE_SPAN_RE,
      (_, open: string, _tagName: string, _content: string, close: string) =>
        `${open}${escapeHtml(next.title)}${close}`,
    )
  }

  if (next.status !== current.status) {
    const statusLabel = SECTION_STATUS_STYLES[next.status].label
    updated = updated.replace(
      SECTION_STATUS_SPAN_RE,
      (_, _open: string, tagName: string, attrs: string, _content: string, close: string) =>
        `<${tagName}${setAttr(attrs, 'data-status', next.status)}>${escapeHtml(statusLabel)}${close}`,
    )
  }

  return updated
}

function resolvePadding(padding?: number | Partial<SectionPadding>): SectionPadding {
  if (typeof padding === 'number') {
    const value = Math.max(0, padding)
    return { top: value, right: value, bottom: value, left: value }
  }
  return {
    top: Math.max(0, padding?.top ?? DEFAULT_SECTION_PADDING.top),
    right: Math.max(0, padding?.right ?? DEFAULT_SECTION_PADDING.right),
    bottom: Math.max(0, padding?.bottom ?? DEFAULT_SECTION_PADDING.bottom),
    left: Math.max(0, padding?.left ?? DEFAULT_SECTION_PADDING.left),
  }
}

/** Compute the padded bounds, z-index, metadata, and HTML for a section wrapping the selected frames. */
export function wrapSelectionInSection(
  frames: readonly SectionFrameLike[],
  selectedIds: readonly string[],
  options: WrapSectionOptions = {},
): SectionWrapResult | null {
  const idSet = new Set(selectedIds)
  const selected = frames.filter((frame) => idSet.has(frame.id))
  if (!selected.length) return null

  const pad = resolvePadding(options.padding)
  const minX = Math.min(...selected.map((f) => f.x))
  const minY = Math.min(...selected.map((f) => f.y))
  const maxX = Math.max(...selected.map((f) => f.x + f.width))
  const maxY = Math.max(...selected.map((f) => f.y + f.height))
  const minZ = Math.min(...selected.map((f) => stackOf({ z: f.z, createdAt: f.createdAt ?? 0 })))

  const meta: SectionMeta = {
    title: options.title?.trim() || DEFAULT_SECTION_TITLE,
    color: isSectionColor(options.color) ? options.color : DEFAULT_SECTION_COLOR,
    status: isSectionStatus(options.status) ? options.status : DEFAULT_SECTION_STATUS,
  }

  return {
    x: Math.round(minX - pad.left),
    y: Math.round(minY - pad.top),
    width: Math.round(maxX - minX + pad.left + pad.right),
    height: Math.round(maxY - minY + pad.top + pad.bottom),
    z: minZ - 1,
    name: meta.title,
    html: createSectionHtml(meta),
    meta,
    frameIds: selected.map((f) => f.id),
  }
}

function areaOf(frame: Pick<SectionFrameLike, 'width' | 'height'>): number {
  return Math.max(0, frame.width) * Math.max(0, frame.height)
}

function centerInside(outer: SectionFrameLike, inner: SectionFrameLike): boolean {
  if (outer.width <= 0 || outer.height <= 0) return false
  const cx = inner.x + inner.width / 2
  const cy = inner.y + inner.height / 2
  return cx >= outer.x && cx <= outer.x + outer.width && cy >= outer.y && cy <= outer.y + outer.height
}

/** Whether `candidate` can be nested inside `outer` without pulling an enclosing section along. */
function canContain(outer: SectionFrameLike, candidate: SectionFrameLike): boolean {
  if (outer.id === candidate.id || !centerInside(outer, candidate)) return false
  if (!isSectionFrame(candidate)) return true
  const outerArea = areaOf(outer)
  const candidateArea = areaOf(candidate)
  if (candidateArea !== outerArea) return candidateArea < outerArea
  return (
    stackOf({ z: candidate.z, createdAt: candidate.createdAt ?? 0 }) >
    stackOf({ z: outer.z, createdAt: outer.createdAt ?? 0 })
  )
}

/** Find frames geometrically contained within `section` (by center point), excluding self and enclosing sections. */
export function framesInsideSection<T extends SectionFrameLike>(
  section: SectionFrameLike,
  allFrames: readonly T[],
  options: SectionContainmentOptions = {},
): T[] {
  if (section.width <= 0 || section.height <= 0) return []
  const includeNested = options.includeNested ?? true

  if (!includeNested) {
    const sections = allFrames.filter((frame) => isSectionFrame(frame))
    return allFrames.filter((candidate) => {
      if (!canContain(section, candidate)) return false
      /* Direct children only: no smaller nested section sits between `section` and `candidate`. */
      return !sections.some(
        (other) => other.id !== section.id && canContain(section, other) && canContain(other, candidate),
      )
    })
  }

  const visited = new Set<string>([section.id])
  const result: T[] = []
  const queue: SectionFrameLike[] = [section]
  while (queue.length) {
    const current = queue.shift()!
    for (const candidate of allFrames) {
      if (visited.has(candidate.id) || !canContain(current, candidate)) continue
      visited.add(candidate.id)
      result.push(candidate)
      if (isSectionFrame(candidate)) queue.push(candidate)
    }
  }
  return result
}

/** Compute updated positions for a section and every contained child frame moving synchronously by `(dx, dy)`. */
export function moveSectionDelta(
  section: SectionFrameLike,
  allFrames: readonly SectionFrameLike[],
  dx: number,
  dy: number,
  options: MoveSectionOptions = {},
): FramePosition[] {
  if (section.locked || (dx === 0 && dy === 0)) return []
  const skipLocked = options.skipLocked ?? true
  const children = framesInsideSection(section, allFrames, { includeNested: true }).filter(
    (frame) => !skipLocked || !frame.locked,
  )
  return [
    { id: section.id, x: section.x + dx, y: section.y + dy },
    ...children.map((frame) => ({ id: frame.id, x: frame.x + dx, y: frame.y + dy })),
  ]
}

/** Expand a drag selection with unlocked frames contained inside any unlocked selected section. */
export function expandDragSelectionWithSections(
  frames: readonly SectionFrameLike[],
  selectedIds: readonly string[],
): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  const add = (id: string) => {
    if (seen.has(id)) return
    seen.add(id)
    result.push(id)
  }

  for (const id of selectedIds) add(id)

  const byId = new Map(frames.map((frame) => [frame.id, frame]))
  for (const id of [...result]) {
    const frame = byId.get(id)
    if (!frame || frame.locked || !isSectionFrame(frame)) continue
    for (const child of framesInsideSection(frame, frames)) {
      if (!child.locked) add(child.id)
    }
  }

  return result
}

export interface FrameThemeChange {
  frameId: string
  before: { html: string }
  after: { html: string }
}

export interface ToggleFramesThemeResult {
  currentTheme: string | null
  nextTheme: string | null
  changes: FrameThemeChange[]
}

/** Pick the next frame theme to cycle to: toggles default/dark when no custom themes are declared,
 *  or steps through the canvas's declared themes in order. */
export function resolveNextTheme(currentTheme: string | null, declaredThemes: readonly string[] = []): string | null {
  const unique: string[] = []
  for (const raw of declaredThemes) {
    const theme = raw.trim()
    if (!theme || theme === DEFAULT_THEME || unique.includes(theme)) continue
    unique.push(theme)
  }
  if (!unique.length) return currentTheme === 'dark' ? null : 'dark'

  const hasLight = unique.includes('light')
  const hasDark = unique.includes('dark')
  /* Skip the implicit null stop when both light and dark are explicitly declared. */
  const cycle: (string | null)[] = hasLight && hasDark ? unique : [null, ...unique]
  const current = currentTheme && currentTheme !== DEFAULT_THEME ? currentTheme : null
  const index = cycle.indexOf(current)
  if (index === -1) {
    if ((current === null || (current === 'light' && !hasLight)) && hasDark) return 'dark'
    return cycle[0] ?? null
  }
  return cycle[(index + 1) % cycle.length] ?? null
}

/** Compute the theme updates for the selected (or fallback page) unlocked frames without mutating input. */
export function toggleFramesTheme<T extends Pick<Frame, 'id' | 'html'> & { locked?: boolean }>(
  frames: readonly T[],
  selectedIds: readonly string[],
  declaredThemes: readonly string[] = [],
  options: { fallbackToAll?: boolean } = {},
): ToggleFramesThemeResult {
  const idSet = new Set(selectedIds)
  const selected = idSet.size ? frames.filter((frame) => idSet.has(frame.id)) : []
  const targets = selected.length ? selected : options.fallbackToAll ? [...frames] : []
  const editable = targets.filter((frame) => !frame.locked)
  if (!editable.length) {
    return { currentTheme: null, nextTheme: null, changes: [] }
  }

  const currentTheme = frameTheme(editable[0]!.html)
  const nextTheme = resolveNextTheme(currentTheme, declaredThemes)
  const changes: FrameThemeChange[] = []
  for (const frame of editable) {
    const html = withFrameTheme(frame.html, nextTheme)
    if (html === frame.html) continue
    changes.push({ frameId: frame.id, before: { html: frame.html }, after: { html } })
  }
  return { currentTheme, nextTheme, changes }
}

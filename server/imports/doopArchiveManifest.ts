import { z } from 'zod'
import { isSafeZipEntryPath, type DoopArchiveManifest } from '../../shared/doopArchive.ts'
import { FRAME_STATUS_CATEGORIES } from '../../shared/frameStatuses.ts'

const DOOP_ARCHIVE_VERSION = 1 as const

const finite = z.number().finite()
const safePath = z.string().min(1).max(512).refine(isSafeZipEntryPath, 'unsafe archive entry path')
const actorKindSchema = z.enum(['user', 'agent'])

const assetEntrySchema = z.object({
  id: z.string().min(1).max(128),
  ext: z.string().regex(/^[a-z0-9]{1,16}$/),
  mime: z.string().min(1).max(128),
  size: finite.nonnegative(),
  path: safePath,
})

const fontEntrySchema = z.object({
  id: z.string().min(1).max(128),
  family: z.string().min(1).max(200),
  weight: z.string().min(1).max(64),
  style: z.enum(['normal', 'italic']),
  format: z.enum(['woff2', 'woff', 'truetype', 'opentype']),
  assetId: z.string().min(1).max(128),
  ext: z.string().regex(/^[a-z0-9]{1,16}$/),
  fileName: z.string().min(1).max(255),
  size: finite.nonnegative(),
  path: safePath,
})

const canvasSectionSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  x: finite,
  y: finite,
  width: finite.positive(),
  height: finite.positive(),
  color: z.string().optional(),
  colorToken: z.string().optional(),
  colorTokenOpacity: finite.optional(),
  fillOpacity: finite.optional(),
  stroke: z.string().optional(),
  strokeToken: z.string().optional(),
  strokeWidth: finite.optional(),
  borderRadius: finite.optional(),
  padding: finite.optional(),
})

const pageInfoSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  sections: z.array(canvasSectionSchema).optional(),
  figmaSource: z.object({ fileKey: z.string(), pageId: z.string() }).optional(),
  startFrameId: z.string().optional(),
  background: z.string().optional(),
})

const guideSchema = z.object({
  id: z.string().min(1),
  pageId: z.string().min(1),
  axis: z.enum(['v', 'h']),
  at: finite,
})

const cmykSchema = z.object({ c: finite, m: finite, y: finite, k: finite })
const printColorSchema = z.object({ hex: z.string(), cmyk: cmykSchema })

const archivedFrameSchema = z.object({
  id: z.string().min(1),
  pageId: z.string().optional(),
  name: z.string(),
  x: finite,
  y: finite,
  width: finite.positive(),
  height: finite.positive(),
  rotation: finite.optional(),
  z: finite.optional(),
  hidden: z.boolean().optional(),
  locked: z.boolean().optional(),
  demo: z.boolean().optional(),
  createdAt: finite,
  updatedAt: finite,
  updatedBy: z.string(),
  htmlPath: safePath,
  stored: z.boolean().optional(),
})

const frameVersionSchema = z.object({
  id: z.string().min(1),
  frameId: z.string().min(1),
  width: finite.positive(),
  height: finite.positive(),
  savedAt: finite,
  savedBy: z.string(),
  savedByKind: actorKindSchema.optional(),
  htmlPath: safePath,
})

const commentSchema = z.object({
  id: z.string().min(1),
  frameId: z.string().optional(),
  elementId: z.string().optional(),
  elementOrigin: z.object({ x: finite, y: finite }).optional(),
  snippet: z.string(),
  pageId: z.string().optional(),
  x: finite.optional(),
  y: finite.optional(),
  from: z.string(),
  authorKind: actorKindSchema.optional(),
  editedAt: finite.optional(),
  text: z.string(),
  at: finite,
  forAgent: z.boolean().optional(),
  targetAgent: z.string().optional(),
  resolvedBy: z.string().optional(),
  resolvedAt: finite.optional(),
  parentId: z.string().optional(),
})

const guidelineSchema = z.object({
  name: z.string().min(1),
  title: z.string().optional(),
  markdown: z.string(),
  updatedAt: finite,
  updatedBy: z.string(),
  x: finite.optional(),
  y: finite.optional(),
})

const decisionSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  summary: z.string().optional(),
  source: z.enum(['feedback', 'comment', 'chat']),
  frameId: z.string().optional(),
  from: z.string(),
  agentName: z.string().optional(),
  at: finite,
})

const tokenTypeSchema = z.enum([
  'color',
  'opacity',
  'radius',
  'spacing',
  'container',
  'breakpoint',
  'fontFamily',
  'fontWeight',
  'fontSize',
  'lineHeight',
  'letterSpacing',
])

const tokenSchema = z.object({
  name: z.string().min(1),
  type: tokenTypeSchema,
  value: z.string(),
  themes: z.record(z.string(), z.string()).optional(),
  description: z.string().optional(),
  order: finite,
  updatedAt: finite,
  updatedBy: z.string(),
})

const componentPropSchema = z.object({
  name: z.string().min(1),
  type: z.enum(['text', 'image', 'link', 'enum', 'boolean']),
  default: z.string().optional(),
  options: z.array(z.string()).optional(),
  description: z.string().optional(),
})

const componentSlotSchema = z.object({
  name: z.string().min(1),
  suggested: z.array(z.string()),
})

const componentCodeSchema = z.object({
  path: z.string().optional(),
  name: z.string().optional(),
  snippet: z.string().optional(),
})

const componentSnapshotSchema = z.object({
  rev: finite,
  renderRev: finite.optional(),
  template: z.string(),
  rawCss: z.string(),
  head: z.array(z.string()),
  props: z.array(componentPropSchema),
  savedAt: finite,
  savedBy: z.string(),
})

const componentDefSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  description: z.string(),
  template: z.string(),
  css: z.string(),
  rawCss: z.string(),
  head: z.array(z.string()),
  props: z.array(componentPropSchema),
  slots: z.array(componentSlotSchema),
  rev: finite,
  renderRev: finite.optional(),
  mainFrameId: z.string().nullable(),
  code: componentCodeSchema.optional(),
  source: z
    .object({
      canvasId: z.string().min(1),
      componentId: z.string().min(1),
      rev: finite,
      library: z.literal(true).optional(),
    })
    .optional(),
  communityOrigin: z.object({ canvasId: z.string(), componentId: z.string() }).optional(),
  history: z.array(componentSnapshotSchema),
  status: z.enum(['active', 'deleted']).optional(),
  deletedAt: finite.optional(),
  deletedBy: z.string().optional(),
  createdAt: finite,
  updatedAt: finite,
  updatedBy: z.string(),
})

const libraryComponentSchema = z.object({
  canvasId: z.string().min(1),
  id: z.string().min(1),
  name: z.string(),
  description: z.string(),
  template: z.string(),
  css: z.string(),
  rawCss: z.string(),
  head: z.array(z.string()),
  props: z.array(componentPropSchema),
  slots: z.array(componentSlotSchema),
  code: componentCodeSchema.optional(),
  nested: z.record(z.string(), z.string()).optional(),
  rev: finite,
  publishedAt: finite,
  publishedBy: z.string(),
})

const archivedCanvasSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  folderId: z.string().optional(),
  createdAt: finite,
  updatedAt: finite,
  pages: z.array(pageInfoSchema).optional(),
  guides: z.array(guideSchema).optional(),
  printColors: z.array(printColorSchema).optional(),
  tokenThemes: z.array(z.string()).optional(),
  decisionCaptureEnabled: z.boolean().optional(),
  thumbnailFrameId: z.string().optional(),
  previewFrameId: z.string().optional(),
  frames: z.array(archivedFrameSchema),
  components: z.array(componentDefSchema).optional(),
  tokens: z.array(tokenSchema).optional(),
  guidelines: z.array(guidelineSchema).optional(),
  decisions: z.array(decisionSchema).optional(),
  comments: z.array(commentSchema).optional(),
  frameVersions: z.array(frameVersionSchema).optional(),
})

const folderSchema = z.object({
  id: z.string().min(1),
  parentId: z.string().nullable(),
  name: z.string().min(1),
  access: z.enum(['none', 'view', 'comment', 'edit']),
  createdAt: finite,
  updatedAt: finite,
})

const frameStatusSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  color: z.string().min(1),
  category: z.enum(FRAME_STATUS_CATEGORIES),
})

const archivedWorkspaceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  libraryPublish: z.enum(['everyone', 'admins']),
  linkSharing: z.enum(['allowed', 'off']),
  frameStatuses: z.array(frameStatusSchema).nullable(),
  approvals: z.enum(['editors', 'approvers']),
  personalCanvases: z.enum(['allowed', 'off']),
  createdAt: finite,
  updatedAt: finite,
  folders: z.array(folderSchema),
  libraryComponents: z.array(libraryComponentSchema).optional(),
})

const manifestSchema = z.object({
  version: z.literal(DOOP_ARCHIVE_VERSION),
  kind: z.enum(['canvas', 'workspace']),
  exportedAt: finite,
  sourceOrigin: z.string().optional(),
  workspace: archivedWorkspaceSchema.optional(),
  canvases: z.array(archivedCanvasSchema),
  fonts: z.array(fontEntrySchema),
  assets: z.array(assetEntrySchema),
  warnings: z.array(z.string()).optional(),
})

/** Validate a decoded `manifest.json` object against the current archive schema. */
export function parseArchiveManifest(raw: unknown): DoopArchiveManifest {
  const parsed = manifestSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue?.path.length ? ` at ${issue.path.join('.')}` : ''
    throw new Error(`Invalid archive manifest${where}: ${issue?.message ?? 'unsupported format'}`)
  }
  const manifest: DoopArchiveManifest = parsed.data
  if (manifest.kind === 'workspace' && !manifest.workspace) {
    throw new Error('Invalid archive manifest: workspace metadata is missing')
  }
  if (manifest.kind === 'canvas' && manifest.canvases.length < 1) {
    throw new Error('Invalid archive manifest: archive contains no canvas')
  }
  return manifest
}

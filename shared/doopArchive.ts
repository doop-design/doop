import type { ComponentDef, LibraryComponent } from './components.ts'
import type { DesignToken } from './designTokens.ts'
import type { FontFormat, FontStyle } from './fonts.ts'
import type { FolderAccess, ApprovalPolicy, PersonalCanvasPolicy } from './folders.ts'
import type { FrameStatus } from './frameStatuses.ts'
import type {
  ActorKind,
  CanvasGuide,
  CanvasPageInfo,
  DesignDecision,
  GuidelineDoc,
  LibraryPublishPolicy,
  LinkSharingPolicy,
} from './types.ts'
import type { PrintColor } from './printColors.ts'

const ARCHIVE_FILE_EXT = '.doop.zip'
export const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024
export const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 250 * 1024 * 1024
export const MAX_ARCHIVE_ENTRIES = 3000
export const MAX_MANIFEST_BYTES = 50 * 1024 * 1024

export interface ArchivedAssetEntry {
  id: string
  ext: string
  mime: string
  size: number
  path: string
}

export interface ArchivedFontEntry {
  id: string
  family: string
  weight: string
  style: FontStyle
  format: FontFormat
  assetId: string
  ext: string
  fileName: string
  size: number
  path: string
}

export interface ArchivedFrame {
  id: string
  pageId?: string
  name: string
  x: number
  y: number
  width: number
  height: number
  rotation?: number
  z?: number
  hidden?: boolean
  locked?: boolean
  demo?: boolean
  createdAt: number
  updatedAt: number
  updatedBy: string
  htmlPath: string
  stored?: boolean
}

export interface ArchivedFrameVersion {
  id: string
  frameId: string
  width: number
  height: number
  savedAt: number
  savedBy: string
  savedByKind?: ActorKind
  htmlPath: string
}

export interface ArchivedComment {
  id: string
  frameId?: string
  elementId?: string
  elementOrigin?: { x: number; y: number }
  snippet: string
  pageId?: string
  x?: number
  y?: number
  from: string
  authorKind?: ActorKind
  editedAt?: number
  text: string
  at: number
  forAgent?: boolean
  targetAgent?: string
  resolvedBy?: string
  resolvedAt?: number
  parentId?: string
}

export interface ArchivedCanvas {
  id: string
  name: string
  folderId?: string
  createdAt: number
  updatedAt: number
  pages?: CanvasPageInfo[]
  guides?: CanvasGuide[]
  printColors?: PrintColor[]
  tokenThemes?: string[]
  decisionCaptureEnabled?: boolean
  thumbnailFrameId?: string
  previewFrameId?: string
  frames: ArchivedFrame[]
  components?: ComponentDef[]
  tokens?: DesignToken[]
  guidelines?: GuidelineDoc[]
  decisions?: DesignDecision[]
  comments?: ArchivedComment[]
  frameVersions?: ArchivedFrameVersion[]
}

interface ArchivedFolder {
  id: string
  parentId: string | null
  name: string
  access: FolderAccess
  createdAt: number
  updatedAt: number
}

export interface ArchivedWorkspace {
  id: string
  name: string
  libraryPublish: LibraryPublishPolicy
  linkSharing: LinkSharingPolicy
  frameStatuses: FrameStatus[] | null
  approvals: ApprovalPolicy
  personalCanvases: PersonalCanvasPolicy
  createdAt: number
  updatedAt: number
  folders: ArchivedFolder[]
  libraryComponents?: LibraryComponent[]
}

export interface DoopArchiveManifest {
  version: 1
  kind: 'canvas' | 'workspace'
  exportedAt: number
  sourceOrigin?: string
  workspace?: ArchivedWorkspace
  canvases: ArchivedCanvas[]
  fonts: ArchivedFontEntry[]
  assets: ArchivedAssetEntry[]
  warnings?: string[]
}

export interface DoopArchiveImportResult {
  kind: 'canvas' | 'workspace'
  workspace?: { id: string; name: string; created: boolean }
  canvases: { id: string; name: string; folderId?: string; frameCount: number }[]
  foldersCreated: number
  assetsImported: number
  fontsImported: number
  commentsImported: number
  versionsImported: number
  warnings: string[]
}

const ASSET_URL_RE = /(?:https?:\/\/[^"'()\s<>]+)?\/a\/([A-Za-z0-9_-]+)\.([a-z0-9]+)/gi

/** Rewrite relative and absolute `/a/<id>.<ext>` URLs whose old asset ID is in `assets`. */
export function rewriteAssetUrls(text: string, assets: ReadonlyMap<string, { id: string; ext: string }>): string {
  if (!assets.size || !text.includes('/a/')) return text
  return text.replace(ASSET_URL_RE, (whole, oldId: string) => {
    const mapped = assets.get(oldId)
    return mapped ? `/a/${mapped.id}.${mapped.ext}` : whole
  })
}

/** Reject absolute paths, backslashes, NUL bytes and parent-directory traversal segments. */
export function isSafeZipEntryPath(entryPath: string): boolean {
  if (!entryPath || entryPath.startsWith('/') || entryPath.includes('\\') || entryPath.includes('\0')) return false
  return entryPath.split('/').every((segment) => segment !== '..')
}

/** Build ASCII fallback and UTF-8 download filenames ending in `.doop.zip`. */
export function archiveFileName(name: string, suffix?: string): { ascii: string; utf8: string } {
  const cleaned = name
    // oxlint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  const tail = suffix ? `-${suffix}` : ''
  const utf8Base = cleaned || 'doop-export'
  const asciiBase =
    utf8Base
      .normalize('NFKD')
      .replace(/[^\x20-\x7e]+/g, '')
      .replace(/[^A-Za-z0-9._\- ]+/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'doop-export'
  return { ascii: `${asciiBase}${tail}${ARCHIVE_FILE_EXT}`, utf8: `${utf8Base}${tail}${ARCHIVE_FILE_EXT}` }
}

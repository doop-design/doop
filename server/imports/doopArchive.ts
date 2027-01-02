import { asc, eq, inArray } from 'drizzle-orm'
import JSZip from 'jszip'
import { nanoid } from 'nanoid'
import { PRO_UPLOAD_BYTES } from '../../shared/billing.ts'
import type { ComponentDef, ComponentProp, LibraryComponent } from '../../shared/components.ts'
import {
  MAX_ARCHIVE_BYTES,
  MAX_ARCHIVE_ENTRIES,
  MAX_ARCHIVE_UNCOMPRESSED_BYTES,
  MAX_MANIFEST_BYTES,
  archiveFileName,
  isSafeZipEntryPath,
  rewriteAssetUrls,
  type ArchivedAssetEntry,
  type ArchivedCanvas,
  type ArchivedComment,
  type ArchivedFontEntry,
  type ArchivedFrame,
  type ArchivedFrameVersion,
  type ArchivedWorkspace,
  type DoopArchiveImportResult,
  type DoopArchiveManifest,
} from '../../shared/doopArchive.ts'
import { parseArchiveManifest } from './doopArchiveManifest.ts'
import { MAX_FONT_BYTES } from '../../shared/fonts.ts'
import { MAX_FOLDER_DEPTH } from '../../shared/folders.ts'
import { stackOf } from '../../shared/frameStack.ts'
import { canvasPages } from '../../shared/pages.ts'
import { remapFrameTargets, remapStoredTargets } from '../../shared/prototype.ts'
import type { ActorKind, Canvas, DesignDecision, Frame, GuidelineDoc } from '../../shared/types.ts'
import { MAX_ASSET_BYTES, extractAssetIds, getAsset, imageType, storeAsset } from '../assets/assets.ts'
import { sniffFont } from '../assets/fontFile.ts'
import { libraryOfCanvas, readFaces, type FontRow } from '../assets/fontLibrary.ts'
import { FontLimitError, addFont } from '../assets/fonts.ts'
import { backendFor, placeCanvas } from '../canvas/canvasBackend.ts'
import { componentLinksFollowing, copySources, type StoredCopy } from '../canvas/frames/frameCopies.ts'
import { setHtml, unloadHtml } from '../canvas/frames/frameHtml.ts'
import { MAX_PARSE_HERE } from '../canvas/frames/frameMaps.ts'
import { store } from '../canvas/store.ts'
import { db } from '../db/index.ts'
import * as persist from '../db/persist.ts'
import * as t from '../db/schema.ts'
import { assetsNamed } from '../db/writes/frameRow.ts'
import { keep } from '../db/writes/journal.ts'
import { env } from '../env.ts'
import { InputError } from '../http/inputError.ts'
import { notifyUsers } from '../http/userEvents.ts'
import { canvasesHeld, folderAccess, mayFileIn } from '../workspaces/access.ts'
import { billingEnabled } from '../workspaces/billing.ts'
import { createFolder, foldersIn } from '../workspaces/folders.ts'
import { workspaceActive } from '../workspaces/workspaceBilling.ts'
import { createImportedWorkspace, getWorkspace, type WorkspaceRecord } from '../workspaces/workspaces.ts'

const MAX_IMPORT_VERSIONS_PER_FRAME = 50
const ASSET_URL_PATH_RE = /\/a\/([A-Za-z0-9_-]+)\.([a-z0-9]+)$/i

export interface ArchiveExportOptions {
  includeComments?: boolean
  includeVersions?: boolean
}

export interface ArchiveImportOptions {
  workspaceId?: string
  folderId?: string
  name?: string
  mergeWorkspace?: boolean
}

export class ArchiveAccessError extends Error {}

export class ArchivePaywallError extends Error {
  readonly workspace: WorkspaceRecord

  constructor(workspace: WorkspaceRecord) {
    super(`"${workspace.name}" needs a Team plan before it can grow`)
    this.workspace = workspace
  }
}

function actorKindOf(value: string | null): ActorKind | undefined {
  return value === 'user' || value === 'agent' ? value : undefined
}

function decisionSourceOf(value: string): DesignDecision['source'] {
  return value === 'comment' || value === 'chat' ? value : 'feedback'
}

function collectTextAssets(queue: Set<string>, text: string | undefined) {
  if (!text || !text.includes('/a/')) return
  for (const id of extractAssetIds(text)) queue.add(id)
}

function collectComponentAssets(
  queue: Set<string>,
  def: Pick<ComponentDef, 'template' | 'css' | 'rawCss' | 'head' | 'props'> & { history?: ComponentDef['history'] },
) {
  collectTextAssets(queue, def.template)
  collectTextAssets(queue, def.css)
  collectTextAssets(queue, def.rawCss)
  for (const head of def.head) collectTextAssets(queue, head)
  collectTextAssets(queue, JSON.stringify(def.props))
  for (const rev of def.history ?? []) {
    collectTextAssets(queue, rev.template)
    collectTextAssets(queue, rev.rawCss)
    for (const head of rev.head) collectTextAssets(queue, head)
    collectTextAssets(queue, JSON.stringify(rev.props))
  }
}

function rewritePropsAssets(
  props: readonly ComponentProp[],
  assets: ReadonlyMap<string, { id: string; ext: string }>,
): ComponentProp[] {
  return props.map((prop) =>
    prop.default !== undefined ? { ...prop, default: rewriteAssetUrls(prop.default, assets) } : { ...prop },
  )
}

function rewriteComponentAssets(
  def: ComponentDef,
  assets: ReadonlyMap<string, { id: string; ext: string }>,
): ComponentDef {
  return {
    ...def,
    template: rewriteAssetUrls(def.template, assets),
    css: rewriteAssetUrls(def.css, assets),
    rawCss: rewriteAssetUrls(def.rawCss, assets),
    head: def.head.map((entry) => rewriteAssetUrls(entry, assets)),
    props: rewritePropsAssets(def.props, assets),
    history: def.history.map((entry) => ({
      ...entry,
      template: rewriteAssetUrls(entry.template, assets),
      rawCss: rewriteAssetUrls(entry.rawCss, assets),
      head: entry.head.map((head) => rewriteAssetUrls(head, assets)),
      props: rewritePropsAssets(entry.props, assets),
    })),
  }
}

async function bundleFonts(
  rows: readonly FontRow[],
  zip: JSZip,
  bundledAssetIds: Set<string>,
  warnings: string[],
): Promise<ArchivedFontEntry[]> {
  const fonts: ArchivedFontEntry[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    const found = await getAsset(row.assetId)
    if (!found) {
      warnings.push(`Missing font file for ${row.family} (${row.fileName})`)
      continue
    }
    const path = `fonts/${row.assetId}.${row.ext}`
    zip.file(path, found.buf)
    bundledAssetIds.add(row.assetId)
    fonts.push({
      id: row.id,
      family: row.family,
      weight: row.weight,
      style: row.style as ArchivedFontEntry['style'],
      format: row.format as ArchivedFontEntry['format'],
      assetId: row.assetId,
      ext: row.ext,
      fileName: row.fileName,
      size: found.buf.length,
      path,
    })
  }
  return fonts
}

async function bundleAssets(
  queue: Set<string>,
  zip: JSZip,
  bundledFontAssetIds: ReadonlySet<string>,
  warnings: string[],
): Promise<ArchivedAssetEntry[]> {
  const assets: ArchivedAssetEntry[] = []
  const visited = new Set<string>(bundledFontAssetIds)
  const pending = [...queue]
  while (pending.length) {
    const id = pending.shift()!
    if (visited.has(id)) continue
    visited.add(id)
    const found = await getAsset(id)
    if (!found) {
      warnings.push(`Missing asset ${id}`)
      continue
    }
    const path = `assets/${id}.${found.meta.ext}`
    zip.file(path, found.buf)
    assets.push({ id, ext: found.meta.ext, mime: found.meta.mime, size: found.buf.length, path })
    if (found.meta.mime === 'text/css') {
      const css = found.buf.toString('utf8')
      for (const nestedId of extractAssetIds(css)) if (!visited.has(nestedId)) pending.push(nestedId)
    }
  }
  return assets
}

async function serializeCanvas(
  canvasId: string,
  zip: JSZip,
  assetQueue: Set<string>,
  options: ArchiveExportOptions,
): Promise<{ archived: ArchivedCanvas; canvas: Canvas } | undefined> {
  const source = await store.loadPages(canvasId, [])
  if (!source) return undefined
  await store.revisions.load(canvasId)
  const backend = backendFor(source)
  const copying = await copySources(
    source.id,
    () => source.frames,
    (def) => backend.isStored(def),
    () => store.getComponents(source.id),
    (ids) => backend.readStored(canvasId, ids),
  )

  const frames: ArchivedFrame[] = copying.frames.map((frame, index) => {
    const text = copying.texts[index]!
    const htmlPath = `frames/${source.id}/${frame.id}.html`
    zip.file(htmlPath, text.text)
    collectTextAssets(assetQueue, text.text)
    return {
      id: frame.id,
      ...(frame.pageId ? { pageId: frame.pageId } : {}),
      name: frame.name,
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
      ...(frame.rotation ? { rotation: frame.rotation } : {}),
      ...(frame.z !== undefined ? { z: frame.z } : {}),
      ...(frame.hidden ? { hidden: true } : {}),
      ...(frame.locked ? { locked: true } : {}),
      ...(frame.demo ? { demo: true } : {}),
      createdAt: frame.createdAt,
      updatedAt: frame.updatedAt,
      updatedBy: frame.updatedBy,
      htmlPath,
      ...(text.stored || text.defs ? { stored: true } : {}),
    }
  })

  const pages = canvasPages(source).map(
    ({ sectionHandoffs: _handoffs, sectionHandoffRevisions: _revisions, sections, ...page }) => ({
      ...page,
      ...(sections?.length ? { sections: sections.map((section) => ({ ...section })) } : {}),
    }),
  )
  for (const page of pages) collectTextAssets(assetQueue, page.background)
  for (const guide of source.guidelines ?? []) collectTextAssets(assetQueue, guide.markdown)
  const components = store.getComponents(source.id)
  for (const def of components) collectComponentAssets(assetQueue, def)

  const decisionRows = await db
    .select()
    .from(t.decisions)
    .where(eq(t.decisions.canvasId, canvasId))
    .orderBy(asc(t.decisions.at))
  const decisions: DesignDecision[] = decisionRows.map((row) => ({
    id: row.id,
    text: row.text,
    ...(row.summary != null ? { summary: row.summary } : {}),
    source: decisionSourceOf(row.source),
    ...(row.frameId != null ? { frameId: row.frameId } : {}),
    from: row.fromName,
    ...(row.agentName != null ? { agentName: row.agentName } : {}),
    at: row.at,
  }))

  let comments: ArchivedComment[] | undefined
  if (options.includeComments !== false) {
    const commentRows = await db
      .select()
      .from(t.comments)
      .where(eq(t.comments.canvasId, canvasId))
      .orderBy(asc(t.comments.at))
    if (commentRows.length) {
      comments = commentRows.map((row) => ({
        id: row.id,
        ...(row.frameId != null ? { frameId: row.frameId } : {}),
        ...(row.elementId != null ? { elementId: row.elementId } : {}),
        ...(row.elementOrigin != null ? { elementOrigin: row.elementOrigin } : {}),
        snippet: row.snippet,
        ...(row.pageId != null ? { pageId: row.pageId } : {}),
        ...(row.x != null ? { x: row.x } : {}),
        ...(row.y != null ? { y: row.y } : {}),
        from: row.fromName,
        ...(row.authorKind ? { authorKind: row.authorKind } : {}),
        ...(row.editedAt != null ? { editedAt: row.editedAt } : {}),
        text: row.text,
        at: row.at,
        ...(row.forAgent ? { forAgent: true } : {}),
        ...(row.targetAgent != null ? { targetAgent: row.targetAgent } : {}),
        ...(row.resolvedBy != null ? { resolvedBy: row.resolvedBy } : {}),
        ...(row.resolvedAt != null ? { resolvedAt: row.resolvedAt } : {}),
        ...(row.parentId != null ? { parentId: row.parentId } : {}),
      }))
    }
  }

  let frameVersions: ArchivedFrameVersion[] | undefined
  if (options.includeVersions !== false) {
    const versionRows = await db
      .select()
      .from(t.frameVersions)
      .where(eq(t.frameVersions.canvasId, canvasId))
      .orderBy(asc(t.frameVersions.savedAt))
    if (versionRows.length) {
      frameVersions = versionRows.map((row) => {
        const htmlPath = `versions/${source.id}/${row.id}.html`
        zip.file(htmlPath, row.html)
        collectTextAssets(assetQueue, row.html)
        const savedByKind = actorKindOf(row.savedByKind)
        return {
          id: row.id,
          frameId: row.frameId,
          width: row.width,
          height: row.height,
          savedAt: row.savedAt,
          savedBy: row.savedBy,
          ...(savedByKind ? { savedByKind } : {}),
          htmlPath,
        }
      })
    }
  }

  const archived: ArchivedCanvas = {
    id: source.id,
    name: source.name,
    ...(source.folderId ? { folderId: source.folderId } : {}),
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
    pages,
    ...(source.guides?.length ? { guides: source.guides } : {}),
    ...(source.printColors?.length ? { printColors: source.printColors } : {}),
    ...(source.tokenThemes?.length ? { tokenThemes: source.tokenThemes } : {}),
    decisionCaptureEnabled: source.decisionCaptureEnabled ?? true,
    ...(source.thumbnailFrameId ? { thumbnailFrameId: source.thumbnailFrameId } : {}),
    ...(source.previewFrameId ? { previewFrameId: source.previewFrameId } : {}),
    frames,
    ...(components.length ? { components } : {}),
    ...(source.tokens?.length ? { tokens: source.tokens } : {}),
    ...(source.guidelines?.length ? { guidelines: source.guidelines } : {}),
    ...(decisions.length ? { decisions } : {}),
    ...(comments?.length ? { comments } : {}),
    ...(frameVersions?.length ? { frameVersions } : {}),
  }
  return { archived, canvas: source }
}

async function finalizeZip(zip: JSZip, manifest: DoopArchiveManifest): Promise<Buffer> {
  zip.file('manifest.json', JSON.stringify(manifest, null, 2))
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } })
}

export async function exportCanvasArchive(
  canvasId: string,
  options: ArchiveExportOptions = {},
): Promise<{ zip: Buffer; fileName: { ascii: string; utf8: string } } | undefined> {
  const zip = new JSZip()
  const assetQueue = new Set<string>()
  const warnings: string[] = []
  const serialized = await serializeCanvas(canvasId, zip, assetQueue, options)
  if (!serialized) return undefined
  const library = libraryOfCanvas(serialized.canvas)
  const fontRows = library ? await readFaces(library) : []
  const bundledFontAssetIds = new Set<string>()
  const fonts = await bundleFonts(fontRows, zip, bundledFontAssetIds, warnings)
  const assets = await bundleAssets(assetQueue, zip, bundledFontAssetIds, warnings)
  const manifest: DoopArchiveManifest = {
    version: 1,
    kind: 'canvas',
    exportedAt: Date.now(),
    sourceOrigin: env.BETTER_AUTH_URL,
    canvases: [serialized.archived],
    fonts,
    assets,
    ...(warnings.length ? { warnings } : {}),
  }
  return {
    zip: await finalizeZip(zip, manifest),
    fileName: archiveFileName(serialized.archived.name),
  }
}

export async function exportWorkspaceArchive(
  workspaceId: string,
  userId: string,
  options: ArchiveExportOptions = {},
): Promise<{ zip: Buffer; fileName: { ascii: string; utf8: string } } | undefined> {
  const ws = await getWorkspace(workspaceId)
  if (!ws) return undefined
  const [allFolders, canvasRows, access] = await Promise.all([
    foldersIn([workspaceId]),
    db.select({ id: t.canvases.id }).from(t.canvases).where(eq(t.canvases.workspaceId, workspaceId)),
    folderAccess(userId),
  ])
  const readableFolders = allFolders.filter((folder) => access.role(folder.id) !== null)
  const readableFolderIds = new Set(readableFolders.map((folder) => folder.id))
  const readableCanvasIds = [
    ...(await canvasesHeld(
      userId,
      canvasRows.map((row) => row.id),
      'view',
    )),
  ]

  const zip = new JSZip()
  const assetQueue = new Set<string>()
  const warnings: string[] = []
  const canvases: ArchivedCanvas[] = []

  for (const id of readableCanvasIds) {
    const serialized = await serializeCanvas(id, zip, assetQueue, options)
    if (!serialized) continue
    if (serialized.archived.folderId && !readableFolderIds.has(serialized.archived.folderId)) {
      delete serialized.archived.folderId
    }
    canvases.push(serialized.archived)
  }

  const libraryRows = readableCanvasIds.length
    ? await db.select().from(t.libraryComponents).where(inArray(t.libraryComponents.canvasId, readableCanvasIds))
    : []
  const libraryComponents: LibraryComponent[] = libraryRows.map((row) => {
    const entry: LibraryComponent = {
      canvasId: row.canvasId,
      id: row.id,
      name: row.name,
      description: row.description,
      template: row.template,
      css: row.css,
      rawCss: row.rawCss,
      head: row.head,
      props: row.props,
      slots: row.slots,
      ...(row.code ? { code: row.code } : {}),
      ...(row.nested ? { nested: row.nested } : {}),
      rev: row.rev,
      publishedAt: row.publishedAt,
      publishedBy: row.publishedBy,
    }
    collectComponentAssets(assetQueue, entry)
    return entry
  })

  const fontRows = await readFaces({ workspaceId })
  const bundledFontAssetIds = new Set<string>()
  const fonts = await bundleFonts(fontRows, zip, bundledFontAssetIds, warnings)
  const assets = await bundleAssets(assetQueue, zip, bundledFontAssetIds, warnings)

  const workspace: ArchivedWorkspace = {
    id: ws.id,
    name: ws.name,
    libraryPublish: ws.libraryPublish,
    linkSharing: ws.linkSharing,
    frameStatuses: ws.frameStatuses,
    approvals: ws.approvals,
    personalCanvases: ws.personalCanvases,
    createdAt: ws.createdAt,
    updatedAt: ws.updatedAt,
    folders: readableFolders.map((folder) => ({
      id: folder.id,
      parentId: folder.parentId && readableFolderIds.has(folder.parentId) ? folder.parentId : null,
      name: folder.name,
      access: folder.access,
      createdAt: folder.createdAt,
      updatedAt: folder.updatedAt,
    })),
    ...(libraryComponents.length ? { libraryComponents } : {}),
  }
  const manifest: DoopArchiveManifest = {
    version: 1,
    kind: 'workspace',
    exportedAt: Date.now(),
    sourceOrigin: env.BETTER_AUTH_URL,
    workspace,
    canvases,
    fonts,
    assets,
    ...(warnings.length ? { warnings } : {}),
  }
  return {
    zip: await finalizeZip(zip, manifest),
    fileName: archiveFileName(ws.name, 'workspace'),
  }
}

function readZipEntry(zip: JSZip, path: string, maxBytes: number, budget: { used: number }): Promise<Buffer> {
  if (!isSafeZipEntryPath(path)) throw new InputError(`Unsafe entry path in archive: ${path}`)
  const entry = zip.file(path)
  if (!entry || entry.dir) throw new InputError(`Missing archive entry: ${path}`)
  const limit = Math.min(maxBytes, MAX_ARCHIVE_UNCOMPRESSED_BYTES - budget.used)
  if (limit < 0) throw new InputError('Archive exceeds the maximum allowed uncompressed size')
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = []
    let bytes = 0
    let done = false
    const stream = entry.nodeStream('nodebuffer') as NodeJS.ReadableStream & { destroy?: () => void }
    const fail = (err: Error) => {
      if (done) return
      done = true
      stream.destroy?.()
      reject(err)
    }
    stream.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > limit) {
        fail(new InputError('Archive exceeds the maximum allowed uncompressed size'))
        return
      }
      chunks.push(chunk)
    })
    stream.on('error', (err: Error) => fail(new InputError(`Failed to read archive entry ${path}: ${err.message}`)))
    stream.on('end', () => {
      if (done) return
      done = true
      budget.used += bytes
      resolve(Buffer.concat(chunks))
    })
  })
}

function assetRefFromUrl(url: string): { id: string; ext: string } | undefined {
  const match = ASSET_URL_PATH_RE.exec(url)
  return match ? { id: match[1]!, ext: match[2]! } : undefined
}

async function restoreFolders(
  workspaceId: string,
  folders: ArchivedWorkspace['folders'],
  userId: string,
  warnings: string[],
): Promise<{ map: Map<string, string>; created: number }> {
  const map = new Map<string, string>()
  const remaining = [...folders]
  let created = 0
  for (let pass = 0; pass < MAX_FOLDER_DEPTH + 2 && remaining.length; pass++) {
    let progressed = false
    for (let i = remaining.length - 1; i >= 0; i--) {
      const folder = remaining[i]!
      if (folder.parentId && !map.has(folder.parentId)) continue
      const parentId = folder.parentId ? map.get(folder.parentId)! : null
      let made = await createFolder(workspaceId, folder.name.slice(0, 80), parentId, userId)
      if (made === 'too_deep') {
        warnings.push(`Folder "${folder.name}" exceeded max nesting depth and was placed at the workspace root.`)
        made = await createFolder(workspaceId, folder.name.slice(0, 80), null, userId)
      }
      if (made !== 'too_deep') {
        map.set(folder.id, made.id)
        created += 1
      }
      remaining.splice(i, 1)
      progressed = true
    }
    if (!progressed) break
  }
  for (const folder of remaining) {
    const made = await createFolder(workspaceId, folder.name.slice(0, 80), null, userId)
    if (made !== 'too_deep') {
      map.set(folder.id, made.id)
      created += 1
      warnings.push(`Folder "${folder.name}" had a missing parent and was placed at the workspace root.`)
    }
  }
  return { map, created }
}

async function checkTargetWorkspace(userId: string, workspaceId: string, folderId?: string): Promise<void> {
  const ws = await getWorkspace(workspaceId)
  if (!ws || !(await mayFileIn(userId, workspaceId, folderId))) {
    throw new ArchiveAccessError('You cannot import into this workspace or folder.')
  }
  if (!(await workspaceActive(workspaceId))) throw new ArchivePaywallError(ws)
}

export async function importDoopArchive(
  zipBytes: Buffer,
  user: { id: string; name: string },
  options: ArchiveImportOptions = {},
): Promise<DoopArchiveImportResult> {
  if (!zipBytes.length) throw new InputError('Archive file is empty')
  if (zipBytes.length > MAX_ARCHIVE_BYTES) {
    throw new InputError(`Archive exceeds the ${Math.round(MAX_ARCHIVE_BYTES / 1024 / 1024)} MB limit`)
  }
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(zipBytes)
  } catch {
    throw new InputError('File is not a valid .doop.zip archive')
  }
  const entryNames = Object.keys(zip.files)
  if (entryNames.length > MAX_ARCHIVE_ENTRIES) {
    throw new InputError(`Archive contains too many entries (limit ${MAX_ARCHIVE_ENTRIES})`)
  }
  for (const name of entryNames) {
    if (!isSafeZipEntryPath(name)) throw new InputError(`Unsafe entry path in archive: ${name}`)
  }

  const budget = { used: 0 }
  const manifestBytes = await readZipEntry(zip, 'manifest.json', MAX_MANIFEST_BYTES, budget)
  let rawManifest: unknown
  try {
    rawManifest = JSON.parse(manifestBytes.toString('utf8'))
  } catch {
    throw new InputError('Archive manifest.json is not valid JSON')
  }
  let manifest: DoopArchiveManifest
  try {
    manifest = parseArchiveManifest(rawManifest)
  } catch (err) {
    throw new InputError(err instanceof Error ? err.message : 'Invalid archive manifest')
  }

  const warnings: string[] = []
  let targetWorkspaceId = options.workspaceId
  let targetWorkspaceName: string | undefined
  let workspaceCreated = false
  let foldersCreated = 0
  let folderIdMap = new Map<string, string>()

  if (manifest.kind === 'canvas') {
    if (options.workspaceId) await checkTargetWorkspace(user.id, options.workspaceId, options.folderId)
  } else {
    const wsSpec = manifest.workspace!
    if (options.mergeWorkspace && options.workspaceId) {
      await checkTargetWorkspace(user.id, options.workspaceId)
      const existing = await getWorkspace(options.workspaceId)
      targetWorkspaceId = options.workspaceId
      targetWorkspaceName = existing?.name ?? wsSpec.name
    } else {
      if (billingEnabled()) {
        throw new InputError(
          'Creating a new workspace from an archive is disabled when billing is active. Select an active workspace and enable merge.',
        )
      }
      const created = await createImportedWorkspace(user.id, {
        name: options.name?.trim() || wsSpec.name,
        libraryPublish: wsSpec.libraryPublish,
        linkSharing: wsSpec.linkSharing,
        frameStatuses: wsSpec.frameStatuses,
        approvals: wsSpec.approvals,
        personalCanvases: wsSpec.personalCanvases,
      })
      targetWorkspaceId = created.id
      targetWorkspaceName = created.name
      workspaceCreated = true
    }
    const restored = await restoreFolders(targetWorkspaceId, wsSpec.folders, user.id, warnings)
    folderIdMap = restored.map
    foldersCreated = restored.created
  }

  const fontScope = targetWorkspaceId ? { workspaceId: targetWorkspaceId } : { personal: true as const }
  const assetMap = new Map<string, { id: string; ext: string }>()
  let fontsImported = 0
  let assetsImported = 0

  for (const font of manifest.fonts) {
    const buf = await readZipEntry(zip, font.path, MAX_FONT_BYTES, budget)
    try {
      const added = await addFont(fontScope, user, buf, font.fileName)
      const mapped = assetRefFromUrl(added.url)
      if (mapped) assetMap.set(font.assetId, mapped)
      fontsImported += 1
    } catch (err) {
      const reason = err instanceof FontLimitError || err instanceof InputError ? err.message : 'font import failed'
      warnings.push(`Font "${font.family}" was not added to the library: ${reason}`)
      const detected = sniffFont(buf)
      if (detected && !assetMap.has(font.assetId)) {
        const stored = await storeAsset(buf, detected, { ownerId: user.id, uploadedBy: user.name })
        assetMap.set(font.assetId, { id: stored.id, ext: stored.ext })
        assetsImported += 1
      }
    }
  }

  for (const asset of manifest.assets) {
    if (asset.mime === 'text/css' || assetMap.has(asset.id)) continue
    const buf = await readZipEntry(zip, asset.path, PRO_UPLOAD_BYTES, budget)
    const detected = imageType(buf) ?? sniffFont(buf)
    if (!detected) {
      warnings.push(`Skipped unsupported asset ${asset.id}`)
      continue
    }
    const stored = await storeAsset(buf, detected, { ownerId: user.id, uploadedBy: user.name })
    assetMap.set(asset.id, { id: stored.id, ext: stored.ext })
    assetsImported += 1
  }

  for (const asset of manifest.assets) {
    if (asset.mime !== 'text/css' || assetMap.has(asset.id)) continue
    const buf = await readZipEntry(zip, asset.path, MAX_ASSET_BYTES, budget)
    if (buf.includes(0)) {
      warnings.push(`Skipped binary CSS asset ${asset.id}`)
      continue
    }
    const rewritten = rewriteAssetUrls(buf.toString('utf8'), assetMap)
    const stored = await storeAsset(
      Buffer.from(rewritten, 'utf8'),
      { mime: 'text/css', ext: 'css' },
      { ownerId: user.id, uploadedBy: user.name },
    )
    assetMap.set(asset.id, { id: stored.id, ext: stored.ext })
    assetsImported += 1
  }

  const now = Date.now()
  const canvasIdMap = new Map(manifest.canvases.map((src) => [src.id, nanoid(10)]))
  const importedCanvases: DoopArchiveImportResult['canvases'] = []
  let commentsImported = 0
  let versionsImported = 0

  for (const src of manifest.canvases) {
    const newCanvasId = canvasIdMap.get(src.id)!
    const frameIdMap = new Map(src.frames.map((frame) => [frame.id, nanoid(10)]))
    const frameHtmls: { spec: ArchivedFrame; html: string }[] = []
    let totalChars = 0

    for (const spec of src.frames) {
      const raw = (await readZipEntry(zip, spec.htmlPath, MAX_MANIFEST_BYTES, budget)).toString('utf8')
      const rewritten = rewriteAssetUrls(raw, assetMap)
      const html = spec.stored ? remapStoredTargets(rewritten, frameIdMap) : remapFrameTargets(rewritten, frameIdMap)
      totalChars += html.length
      frameHtmls.push({ spec, html })
    }
    const small = totalChars <= MAX_PARSE_HERE && frameHtmls.every(({ spec }) => !spec.stored)

    const components = src.components?.map((def) => {
      const linked = componentLinksFollowing(def, frameIdMap)
      const rewritten = rewriteComponentAssets(linked, assetMap)
      const mappedSource =
        rewritten.source && canvasIdMap.has(rewritten.source.canvasId)
          ? { ...rewritten.source, canvasId: canvasIdMap.get(rewritten.source.canvasId)! }
          : undefined
      const { communityOrigin: _origin, source: _source, ...clean } = rewritten
      return {
        ...clean,
        ...(mappedSource ? { source: mappedSource } : {}),
        mainFrameId: clean.mainFrameId ? (frameIdMap.get(clean.mainFrameId) ?? null) : null,
        updatedAt: now,
        updatedBy: user.name,
      }
    })

    const guidelines: GuidelineDoc[] | undefined = src.guidelines?.map((doc) => ({
      ...doc,
      markdown: rewriteAssetUrls(doc.markdown, assetMap),
      updatedAt: now,
      updatedBy: user.name,
    }))
    const tokens = src.tokens?.map((token) => ({ ...token, updatedAt: now, updatedBy: user.name }))
    const pages = src.pages?.map(({ startFrameId, background, sections, ...page }) => {
      const start = startFrameId && frameIdMap.get(startFrameId)
      return {
        ...page,
        ...(sections?.length ? { sections: sections.map((section) => ({ ...section })) } : {}),
        ...(start ? { startFrameId: start } : {}),
        ...(background ? { background: rewriteAssetUrls(background, assetMap) } : {}),
      }
    })
    const folderId =
      manifest.kind === 'workspace'
        ? src.folderId
          ? folderIdMap.get(src.folderId)
          : undefined
        : options.workspaceId
          ? options.folderId
          : undefined
    const thumbnailFrameId = src.thumbnailFrameId ? frameIdMap.get(src.thumbnailFrameId) : undefined
    const previewFrameId = src.previewFrameId ? frameIdMap.get(src.previewFrameId) : undefined

    const canvas: Canvas = {
      id: newCanvasId,
      name: (manifest.kind === 'canvas' && options.name?.trim()) || src.name || 'Imported canvas',
      ownerId: user.id,
      createdAt: now,
      updatedAt: now,
      frames: [],
      ...(pages?.length ? { pages } : {}),
      ...(src.guides?.length ? { guides: src.guides.map((guide) => ({ ...guide, id: nanoid(10) })) } : {}),
      ...(src.printColors?.length ? { printColors: src.printColors } : {}),
      ...(src.tokenThemes?.length ? { tokenThemes: [...src.tokenThemes] } : {}),
      ...(src.decisionCaptureEnabled !== undefined ? { decisionCaptureEnabled: src.decisionCaptureEnabled } : {}),
      ...(targetWorkspaceId ? { workspaceId: targetWorkspaceId } : {}),
      ...(targetWorkspaceId && folderId ? { folderId } : {}),
      ...(thumbnailFrameId ? { thumbnailFrameId } : {}),
      ...(previewFrameId ? { previewFrameId } : {}),
      ...(components?.length ? { components } : {}),
      ...(tokens?.length ? { tokens } : {}),
      ...(guidelines?.length ? { guidelines } : {}),
    }

    const frames: Frame[] = []
    const stored = new Map<string, StoredCopy>()
    for (const { spec, html } of frameHtmls) {
      const id = frameIdMap.get(spec.id)!
      const frame: Frame = {
        id,
        canvasId: newCanvasId,
        ...(spec.pageId ? { pageId: spec.pageId } : {}),
        name: spec.name,
        x: spec.x,
        y: spec.y,
        width: spec.width,
        height: spec.height,
        ...(spec.rotation ? { rotation: spec.rotation } : {}),
        z: stackOf(spec),
        ...(spec.hidden ? { hidden: true } : {}),
        ...(spec.locked ? { locked: true } : {}),
        ...(spec.demo ? { demo: true } : {}),
        approval: null,
        html: '',
        createdAt: now,
        updatedAt: now,
        updatedBy: user.name,
      }
      if (small) setHtml(frame, html)
      else {
        unloadHtml(frame)
        const storedAssets = new Set<string>(extractAssetIds(html))
        if (spec.stored && components?.length) {
          for (const assetId of assetsNamed(newCanvasId, { source: html, defs: components })) storedAssets.add(assetId)
          for (const def of components) collectComponentAssets(storedAssets, def)
        }
        stored.set(id, { html, assets: storedAssets })
      }
      frames.push(frame)
    }
    canvas.frames = frames

    const backend = placeCanvas(canvas)
    keep()
    const copied = await persist.saveCanvasCopy(canvas, stored)
    backend.begin(canvas.id, copied)
    store.add(canvas)

    if (src.decisions?.length) {
      await db.insert(t.decisions).values(
        src.decisions.map((d) => ({
          id: nanoid(10),
          canvasId: newCanvasId,
          text: d.text,
          summary: d.summary ?? null,
          source: d.source,
          frameId: d.frameId ? (frameIdMap.get(d.frameId) ?? null) : null,
          fromName: d.from,
          agentName: d.agentName ?? null,
          at: d.at,
        })),
      )
    }

    if (src.comments?.length) {
      const sorted = [...src.comments].sort((a, b) => Number(!!a.parentId) - Number(!!b.parentId) || a.at - b.at)
      const commentIdMap = new Map<string, string>()
      const rows = sorted.map((c) => {
        const id = nanoid(10)
        commentIdMap.set(c.id, id)
        return {
          id,
          canvasId: newCanvasId,
          frameId: c.frameId ? (frameIdMap.get(c.frameId) ?? null) : null,
          elementId: c.elementId ?? null,
          elementOrigin: c.elementOrigin ?? null,
          selector: null,
          snippet: c.snippet,
          pageId: c.pageId ?? null,
          x: c.x ?? null,
          y: c.y ?? null,
          fromName: c.from,
          fromUserId: null,
          authorKind: c.authorKind ?? null,
          editedAt: c.editedAt ?? null,
          text: c.text,
          at: c.at,
          forAgent: false,
          targetAgent: c.targetAgent ?? null,
          claimedBy: null,
          claimedAt: null,
          failedAt: null,
          failureReason: null,
          resolvedBy: c.resolvedBy ?? null,
          resolvedAt: c.resolvedAt ?? null,
          parentId: c.parentId ? (commentIdMap.get(c.parentId) ?? null) : null,
        }
      })
      await db.insert(t.comments).values(rows)
      commentsImported += rows.length
    }

    if (src.frameVersions?.length) {
      const counts = new Map<string, number>()
      const newestFirst = [...src.frameVersions].sort((a, b) => b.savedAt - a.savedAt)
      const keptVersions: (typeof t.frameVersions.$inferInsert)[] = []
      for (const v of newestFirst) {
        const mappedFrameId = frameIdMap.get(v.frameId)
        if (!mappedFrameId) continue
        const seen = counts.get(mappedFrameId) ?? 0
        if (seen >= MAX_IMPORT_VERSIONS_PER_FRAME) continue
        counts.set(mappedFrameId, seen + 1)
        const raw = (await readZipEntry(zip, v.htmlPath, MAX_MANIFEST_BYTES, budget)).toString('utf8')
        const html = remapStoredTargets(rewriteAssetUrls(raw, assetMap), frameIdMap)
        keptVersions.push({
          id: nanoid(10),
          frameId: mappedFrameId,
          canvasId: newCanvasId,
          html,
          width: v.width,
          height: v.height,
          savedAt: v.savedAt,
          savedBy: v.savedBy,
          savedByKind: v.savedByKind ?? null,
        })
      }
      if (keptVersions.length) {
        await db.insert(t.frameVersions).values(keptVersions)
        versionsImported += keptVersions.length
      }
    }

    importedCanvases.push({
      id: newCanvasId,
      name: canvas.name,
      ...(folderId ? { folderId } : {}),
      frameCount: frames.length,
    })
  }

  if (manifest.kind === 'workspace' && manifest.workspace?.libraryComponents?.length) {
    const libraryValues = manifest.workspace.libraryComponents.flatMap((lib) => {
      const mappedCanvasId = canvasIdMap.get(lib.canvasId)
      if (!mappedCanvasId) return []
      const remappedNested = lib.nested
        ? Object.fromEntries(
            Object.entries(lib.nested).flatMap(([compId, oldCanvasId]) => {
              const target = canvasIdMap.get(oldCanvasId)
              return target ? [[compId, target]] : []
            }),
          )
        : null
      return [
        {
          canvasId: mappedCanvasId,
          id: lib.id,
          name: lib.name,
          description: lib.description,
          template: rewriteAssetUrls(lib.template, assetMap),
          css: rewriteAssetUrls(lib.css, assetMap),
          rawCss: rewriteAssetUrls(lib.rawCss, assetMap),
          head: lib.head.map((entry) => rewriteAssetUrls(entry, assetMap)),
          props: rewritePropsAssets(lib.props, assetMap),
          slots: lib.slots,
          code: lib.code ?? null,
          nested: remappedNested && Object.keys(remappedNested).length ? remappedNested : null,
          rev: lib.rev,
          publishedAt: lib.publishedAt,
          publishedBy: lib.publishedBy,
        },
      ]
    })
    if (libraryValues.length) await db.insert(t.libraryComponents).values(libraryValues).onConflictDoNothing()
  }

  notifyUsers([user.id], { type: 'canvases' })

  return {
    kind: manifest.kind,
    ...(targetWorkspaceId && manifest.kind === 'workspace'
      ? { workspace: { id: targetWorkspaceId, name: targetWorkspaceName ?? 'Workspace', created: workspaceCreated } }
      : {}),
    canvases: importedCanvases,
    foldersCreated,
    assetsImported,
    fontsImported,
    commentsImported,
    versionsImported,
    warnings,
  }
}

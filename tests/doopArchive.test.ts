import { describe, expect, it, vi, beforeEach } from 'vitest'
import { eq } from 'drizzle-orm'
import JSZip from 'jszip'
import { woff2 } from './fontFiles.ts'
import { archiveFileName, isSafeZipEntryPath, rewriteAssetUrls } from '../shared/doopArchive.ts'
import { parseArchiveManifest } from '../server/imports/doopArchiveManifest.ts'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import type { Canvas, Frame } from '../shared/types.ts'

const objects = vi.hoisted(() => new Map<string, { buf: Buffer; mime: string }>())

vi.mock('../server/db/index.ts', async () => {
  const { migratedPglite } = await import('./support/pgliteSnapshot.ts')
  const { drizzle } = await import('drizzle-orm/pglite')
  const schema = await import('../server/db/schema.ts')
  return { db: drizzle(await migratedPglite(), { schema }) }
})

vi.mock('../server/assets/storage.ts', () => ({
  putObject: async (key: string, buf: Buffer, mime: string) => {
    objects.set(key, { buf: Buffer.from(buf), mime })
  },
  getObject: async (key: string) => {
    const entry = objects.get(key)
    return entry ? Buffer.from(entry.buf) : null
  },
}))

vi.mock('../server/workspaces/billing.ts', async (original) => ({
  ...(await original<typeof import('../server/workspaces/billing.ts')>()),
  billingEnabled: () => false,
}))

const { db } = await import('../server/db/index.ts')
const t = await import('../server/db/schema.ts')
const { store } = await import('../server/canvas/store.ts')
const persist = await import('../server/db/persist.ts')
const { storeAsset } = await import('../server/assets/assets.ts')
const { addFont, listFonts } = await import('../server/assets/fonts.ts')
const { createFolder, foldersIn, setFolderAccess } = await import('../server/workspaces/folders.ts')
const { addMember } = await import('../server/workspaces/workspaceMembers.ts')
const { canvasRole } = await import('../server/workspaces/access.ts')
const { publishedOn } = await import('../server/canvas/components/componentLibrary.ts')
const { composedHtml } = await import('../server/canvas/frames/frameCompose.ts')
const { unloadHtml } = await import('../server/canvas/frames/frameHtml.ts')
const { createImportedWorkspace, getWorkspace } = await import('../server/workspaces/workspaces.ts')
const { ArchiveAccessError, exportCanvasArchive, exportWorkspaceArchive, importDoopArchive } =
  await import('../server/imports/doopArchive.ts')
const { InputError } = await import('../server/http/inputError.ts')

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

const owner = { id: 'owner-1', name: 'Owner' }
const stranger = { id: 'stranger-2', name: 'Stranger' }

beforeEach(() => {
  objects.clear()
})

describe('shared/doopArchive helpers', () => {
  it('rewrites relative and absolute /a/ URLs for mapped assets only', () => {
    const map = new Map([['old1', { id: 'new1', ext: 'png' }]])
    const input =
      'background:url(/a/old1.png); src="https://old.example.com/a/old1.png"; other="https://cdn.example.com/a/keep9.jpg"'
    expect(rewriteAssetUrls(input, map)).toBe(
      'background:url(/a/new1.png); src="/a/new1.png"; other="https://cdn.example.com/a/keep9.jpg"',
    )
  })

  it('rejects unsafe zip entry paths and formats filenames safely', () => {
    expect(isSafeZipEntryPath('manifest.json')).toBe(true)
    expect(isSafeZipEntryPath('frames/abc/def.html')).toBe(true)
    expect(isSafeZipEntryPath('../evil.txt')).toBe(false)
    expect(isSafeZipEntryPath('/abs/path')).toBe(false)
    expect(isSafeZipEntryPath('a\\b.txt')).toBe(false)
    expect(isSafeZipEntryPath('a/b\0c')).toBe(false)

    const names = archiveFileName('Мой холст: v1', 'workspace')
    expect(names.ascii).toMatch(/\.doop\.zip$/)
    expect(names.utf8).toBe('Мой холст v1-workspace.doop.zip')
  })

  it('rejects invalid manifest versions', () => {
    expect(() =>
      parseArchiveManifest({ version: 2, kind: 'canvas', exportedAt: 1, canvases: [], fonts: [], assets: [] }),
    ).toThrow(/Invalid archive manifest/)
  })
})

describe('doopArchive export and import', () => {
  it('round-trips a full single canvas with remapped IDs, assets, CSS, fonts, links, comments and versions', async () => {
    const pngAsset = await storeAsset(
      PNG_1X1,
      { mime: 'image/png', ext: 'png' },
      { ownerId: owner.id, uploadedBy: owner.name },
    )
    const cssText = `.hero{background-image:url(https://old.example.com/a/${pngAsset.id}.png)}`
    const cssAsset = await storeAsset(
      Buffer.from(cssText, 'utf8'),
      { mime: 'text/css', ext: 'css' },
      { ownerId: owner.id, uploadedBy: owner.name },
    )
    const font = await addFont(
      { personal: true },
      owner,
      woff2({ family: 'Archive Sans', weight: 400 }),
      'ArchiveSans.woff2',
    )
    const fontAssetId = /\/a\/([A-Za-z0-9_-]+)\./.exec(font.url)![1]!

    const canvasId = 'src-canvas-1'
    const f1Id = 'src-frame-1'
    const f2Id = 'src-frame-2'
    const frame1: Frame = {
      id: f1Id,
      canvasId,
      pageId: 'page-1',
      name: 'Landing',
      x: 10,
      y: 20,
      width: 1280,
      height: 800,
      rotation: 5,
      z: 2,
      locked: true,
      html: `<html><head><link rel="stylesheet" href="https://old.example.com/a/${cssAsset.id}.css"></head><body><img src="/a/${pngAsset.id}.png"><button ${DOOP_ATTR.on}="click" ${DOOP_ATTR.action}="navigate:${f2Id}">Next</button></body></html>`,
      createdAt: 100,
      updatedAt: 200,
      updatedBy: owner.name,
    }
    const frame2: Frame = {
      id: f2Id,
      canvasId,
      pageId: 'page-2',
      name: 'Detail',
      x: 40,
      y: 50,
      width: 390,
      height: 844,
      hidden: true,
      z: 1,
      html: `<html><body><p>Detail</p><img src="https://old.example.com/a/${pngAsset.id}.png"></body></html>`,
      createdAt: 101,
      updatedAt: 201,
      updatedBy: owner.name,
    }
    const canvas: Canvas = {
      id: canvasId,
      name: 'Portable Canvas',
      ownerId: owner.id,
      createdAt: 100,
      updatedAt: 200,
      pages: [
        {
          id: 'page-1',
          name: 'Main',
          startFrameId: f1Id,
          background: `#111111 url(/a/${pngAsset.id}.png)`,
          sections: [
            {
              id: 'sec-1',
              name: 'Hero Flow',
              x: 0,
              y: 0,
              width: 1400,
              height: 900,
              color: '#1e293b',
              borderRadius: 16,
              padding: 40,
            },
          ],
        },
        { id: 'page-2', name: 'Secondary' },
      ],
      guides: [{ id: 'g-1', pageId: 'page-1', axis: 'v', at: 640 }],
      printColors: [{ hex: '#ff0000', cmyk: { c: 0, m: 100, y: 100, k: 0 } }],
      tokenThemes: ['dark'],
      tokens: [
        {
          name: '--color-brand',
          type: 'color',
          value: '#ff0000',
          themes: { dark: '#cc0000' },
          order: 0,
          updatedAt: 100,
          updatedBy: owner.name,
        },
      ],
      decisionCaptureEnabled: false,
      thumbnailFrameId: f1Id,
      previewFrameId: f1Id,
      guidelines: [
        {
          name: 'style',
          title: 'Style Guide',
          markdown: `![ref](/a/${pngAsset.id}.png)`,
          updatedAt: 100,
          updatedBy: owner.name,
        },
      ],
      components: [
        {
          id: 'cmp-1',
          name: 'Card',
          description: 'Reusable card',
          template: `<div data-doop-id="r"><img src="https://old.example.com/a/${pngAsset.id}.png"></div>`,
          css: `.card{background:url(/a/${pngAsset.id}.png)}`,
          rawCss: `.card{background:url(/a/${pngAsset.id}.png)}`,
          head: [`<link rel="stylesheet" href="/a/${cssAsset.id}.css">`],
          props: [{ name: 'photo', type: 'image', default: `https://old.example.com/a/${pngAsset.id}.png` }],
          slots: [{ name: 'body', suggested: [] }],
          rev: 2,
          mainFrameId: f1Id,
          history: [
            {
              rev: 1,
              template: `<div><img src="/a/${pngAsset.id}.png"></div>`,
              rawCss: '',
              head: [],
              props: [],
              savedAt: 90,
              savedBy: owner.name,
            },
          ],
          createdAt: 80,
          updatedAt: 100,
          updatedBy: owner.name,
        },
      ],
      frames: [frame1, frame2],
    }

    await persist.saveCanvasCopy(canvas, new Map())
    store.add(canvas)

    await db.insert(t.decisions).values({
      id: 'dec-1',
      canvasId,
      text: 'Use crisp red brand color',
      source: 'chat',
      frameId: f1Id,
      fromName: owner.name,
      at: 300,
    })
    await db.insert(t.comments).values([
      {
        id: 'c-root',
        canvasId,
        frameId: f1Id,
        snippet: 'Next button',
        fromName: 'Alice',
        text: 'Make this bolder',
        at: 400,
        forAgent: true,
        resolvedBy: 'Bob',
        resolvedAt: 450,
      },
      {
        id: 'c-reply',
        canvasId,
        frameId: f1Id,
        snippet: 'Next button',
        fromName: 'Bob',
        text: 'Done',
        at: 420,
        parentId: 'c-root',
      },
    ])
    await db.insert(t.frameVersions).values({
      id: 'ver-1',
      frameId: f1Id,
      canvasId,
      html: `<img src="https://old.example.com/a/${pngAsset.id}.png">`,
      width: 1280,
      height: 720,
      savedAt: 150,
      savedBy: owner.name,
    })

    const exported = await exportCanvasArchive(canvasId)
    expect(exported).toBeDefined()
    const zip = await JSZip.loadAsync(exported!.zip)
    const manifest = parseArchiveManifest(JSON.parse(await zip.file('manifest.json')!.async('string')))
    expect(manifest.kind).toBe('canvas')
    expect(manifest.fonts.some((entry) => entry.assetId === fontAssetId)).toBe(true)
    expect(manifest.assets.some((entry) => entry.id === pngAsset.id)).toBe(true)
    expect(manifest.assets.some((entry) => entry.id === cssAsset.id)).toBe(true)

    const imported = await importDoopArchive(exported!.zip, { id: 'importer-1', name: 'Importer' })
    expect(imported.kind).toBe('canvas')
    expect(imported.canvases).toHaveLength(1)
    expect(imported.commentsImported).toBe(2)
    expect(imported.versionsImported).toBe(1)
    expect(imported.fontsImported).toBeGreaterThanOrEqual(1)

    const newCanvasId = imported.canvases[0]!.id
    expect(newCanvasId).not.toBe(canvasId)
    const restored = store.getCanvas(newCanvasId)!
    expect(restored.name).toBe('Portable Canvas')
    expect(restored.decisionCaptureEnabled).toBe(false)
    expect(restored.printColors).toEqual([{ hex: '#ff0000', cmyk: { c: 0, m: 100, y: 100, k: 0 } }])
    expect(restored.tokenThemes).toEqual(['dark'])
    expect(restored.tokens?.[0]?.themes).toEqual({ dark: '#cc0000' })
    expect(restored.frames).toHaveLength(2)

    const rf1 = restored.frames.find((frame) => frame.name === 'Landing')!
    const rf2 = restored.frames.find((frame) => frame.name === 'Detail')!
    expect(rf1.id).not.toBe(f1Id)
    expect(rf1.rotation).toBe(5)
    expect(rf1.locked).toBe(true)
    expect(rf2.hidden).toBe(true)
    expect(restored.pages?.[0]?.startFrameId).toBe(rf1.id)
    expect(restored.pages?.[0]?.sections).toEqual([
      {
        id: 'sec-1',
        name: 'Hero Flow',
        x: 0,
        y: 0,
        width: 1400,
        height: 900,
        color: '#1e293b',
        borderRadius: 16,
        padding: 40,
      },
    ])
    expect(restored.thumbnailFrameId).toBe(rf1.id)
    expect(rf1.html).toContain(`navigate:${rf2.id}`)
    expect(rf1.html).not.toContain('old.example.com')
    expect(rf1.html).not.toContain(pngAsset.id)
    expect(rf1.html).not.toContain(cssAsset.id)
    expect(rf1.html).toMatch(/\/a\/[A-Za-z0-9_-]+\.png/)
    expect(rf1.html).toMatch(/\/a\/[A-Za-z0-9_-]+\.css/)

    const newCssMatch = /\/a\/([A-Za-z0-9_-]+)\.css/.exec(rf1.html)
    const newPngMatch = /\/a\/([A-Za-z0-9_-]+)\.png/.exec(rf1.html)
    expect(newCssMatch).toBeTruthy()
    expect(newPngMatch).toBeTruthy()
    const newCssBytes = objects.get(`${newCssMatch![1]}.css`)?.buf.toString('utf8')
    expect(newCssBytes).toContain(`/a/${newPngMatch![1]}.png`)
    expect(newCssBytes).not.toContain('old.example.com')

    expect(restored.components?.[0]?.mainFrameId).toBe(rf1.id)
    expect(restored.components?.[0]?.props[0]?.default).toBe(`/a/${newPngMatch![1]}.png`)
    expect(restored.components?.[0]?.history).toHaveLength(1)
    expect(restored.guidelines?.[0]?.markdown).toBe(`![ref](/a/${newPngMatch![1]}.png)`)

    const restoredComments = await db.select().from(t.comments).where(eq(t.comments.canvasId, newCanvasId))
    expect(restoredComments).toHaveLength(2)
    expect(restoredComments.every((c) => !c.forAgent && c.frameId === rf1.id)).toBe(true)
    const root = restoredComments.find((c) => !c.parentId)!
    const reply = restoredComments.find((c) => c.parentId)!
    expect(reply.parentId).toBe(root.id)

    const restoredVersions = await db.select().from(t.frameVersions).where(eq(t.frameVersions.canvasId, newCanvasId))
    expect(restoredVersions).toHaveLength(1)
    expect(restoredVersions[0]!.frameId).toBe(rf1.id)
    expect(restoredVersions[0]!.html).toContain(`/a/${newPngMatch![1]}.png`)

    const restoredDecisions = await db.select().from(t.decisions).where(eq(t.decisions.canvasId, newCanvasId))
    expect(restoredDecisions).toHaveLength(1)
    expect(restoredDecisions[0]!.frameId).toBe(rf1.id)

    const importerFonts = await listFonts({ personal: true }, 'importer-1')
    expect(importerFonts.some((entry) => entry.family === 'Archive Sans')).toBe(true)
  })

  it('round-trips a workspace with nested folders, library links and deduplicated assets', async () => {
    const ws = await createImportedWorkspace(owner.id, {
      name: 'Origin WS',
      libraryPublish: 'admins',
      linkSharing: 'off',
      frameStatuses: null,
      approvals: 'approvers',
      personalCanvases: 'off',
    })
    const parentFolder = await createFolder(ws.id, 'Product', null, owner.id)
    if (parentFolder === 'too_deep') throw new Error('unexpected depth')
    const childFolder = await createFolder(ws.id, 'Web', parentFolder.id, owner.id)
    if (childFolder === 'too_deep') throw new Error('unexpected depth')

    const sharedPng = await storeAsset(
      PNG_1X1,
      { mime: 'image/png', ext: 'png' },
      { ownerId: owner.id, uploadedBy: owner.name },
    )

    const libCanvasId = 'ws-lib-canvas'
    const appCanvasId = 'ws-app-canvas'
    const libCanvas: Canvas = {
      id: libCanvasId,
      name: 'UI Library',
      ownerId: owner.id,
      workspaceId: ws.id,
      folderId: parentFolder.id,
      createdAt: 10,
      updatedAt: 20,
      frames: [
        {
          id: 'lib-f1',
          canvasId: libCanvasId,
          name: 'Btn Main',
          x: 0,
          y: 0,
          width: 200,
          height: 60,
          html: `<div><img src="/a/${sharedPng.id}.png"></div>`,
          createdAt: 10,
          updatedAt: 20,
          updatedBy: owner.name,
        },
      ],
    }
    const appCanvas: Canvas = {
      id: appCanvasId,
      name: 'Web App',
      ownerId: owner.id,
      workspaceId: ws.id,
      folderId: childFolder.id,
      createdAt: 11,
      updatedAt: 21,
      components: [
        {
          id: 'btn-local',
          name: 'Btn',
          description: 'From library',
          template: `<button><img src="/a/${sharedPng.id}.png"></button>`,
          css: '',
          rawCss: '',
          head: [],
          props: [],
          slots: [],
          rev: 1,
          mainFrameId: null,
          source: { canvasId: libCanvasId, componentId: 'btn-pub', rev: 3, library: true },
          history: [],
          createdAt: 11,
          updatedAt: 21,
          updatedBy: owner.name,
        },
      ],
      frames: [
        {
          id: 'app-f1',
          canvasId: appCanvasId,
          name: 'Home',
          x: 0,
          y: 0,
          width: 1280,
          height: 720,
          html: `<div><img src="/a/${sharedPng.id}.png"></div>`,
          createdAt: 11,
          updatedAt: 21,
          updatedBy: owner.name,
        },
      ],
    }

    await persist.saveCanvasCopy(libCanvas, new Map())
    await persist.saveCanvasCopy(appCanvas, new Map())
    store.add(libCanvas)
    store.add(appCanvas)

    await db.insert(t.libraryComponents).values({
      canvasId: libCanvasId,
      id: 'btn-pub',
      name: 'Btn',
      description: 'Published button',
      template: `<button><img src="/a/${sharedPng.id}.png"></button>`,
      css: '',
      rawCss: '',
      head: [],
      props: [],
      slots: [],
      code: null,
      nested: null,
      rev: 3,
      publishedAt: 25,
      publishedBy: owner.name,
    })

    const exported = await exportWorkspaceArchive(ws.id, owner.id)
    expect(exported).toBeDefined()
    const zip = await JSZip.loadAsync(exported!.zip)
    const manifest = parseArchiveManifest(JSON.parse(await zip.file('manifest.json')!.async('string')))
    expect(manifest.kind).toBe('workspace')
    expect(manifest.assets.filter((asset) => asset.id === sharedPng.id)).toHaveLength(1)

    const imported = await importDoopArchive(exported!.zip, { id: 'ws-importer', name: 'WS Importer' })
    expect(imported.kind).toBe('workspace')
    expect(imported.workspace?.created).toBe(true)
    expect(imported.foldersCreated).toBe(2)
    expect(imported.canvases).toHaveLength(2)

    const newWs = await getWorkspace(imported.workspace!.id)
    expect(newWs).toMatchObject({
      name: 'Origin WS',
      libraryPublish: 'admins',
      linkSharing: 'off',
      approvals: 'approvers',
      personalCanvases: 'off',
    })

    const newFolders = await foldersIn([newWs!.id])
    const newProduct = newFolders.find((f) => f.name === 'Product')!
    const newWeb = newFolders.find((f) => f.name === 'Web')!
    expect(newProduct.parentId).toBeNull()
    expect(newWeb.parentId).toBe(newProduct.id)

    const newLibMeta = imported.canvases.find((c) => c.name === 'UI Library')!
    const newAppMeta = imported.canvases.find((c) => c.name === 'Web App')!
    expect(newLibMeta.folderId).toBe(newProduct.id)
    expect(newAppMeta.folderId).toBe(newWeb.id)

    const newApp = store.getCanvas(newAppMeta.id)!
    expect(newApp.components?.[0]?.source).toEqual({
      canvasId: newLibMeta.id,
      componentId: 'btn-pub',
      rev: 3,
      library: true,
    })

    const pubRows = await db.select().from(t.libraryComponents).where(eq(t.libraryComponents.canvasId, newLibMeta.id))
    expect(pubRows).toHaveLength(1)
    expect(pubRows[0]!.template).not.toContain(sharedPng.id)

    await expect(
      importDoopArchive(exported!.zip, stranger, { workspaceId: newWs!.id, mergeWorkspace: true }),
    ).rejects.toThrow(ArchiveAccessError)
  })

  it('rejects corrupt archives and path-traversal entries', async () => {
    await expect(importDoopArchive(Buffer.from('not-a-zip'), owner)).rejects.toThrow(InputError)

    const badZip = new JSZip()
    badZip.file('../escape.txt', 'nope')
    badZip.file('manifest.json', '{}')
    const badBytes = await badZip.generateAsync({ type: 'nodebuffer' })
    await expect(importDoopArchive(badBytes, owner)).rejects.toThrow(/Unsafe entry path/)
  })

  it('preserves restricted folder access and grants the importing member edit rights on merge', async () => {
    const srcOwner = { id: 'priv-src-owner', name: 'Src Owner' }
    const destOwner = { id: 'priv-dest-owner', name: 'Dest Owner' }
    const importer = { id: 'priv-importer', name: 'Priv Importer' }
    const otherMember = { id: 'priv-other', name: 'Other Member' }

    const srcWs = await createImportedWorkspace(srcOwner.id, {
      name: 'Private Source',
      libraryPublish: 'everyone',
      linkSharing: 'allowed',
      frameStatuses: null,
      approvals: 'editors',
      personalCanvases: 'allowed',
    })
    const topSecret = await createFolder(srcWs.id, 'Secret', null, srcOwner.id)
    if (topSecret === 'too_deep') throw new Error('unexpected depth')
    await setFolderAccess(topSecret, 'none')
    const nestedSecret = await createFolder(srcWs.id, 'Specs', topSecret.id, srcOwner.id)
    if (nestedSecret === 'too_deep') throw new Error('unexpected depth')

    const secretCanvas: Canvas = {
      id: 'priv-canvas-1',
      name: 'Confidential Flow',
      ownerId: srcOwner.id,
      workspaceId: srcWs.id,
      folderId: nestedSecret.id,
      createdAt: 10,
      updatedAt: 20,
      frames: [
        {
          id: 'priv-f1',
          canvasId: 'priv-canvas-1',
          name: 'Main',
          x: 0,
          y: 0,
          width: 400,
          height: 300,
          html: '<div>Secret</div>',
          createdAt: 10,
          updatedAt: 20,
          updatedBy: srcOwner.name,
        },
      ],
    }
    await persist.saveCanvasCopy(secretCanvas, new Map())
    store.add(secretCanvas)

    const exported = await exportWorkspaceArchive(srcWs.id, srcOwner.id)
    expect(exported).toBeDefined()

    const destWs = await createImportedWorkspace(destOwner.id, {
      name: 'Dest WS',
      libraryPublish: 'everyone',
      linkSharing: 'allowed',
      frameStatuses: null,
      approvals: 'editors',
      personalCanvases: 'allowed',
    })
    await addMember(destWs.id, importer.id, 'member', destOwner.id)
    await addMember(destWs.id, otherMember.id, 'member', destOwner.id)

    const imported = await importDoopArchive(exported!.zip, importer, {
      workspaceId: destWs.id,
      mergeWorkspace: true,
    })
    expect(imported.foldersCreated).toBe(2)

    const destFolders = await foldersIn([destWs.id])
    const restoredTop = destFolders.find((f) => f.name === 'Secret')!
    const restoredNested = destFolders.find((f) => f.name === 'Specs')!
    expect(restoredTop.access).toBe('none')
    expect(restoredNested.parentId).toBe(restoredTop.id)

    const restoredCanvas = store.getCanvas(imported.canvases[0]!.id)!
    expect(await canvasRole(importer.id, restoredCanvas)).toBe('edit')
    expect(await canvasRole(otherMember.id, restoredCanvas)).toBeNull()
  })

  it('skips workspace library publication when a member merges into an admins-only workspace', async () => {
    const srcOwner = { id: 'libpol-src-owner', name: 'Src Owner' }
    const destOwner = { id: 'libpol-dest-owner', name: 'Dest Owner' }
    const member = { id: 'libpol-member', name: 'Member' }

    const srcWs = await createImportedWorkspace(srcOwner.id, {
      name: 'Lib Policy Source',
      libraryPublish: 'everyone',
      linkSharing: 'allowed',
      frameStatuses: null,
      approvals: 'editors',
      personalCanvases: 'allowed',
    })
    const libCanvas: Canvas = {
      id: 'libpol-src-lib',
      name: 'Lib Src',
      ownerId: srcOwner.id,
      workspaceId: srcWs.id,
      createdAt: 10,
      updatedAt: 20,
      frames: [],
    }
    const consumerCanvas: Canvas = {
      id: 'libpol-src-app',
      name: 'App Src',
      ownerId: srcOwner.id,
      workspaceId: srcWs.id,
      createdAt: 11,
      updatedAt: 21,
      components: [
        {
          id: 'cmp-local',
          name: 'Chip',
          description: 'Library chip',
          template: '<span>Chip</span>',
          css: '',
          rawCss: '',
          head: [],
          props: [],
          slots: [],
          rev: 1,
          mainFrameId: null,
          source: { canvasId: libCanvas.id, componentId: 'chip-pub', rev: 1, library: true },
          history: [],
          createdAt: 11,
          updatedAt: 21,
          updatedBy: srcOwner.name,
        },
      ],
      frames: [],
    }
    await persist.saveCanvasCopy(libCanvas, new Map())
    await persist.saveCanvasCopy(consumerCanvas, new Map())
    store.add(libCanvas)
    store.add(consumerCanvas)
    await db.insert(t.libraryComponents).values({
      canvasId: libCanvas.id,
      id: 'chip-pub',
      name: 'Chip',
      description: 'Published chip',
      template: '<span>Chip</span>',
      css: '',
      rawCss: '',
      head: [],
      props: [],
      slots: [],
      code: null,
      nested: null,
      rev: 1,
      publishedAt: 25,
      publishedBy: srcOwner.name,
    })

    const exported = await exportWorkspaceArchive(srcWs.id, srcOwner.id)
    expect(exported).toBeDefined()

    const destWs = await createImportedWorkspace(destOwner.id, {
      name: 'Admins Only Libs',
      libraryPublish: 'admins',
      linkSharing: 'allowed',
      frameStatuses: null,
      approvals: 'editors',
      personalCanvases: 'allowed',
    })
    await addMember(destWs.id, member.id, 'member', destOwner.id)

    const imported = await importDoopArchive(exported!.zip, member, {
      workspaceId: destWs.id,
      mergeWorkspace: true,
    })
    expect(imported.warnings.some((w) => /only workspace admins may publish libraries/i.test(w))).toBe(true)

    const newLibId = imported.canvases.find((c) => c.name === 'Lib Src')!.id
    const newAppId = imported.canvases.find((c) => c.name === 'App Src')!.id
    const rows = await db.select().from(t.libraryComponents).where(eq(t.libraryComponents.canvasId, newLibId))
    expect(rows).toHaveLength(0)
    expect(publishedOn(newLibId)).toEqual([])
    expect(store.getCanvas(newAppId)?.components?.[0]?.source).toBeUndefined()
  })

  it('enforces personalCanvases: off placement for single-canvas imports', async () => {
    const srcCanvas: Canvas = {
      id: 'home-src-canvas',
      name: 'Home Rule Canvas',
      ownerId: owner.id,
      createdAt: 10,
      updatedAt: 20,
      frames: [
        {
          id: 'home-f1',
          canvasId: 'home-src-canvas',
          name: 'One',
          x: 0,
          y: 0,
          width: 320,
          height: 240,
          html: '<div>One</div>',
          createdAt: 10,
          updatedAt: 20,
          updatedBy: owner.name,
        },
      ],
    }
    await persist.saveCanvasCopy(srcCanvas, new Map())
    store.add(srcCanvas)
    const exported = await exportCanvasArchive(srcCanvas.id)
    expect(exported).toBeDefined()

    const singleUser = { id: 'home-single-user', name: 'Single Home' }
    const requiredWs = await createImportedWorkspace(singleUser.id, {
      name: 'Required WS',
      libraryPublish: 'everyone',
      linkSharing: 'allowed',
      frameStatuses: null,
      approvals: 'editors',
      personalCanvases: 'off',
    })

    const imported = await importDoopArchive(exported!.zip, singleUser)
    expect(store.getCanvas(imported.canvases[0]!.id)?.workspaceId).toBe(requiredWs.id)

    const ambigUser = { id: 'home-ambig-user', name: 'Ambig Home' }
    await createImportedWorkspace(ambigUser.id, {
      name: 'Required WS A',
      libraryPublish: 'everyone',
      linkSharing: 'allowed',
      frameStatuses: null,
      approvals: 'editors',
      personalCanvases: 'off',
    })
    await createImportedWorkspace(ambigUser.id, {
      name: 'Required WS B',
      libraryPublish: 'everyone',
      linkSharing: 'allowed',
      frameStatuses: null,
      approvals: 'editors',
      personalCanvases: 'off',
    })
    const before = await db.select({ id: t.canvases.id }).from(t.canvases).where(eq(t.canvases.ownerId, ambigUser.id))
    await expect(importDoopArchive(exported!.zip, ambigUser)).rejects.toThrow(InputError)
    const after = await db.select({ id: t.canvases.id }).from(t.canvases).where(eq(t.canvases.ownerId, ambigUser.id))
    expect(after).toEqual(before)
  })

  it('rewrites mutually referencing CSS stylesheets using pre-allocated ids', async () => {
    const png = await storeAsset(
      PNG_1X1,
      { mime: 'image/png', ext: 'png' },
      { ownerId: owner.id, uploadedBy: owner.name },
    )
    const cssAId = 'css-cycle-a'
    const cssBId = 'css-cycle-b'
    await storeAsset(
      Buffer.from(`@import url("https://old.example.com/a/${cssBId}.css"); .a{background:url(/a/${png.id}.png)}`),
      { mime: 'text/css', ext: 'css' },
      { id: cssAId, ownerId: owner.id, uploadedBy: owner.name },
    )
    await storeAsset(
      Buffer.from(`@import url("/a/${cssAId}.css"); .b{background:url(/a/${png.id}.png)}`),
      { mime: 'text/css', ext: 'css' },
      { id: cssBId, ownerId: owner.id, uploadedBy: owner.name },
    )
    const canvas: Canvas = {
      id: 'css-cycle-canvas',
      name: 'Cycle CSS',
      ownerId: owner.id,
      createdAt: 10,
      updatedAt: 20,
      frames: [
        {
          id: 'css-cycle-f1',
          canvasId: 'css-cycle-canvas',
          name: 'Styled',
          x: 0,
          y: 0,
          width: 400,
          height: 300,
          html: `<head><link rel="stylesheet" href="/a/${cssAId}.css"></head><body><div class="a b"></div></body>`,
          createdAt: 10,
          updatedAt: 20,
          updatedBy: owner.name,
        },
      ],
    }
    await persist.saveCanvasCopy(canvas, new Map())
    store.add(canvas)

    const exported = await exportCanvasArchive(canvas.id)
    const imported = await importDoopArchive(exported!.zip, { id: 'css-importer', name: 'CSS Importer' })
    const restored = store.getCanvas(imported.canvases[0]!.id)!
    const newAMatch = /\/a\/([A-Za-z0-9_-]+)\.css/.exec(restored.frames[0]!.html)
    expect(newAMatch).toBeTruthy()
    const newAId = newAMatch![1]!
    expect(newAId).not.toBe(cssAId)

    const newABody = objects.get(`${newAId}.css`)?.buf.toString('utf8') ?? ''
    const newBMatch = /\/a\/([A-Za-z0-9_-]+)\.css/.exec(newABody)
    expect(newBMatch).toBeTruthy()
    const newBId = newBMatch![1]!
    expect(newBId).not.toBe(cssBId)
    expect(newABody).not.toContain('old.example.com')
    expect(newABody).not.toContain(cssBId)
    expect(newABody).not.toContain(png.id)

    const newBBody = objects.get(`${newBId}.css`)?.buf.toString('utf8') ?? ''
    expect(newBBody).toContain(`/a/${newAId}.css`)
    expect(newBBody).not.toContain(cssAId)
    expect(newBBody).not.toContain(png.id)
  })

  it('hydrates in-memory library publications immediately after workspace import', async () => {
    const srcOwner = { id: 'pubmem-owner', name: 'PubMem Owner' }
    const srcWs = await createImportedWorkspace(srcOwner.id, {
      name: 'PubMem WS',
      libraryPublish: 'everyone',
      linkSharing: 'allowed',
      frameStatuses: null,
      approvals: 'editors',
      personalCanvases: 'allowed',
    })
    const icon = await storeAsset(
      PNG_1X1,
      { mime: 'image/png', ext: 'png' },
      { ownerId: srcOwner.id, uploadedBy: srcOwner.name },
    )
    const libCanvas: Canvas = {
      id: 'pubmem-lib',
      name: 'Mem Lib',
      ownerId: srcOwner.id,
      workspaceId: srcWs.id,
      createdAt: 10,
      updatedAt: 20,
      frames: [],
    }
    await persist.saveCanvasCopy(libCanvas, new Map())
    store.add(libCanvas)
    await db.insert(t.libraryComponents).values({
      canvasId: libCanvas.id,
      id: 'badge-pub',
      name: 'Badge',
      description: 'Published badge',
      template: `<img src="/a/${icon.id}.png">`,
      css: '',
      rawCss: '',
      head: [],
      props: [],
      slots: [],
      code: null,
      nested: null,
      rev: 2,
      publishedAt: 30,
      publishedBy: srcOwner.name,
    })

    const exported = await exportWorkspaceArchive(srcWs.id, srcOwner.id)
    const imported = await importDoopArchive(exported!.zip, { id: 'pubmem-importer', name: 'PubMem Importer' })
    const newLibId = imported.canvases[0]!.id
    const memEntries = publishedOn(newLibId)
    expect(memEntries).toHaveLength(1)
    expect(memEntries[0]!.id).toBe('badge-pub')
    expect(memEntries[0]!.canvasId).toBe(newLibId)
    expect(memEntries[0]!.template).not.toContain(icon.id)
    expect(memEntries[0]!.template).toMatch(/\/a\/[A-Za-z0-9_-]+\.png/)
  })

  it('rejects archives with missing frame or version entries before creating any workspace, folder, asset, or canvas', async () => {
    const srcOwner = { id: 'atomic-src-owner', name: 'Atomic Src' }
    const importer = { id: 'atomic-importer', name: 'Atomic Importer' }
    const srcWs = await createImportedWorkspace(srcOwner.id, {
      name: 'Atomic WS',
      libraryPublish: 'everyone',
      linkSharing: 'allowed',
      frameStatuses: null,
      approvals: 'editors',
      personalCanvases: 'allowed',
    })
    const folder = await createFolder(srcWs.id, 'Atomic Folder', null, srcOwner.id)
    if (folder === 'too_deep') throw new Error('unexpected depth')
    const png = await storeAsset(
      PNG_1X1,
      { mime: 'image/png', ext: 'png' },
      { ownerId: srcOwner.id, uploadedBy: srcOwner.name },
    )
    const c1: Canvas = {
      id: 'atomic-c1',
      name: 'First',
      ownerId: srcOwner.id,
      workspaceId: srcWs.id,
      folderId: folder.id,
      createdAt: 10,
      updatedAt: 20,
      frames: [
        {
          id: 'atomic-f1',
          canvasId: 'atomic-c1',
          name: 'F1',
          x: 0,
          y: 0,
          width: 300,
          height: 200,
          html: `<img src="/a/${png.id}.png">`,
          createdAt: 10,
          updatedAt: 20,
          updatedBy: srcOwner.name,
        },
      ],
    }
    const c2: Canvas = {
      id: 'atomic-c2',
      name: 'Second',
      ownerId: srcOwner.id,
      workspaceId: srcWs.id,
      createdAt: 11,
      updatedAt: 21,
      frames: [
        {
          id: 'atomic-f2',
          canvasId: 'atomic-c2',
          name: 'F2',
          x: 0,
          y: 0,
          width: 300,
          height: 200,
          html: '<div>Second</div>',
          createdAt: 11,
          updatedAt: 21,
          updatedBy: srcOwner.name,
        },
      ],
    }
    await persist.saveCanvasCopy(c1, new Map())
    await persist.saveCanvasCopy(c2, new Map())
    store.add(c1)
    store.add(c2)
    await db.insert(t.frameVersions).values({
      id: 'atomic-v1',
      frameId: 'atomic-f2',
      canvasId: 'atomic-c2',
      html: '<div>Old Second</div>',
      width: 300,
      height: 200,
      savedAt: 15,
      savedBy: srcOwner.name,
    })

    const exported = await exportWorkspaceArchive(srcWs.id, srcOwner.id)
    expect(exported).toBeDefined()

    const beforeWs = await db.select({ id: t.workspaces.id }).from(t.workspaces)
    const beforeFolders = await db.select({ id: t.folders.id }).from(t.folders)
    const beforeCanvases = await db.select({ id: t.canvases.id }).from(t.canvases)
    const beforeAssets = await db.select({ id: t.assets.id }).from(t.assets)
    const beforeObjects = [...objects.keys()]

    const missingFrameZip = await JSZip.loadAsync(exported!.zip)
    const manifestFrame = parseArchiveManifest(JSON.parse(await missingFrameZip.file('manifest.json')!.async('string')))
    const missingFramePath = manifestFrame.canvases.find((c) => c.id === 'atomic-c2')!.frames[0]!.htmlPath
    missingFrameZip.remove(missingFramePath)
    const missingFrameBytes = await missingFrameZip.generateAsync({ type: 'nodebuffer' })
    await expect(importDoopArchive(missingFrameBytes, importer)).rejects.toThrow(InputError)

    const missingVersionZip = await JSZip.loadAsync(exported!.zip)
    const manifestVer = parseArchiveManifest(JSON.parse(await missingVersionZip.file('manifest.json')!.async('string')))
    const missingVerPath = manifestVer.canvases.find((c) => c.id === 'atomic-c2')!.frameVersions![0]!.htmlPath
    missingVersionZip.remove(missingVerPath)
    const missingVerBytes = await missingVersionZip.generateAsync({ type: 'nodebuffer' })
    await expect(importDoopArchive(missingVerBytes, importer)).rejects.toThrow(InputError)

    expect(await db.select({ id: t.workspaces.id }).from(t.workspaces)).toEqual(beforeWs)
    expect(await db.select({ id: t.folders.id }).from(t.folders)).toEqual(beforeFolders)
    expect(await db.select({ id: t.canvases.id }).from(t.canvases)).toEqual(beforeCanvases)
    expect(await db.select({ id: t.assets.id }).from(t.assets)).toEqual(beforeAssets)
    expect([...objects.keys()]).toEqual(beforeObjects)
  })

  it('imports stored frames with components when viewAssetsThrough(composedHtml) is active', async () => {
    const cssPng = await storeAsset(
      PNG_1X1,
      { mime: 'image/png', ext: 'png' },
      { ownerId: owner.id, uploadedBy: owner.name },
    )
    const srcCanvasId = 'stored-src-canvas'
    const srcFrameId = 'stored-src-frame'
    const frameHtml = `<i ${DOOP_ATTR.instance}="cmp-stored"></i>`
    const frame: Frame = {
      id: srcFrameId,
      canvasId: srcCanvasId,
      name: 'Stored Frame',
      x: 0,
      y: 0,
      width: 640,
      height: 480,
      html: '',
      createdAt: 10,
      updatedAt: 20,
      updatedBy: owner.name,
    }
    unloadHtml(frame)
    const canvas: Canvas = {
      id: srcCanvasId,
      name: 'Stored Component Canvas',
      ownerId: owner.id,
      createdAt: 10,
      updatedAt: 20,
      components: [
        {
          id: 'cmp-stored',
          name: 'Styled Box',
          description: 'Uses CSS asset only',
          template: '<div class="bg"></div>',
          css: `.bg{background:url(/a/${cssPng.id}.png)}`,
          rawCss: `.bg{background:url(/a/${cssPng.id}.png)}`,
          head: [],
          props: [],
          slots: [],
          rev: 1,
          mainFrameId: null,
          history: [],
          createdAt: 10,
          updatedAt: 20,
          updatedBy: owner.name,
        },
      ],
      frames: [frame],
    }

    await persist.saveCanvasCopy(canvas, new Map([[srcFrameId, { html: frameHtml, assets: new Set([cssPng.id]) }]]))
    store.add(canvas)

    const exported = await exportCanvasArchive(srcCanvasId)
    expect(exported).toBeDefined()
    const zip = await JSZip.loadAsync(exported!.zip)
    const manifest = parseArchiveManifest(JSON.parse(await zip.file('manifest.json')!.async('string')))
    expect(manifest.canvases[0]!.frames[0]!.stored).toBe(true)

    try {
      persist.viewAssetsThrough(composedHtml)
      const imported = await importDoopArchive(exported!.zip, { id: 'stored-importer', name: 'Stored Importer' })
      expect(imported.canvases).toHaveLength(1)
      const newCanvas = store.getCanvas(imported.canvases[0]!.id)!
      const newFrameId = newCanvas.frames[0]!.id
      const remappedMatch = /\/a\/([A-Za-z0-9_-]+)\.png/.exec(newCanvas.components?.[0]?.css ?? '')
      expect(remappedMatch).toBeTruthy()
      const remappedId = remappedMatch![1]!
      expect(remappedId).not.toBe(cssPng.id)

      const refs = await db.select().from(t.assetRefs).where(eq(t.assetRefs.frameId, newFrameId))
      expect(refs.map((row) => row.assetId)).toContain(remappedId)
    } finally {
      persist.viewAssetsThrough((_id, html) => html)
    }
  })

  it('rolls back created canvases and folders when persistence fails mid-import', async () => {
    const srcOwner = { id: 'rb-src-owner', name: 'RB Src' }
    const destOwner = { id: 'rb-dest-owner', name: 'RB Dest' }

    const srcWs = await createImportedWorkspace(srcOwner.id, {
      name: 'Rollback Source',
      libraryPublish: 'everyone',
      linkSharing: 'allowed',
      frameStatuses: null,
      approvals: 'editors',
      personalCanvases: 'allowed',
    })
    const parent = await createFolder(srcWs.id, 'RB Parent', null, srcOwner.id)
    if (parent === 'too_deep') throw new Error('unexpected depth')
    const child = await createFolder(srcWs.id, 'RB Child', parent.id, srcOwner.id)
    if (child === 'too_deep') throw new Error('unexpected depth')

    const c1: Canvas = {
      id: 'rb-src-c1',
      name: 'RB First',
      ownerId: srcOwner.id,
      workspaceId: srcWs.id,
      folderId: parent.id,
      createdAt: 10,
      updatedAt: 20,
      frames: [
        {
          id: 'rb-src-f1',
          canvasId: 'rb-src-c1',
          name: 'F1',
          x: 0,
          y: 0,
          width: 300,
          height: 200,
          html: '<div>First</div>',
          createdAt: 10,
          updatedAt: 20,
          updatedBy: srcOwner.name,
        },
      ],
    }
    const c2: Canvas = {
      id: 'rb-src-c2',
      name: 'RB Second',
      ownerId: srcOwner.id,
      workspaceId: srcWs.id,
      folderId: child.id,
      createdAt: 11,
      updatedAt: 21,
      frames: [
        {
          id: 'rb-src-f2',
          canvasId: 'rb-src-c2',
          name: 'F2',
          x: 0,
          y: 0,
          width: 300,
          height: 200,
          html: '<div>Second</div>',
          createdAt: 11,
          updatedAt: 21,
          updatedBy: srcOwner.name,
        },
      ],
    }
    await persist.saveCanvasCopy(c1, new Map())
    await persist.saveCanvasCopy(c2, new Map())
    store.add(c1)
    store.add(c2)
    await db.insert(t.decisions).values({
      id: 'rb-dec-1',
      canvasId: c2.id,
      text: 'Trigger failure on second canvas',
      source: 'chat',
      frameId: 'rb-src-f2',
      fromName: srcOwner.name,
      at: 30,
    })

    const exported = await exportWorkspaceArchive(srcWs.id, srcOwner.id)
    expect(exported).toBeDefined()

    const destWs = await createImportedWorkspace(destOwner.id, {
      name: 'Rollback Dest',
      libraryPublish: 'everyone',
      linkSharing: 'allowed',
      frameStatuses: null,
      approvals: 'editors',
      personalCanvases: 'allowed',
    })
    const existingFolder = await createFolder(destWs.id, 'Keep Folder', null, destOwner.id)
    if (existingFolder === 'too_deep') throw new Error('unexpected depth')
    const existingCanvas: Canvas = {
      id: 'rb-keep-c1',
      name: 'Keep Canvas',
      ownerId: destOwner.id,
      workspaceId: destWs.id,
      folderId: existingFolder.id,
      createdAt: 10,
      updatedAt: 20,
      frames: [],
    }
    await persist.saveCanvasCopy(existingCanvas, new Map())
    store.add(existingCanvas)

    const beforeCanvases = await db
      .select({ id: t.canvases.id })
      .from(t.canvases)
      .where(eq(t.canvases.workspaceId, destWs.id))
    const beforeFolders = await db
      .select({ id: t.folders.id })
      .from(t.folders)
      .where(eq(t.folders.workspaceId, destWs.id))
    const beforeDecisions = await db.select({ id: t.decisions.id }).from(t.decisions)

    const origInsert = db.insert.bind(db)
    const insertSpy = vi.spyOn(db, 'insert').mockImplementation((table: Parameters<typeof db.insert>[0]) => {
      if (table === t.decisions) throw new Error('simulated decision write failure')
      return origInsert(table)
    })
    try {
      await expect(
        importDoopArchive(exported!.zip, destOwner, { workspaceId: destWs.id, mergeWorkspace: true }),
      ).rejects.toThrow('simulated decision write failure')
    } finally {
      insertSpy.mockRestore()
    }

    expect(
      await db.select({ id: t.canvases.id }).from(t.canvases).where(eq(t.canvases.workspaceId, destWs.id)),
    ).toEqual(beforeCanvases)
    expect(await db.select({ id: t.folders.id }).from(t.folders).where(eq(t.folders.workspaceId, destWs.id))).toEqual(
      beforeFolders,
    )
    expect(await db.select({ id: t.decisions.id }).from(t.decisions)).toEqual(beforeDecisions)
    const liveDestCanvases = [...store.canvases.values()].filter((c) => c.workspaceId === destWs.id).map((c) => c.id)
    expect(liveDestCanvases).toEqual([existingCanvas.id])
  })
})

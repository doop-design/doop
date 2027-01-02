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
const { createFolder, foldersIn } = await import('../server/workspaces/folders.ts')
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
})

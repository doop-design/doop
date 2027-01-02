// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Frame, WireCanvas } from '../shared/types'
import { useCanvasVisit } from '../src/components/canvas/useCanvasVisit'
import { api } from '../src/lib/api'
import { MAX_CACHED_CANVASES, clearCanvasCache, getCachedCanvas, setCanvasCacheScope } from '../src/lib/canvasCache'
import { clearCanvasFonts, evictCanvasFonts, loadCanvasFonts, useCanvasFonts } from '../src/lib/customFonts'
import { closeAllTabs, closeOtherTabs, closeTab, ensureTab, pruneTabs, useTabs } from '../src/lib/desktop'
import { editorSession } from '../src/lib/editorSession'
import { useStore } from '../src/lib/store'
import { disconnect } from '../src/lib/ws'

vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))
vi.mock('../src/lib/shell', () => ({ isDesktopShell: () => true }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

class FakeWebSocket {
  static OPEN = 1
  static instances: FakeWebSocket[] = []
  readyState = FakeWebSocket.OPEN
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: ((ev: { code: number }) => void) | null = null
  url: string
  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }
  send(data: string) {
    this.sent.push(data)
  }
  close() {
    this.readyState = 3
  }
  emitOpen() {
    this.onopen?.()
  }
  emitMessage(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) })
  }
  emitClose(code: number) {
    this.readyState = 3
    this.onclose?.({ code })
  }
}

function makeFrame(canvasId: string, id: string, overrides: Partial<Frame> = {}): Frame {
  return {
    id,
    canvasId,
    name: `Frame ${id}`,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    html: `<p>${id}</p>`,
    createdAt: 1,
    updatedAt: 10,
    updatedBy: 'Ada',
    ...overrides,
  }
}

function makeCanvas(id: string, frames: Frame[], overrides: Partial<WireCanvas> = {}): WireCanvas {
  return {
    id,
    name: `Canvas ${id}`,
    frames,
    pages: [{ id: 'p1', name: 'Page 1' }],
    createdAt: 1,
    updatedAt: 10,
    ...overrides,
  }
}

function Visit({ canvasId, userId = 'u1', guest = false }: { canvasId: string; userId?: string; guest?: boolean }) {
  const { loaded } = useCanvasVisit({ canvasId, userId, guest })
  return <div data-loaded={String(loaded)} />
}

let root: ReturnType<typeof createRoot>
let container: HTMLDivElement

beforeEach(() => {
  FakeWebSocket.instances = []
  vi.stubGlobal('WebSocket', FakeWebSocket)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ version: 1, views: [] })),
  )
  vi.spyOn(api, 'canvasFonts').mockResolvedValue([])
  clearCanvasCache()
  clearCanvasFonts()
  useTabs.setState({ tabs: [] })
  useStore.getState().setCanvas(null)
  useStore.setState({ canvasNotFound: false, signInRequired: false, connected: false })
  history.replaceState(null, '', '/c/a')
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  disconnect()
  clearCanvasCache()
  clearCanvasFonts()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('canvas tab cache', () => {
  it('restores canvas state, selection, tool, references and undo history synchronously on revisit', async () => {
    await act(async () => root.render(<Visit key="a" canvasId="a" />))
    const frameA = makeFrame('a', 'f1', { html: '<p>Saved A</p>', updatedAt: 10 })
    useStore.getState().setCanvas(makeCanvas('a', [frameA]), ['p1'])
    useStore.setState({ selectedId: 'f1', selectedIds: ['f1'], tool: 'hand' })
    editorSession().references.set('f1', { text: '<p>ref</p>', tokens: [] } as never)
    editorSession().history.undo.push({ type: 'update' } as never)

    await act(async () => root.render(<Visit key="b" canvasId="b" />))
    expect(useStore.getState().canvas).toBeNull()
    expect(getCachedCanvas('a', 'u1')?.canvas.id).toBe('a')

    await act(async () => root.render(<Visit key="a" canvasId="a" />))
    expect(container.querySelector('[data-loaded="true"]')).not.toBeNull()
    expect(useStore.getState().canvas?.id).toBe('a')
    expect(useStore.getState().canvas?.frames[0]?.html).toBe('<p>Saved A</p>')
    expect(useStore.getState().selectedId).toBe('f1')
    expect(useStore.getState().tool).toBe('hand')
    expect(editorSession().references.has('f1')).toBe(true)
    expect(editorSession().history.undo).toHaveLength(1)
  })

  it('skips refetching unchanged frames on frame-views rejoin and fetches only changed or new frames', async () => {
    await act(async () => root.render(<Visit key="a" canvasId="a" />))
    const f1 = makeFrame('a', 'f1', { html: '<p>Unchanged</p>', updatedAt: 10, rendered: 1 })
    const f2 = makeFrame('a', 'f2', { html: '<p>Old</p>', updatedAt: 10, rendered: 1 })
    useStore.getState().setCanvas(makeCanvas('a', [f1, f2]), ['p1'])

    await act(async () => root.render(<Visit key="b" canvasId="b" />))
    await act(async () => root.render(<Visit key="a" canvasId="a" />))

    const ws = FakeWebSocket.instances.at(-1)!
    ws.emitOpen()
    const { html: _h1, ...meta1 } = f1
    const { html: _h2, ...meta2 } = { ...f2, updatedAt: 11 }
    const { html: _h3, ...meta3 } = makeFrame('a', 'f3', { updatedAt: 12 })

    await act(async () => {
      ws.emitMessage({
        type: 'init',
        serverBuild: 'dev',
        frameViews: { mode: 'source', version: 1 },
        canvas: makeCanvas('a', [meta1 as Frame, meta2 as Frame, meta3 as Frame]),
        presences: [],
        tasks: [],
        comments: [],
        decisions: [],
      })
    })

    const state = useStore.getState()
    expect(state.pendingFrames).toEqual({ f2: true, f3: true })
    expect(state.canvas?.frames.find((f) => f.id === 'f1')?.html).toBe('<p>Unchanged</p>')
  })

  it('marks frames using a changed component as pending on frame-views rejoin', async () => {
    await act(async () => root.render(<Visit key="a" canvasId="a" />))
    const f1 = makeFrame('a', 'f1', { html: '<div data-doop-comp="comp1"></div>', updatedAt: 10 })
    const f2 = makeFrame('a', 'f2', { html: '<p>Plain</p>', updatedAt: 10 })
    const compV1 = { id: 'comp1', name: 'Button', rev: 1, renderRev: 1, html: '<button />', props: {} } as never
    const compV2 = {
      id: 'comp1',
      name: 'Button',
      rev: 2,
      renderRev: 2,
      html: '<button>New</button>',
      props: {},
    } as never
    useStore.getState().setCanvas(makeCanvas('a', [f1, f2], { components: [compV1] }), ['p1'])

    await act(async () => root.render(<Visit key="b" canvasId="b" />))
    await act(async () => root.render(<Visit key="a" canvasId="a" />))

    const ws = FakeWebSocket.instances.at(-1)!
    ws.emitOpen()
    const { html: _h1, ...meta1 } = f1
    const { html: _h2, ...meta2 } = f2

    await act(async () => {
      ws.emitMessage({
        type: 'init',
        serverBuild: 'dev',
        frameViews: { mode: 'source', version: 1 },
        canvas: makeCanvas('a', [meta1 as Frame, meta2 as Frame], { components: [compV2] }),
        presences: [],
        tasks: [],
        comments: [],
        decisions: [],
      })
    })

    expect(useStore.getState().pendingFrames).toEqual({ f1: true })
  })

  it('evicts the least recently used canvas when exceeding the cache limit', async () => {
    const ids = Array.from({ length: MAX_CACHED_CANVASES + 2 }, (_, i) => `c${i}`)
    for (const id of ids) {
      await act(async () => root.render(<Visit key={id} canvasId={id} />))
      useStore.getState().setCanvas(makeCanvas(id, [makeFrame(id, `f-${id}`)]), ['p1'])
    }
    await act(async () => root.render(<Visit key="tail" canvasId="tail" />))

    expect(getCachedCanvas('c0', 'u1')).toBeUndefined()
    expect(getCachedCanvas('c1', 'u1')).toBeUndefined()
    expect(getCachedCanvas(`c${MAX_CACHED_CANVASES + 1}`, 'u1')?.canvas.id).toBe(`c${MAX_CACHED_CANVASES + 1}`)
  })

  it('evicts closed tabs and does not re-cache the active tab when closing it', async () => {
    ensureTab('a', 'Canvas a')
    ensureTab('b', 'Canvas b')
    ensureTab('c', 'Canvas c')

    await act(async () => root.render(<Visit key="a" canvasId="a" />))
    useStore.getState().setCanvas(makeCanvas('a', [makeFrame('a', 'f1')]), ['p1'])
    await act(async () => root.render(<Visit key="b" canvasId="b" />))
    useStore.getState().setCanvas(makeCanvas('b', [makeFrame('b', 'f2')]), ['p1'])
    await act(async () => root.render(<Visit key="c" canvasId="c" />))
    useStore.getState().setCanvas(makeCanvas('c', [makeFrame('c', 'f3')]), ['p1'])

    closeTab('c', '/c/c')
    await act(async () => root.render(<Visit key="b" canvasId="b" />))
    expect(getCachedCanvas('c', 'u1')).toBeUndefined()

    closeOtherTabs('b', '/c/b')
    expect(getCachedCanvas('a', 'u1')).toBeUndefined()

    useStore.getState().setCanvas(makeCanvas('b', [makeFrame('b', 'f2')]), ['p1'])
    closeAllTabs()
    await act(async () => root.unmount())
    expect(getCachedCanvas('b', 'u1')).toBeUndefined()
  })

  it('evicts pruned tabs and isolates caches across users and sign-out', async () => {
    ensureTab('a', 'Canvas a')
    ensureTab('b', 'Canvas b')
    await act(async () => root.render(<Visit key="a" canvasId="a" userId="u1" />))
    useStore.getState().setCanvas(makeCanvas('a', [makeFrame('a', 'f1')]), ['p1'])
    await act(async () => root.render(<Visit key="b" canvasId="b" userId="u1" />))
    useStore.getState().setCanvas(makeCanvas('b', [makeFrame('b', 'f2')]), ['p1'])
    await act(async () => root.render(<Visit key="c" canvasId="c" userId="u1" />))

    pruneTabs(new Set(['b']))
    expect(getCachedCanvas('a', 'u1')).toBeUndefined()
    expect(getCachedCanvas('b', 'u1')?.canvas.id).toBe('b')

    expect(getCachedCanvas('b', 'u2')).toBeUndefined()
    setCanvasCacheScope('u2')
    expect(getCachedCanvas('b', 'u1')).toBeUndefined()
  })

  it('evicts cached canvas and clears store on 4404 access/not-found close', async () => {
    await act(async () => root.render(<Visit key="a" canvasId="a" />))
    useStore.getState().setCanvas(makeCanvas('a', [makeFrame('a', 'f1')]), ['p1'])
    await act(async () => root.render(<Visit key="b" canvasId="b" />))
    await act(async () => root.render(<Visit key="a" canvasId="a" />))
    expect(useStore.getState().canvas?.id).toBe('a')

    const ws = FakeWebSocket.instances.at(-1)!
    await act(async () => ws.emitClose(4404))

    expect(useStore.getState().canvas).toBeNull()
    expect(useStore.getState().canvasNotFound).toBe(true)
    expect(getCachedCanvas('a', 'u1')).toBeUndefined()
  })

  it('evicts cached guest canvas and clears store on 4403 access error', async () => {
    await act(async () => root.render(<Visit key="a" canvasId="a" userId={undefined} guest />))
    useStore.getState().setCanvas(makeCanvas('a', [makeFrame('a', 'f1')]), ['p1'])
    await act(async () => root.render(<Visit key="b" canvasId="b" userId={undefined} guest />))
    await act(async () => root.render(<Visit key="a" canvasId="a" userId={undefined} guest />))
    expect(useStore.getState().canvas?.id).toBe('a')

    const ws = FakeWebSocket.instances.at(-1)!
    await act(async () => ws.emitClose(4403))

    expect(useStore.getState().canvas).toBeNull()
    expect(useStore.getState().signInRequired).toBe(true)
    expect(getCachedCanvas('a', 'guest')).toBeUndefined()
  })

  it('caches canvas font libraries across visits and refreshes on scope change or force', async () => {
    const fontsA = [{ id: 'font1', family: 'Inter Custom', weight: 400, style: 'normal', url: '/f1.woff2' }] as never
    const spy = vi.spyOn(api, 'canvasFonts').mockResolvedValue(fontsA)

    loadCanvasFonts('a', { scope: 'ws1' })
    await Promise.resolve()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(useCanvasFonts.getState().fonts).toEqual(fontsA)

    loadCanvasFonts('a', { scope: 'ws1' })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(useCanvasFonts.getState().fonts).toEqual(fontsA)

    loadCanvasFonts('a', { scope: 'ws1', force: true })
    await Promise.resolve()
    expect(spy).toHaveBeenCalledTimes(2)

    loadCanvasFonts('a', { scope: 'ws2' })
    await Promise.resolve()
    expect(spy).toHaveBeenCalledTimes(3)

    evictCanvasFonts('a')
    loadCanvasFonts('a', { scope: 'ws2' })
    await Promise.resolve()
    expect(spy).toHaveBeenCalledTimes(4)
  })
})

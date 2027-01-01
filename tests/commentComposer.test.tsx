// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { Canvas, ElementComment, Frame } from '../shared/types'
import type { FrameSession } from '../src/lib/frameSession'

vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))
vi.mock('../src/lib/auth', () => ({ authClient: { useSession: () => ({ data: { user: { id: 'me' } } }) } }))
vi.mock('../src/lib/frameBridge', () => ({ askFrameWindow: () => Promise.resolve({ hit: null }) }))

const { CanvasComments } = await import('../src/components/CanvasComments')
const { FrameComments } = await import('../src/components/frame/FrameComments')
const { PrototypeComments } = await import('../src/components/PrototypeComments')
const { CommentThreadLayer } = await import('../src/components/FrameLabelLayer')
const { api, ApiError } = await import('../src/lib/api')
const { useStore } = await import('../src/lib/store')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const FRAME = { id: 'f', canvasId: 'c', pageId: 'p', name: 'Hero', x: 0, y: 0, width: 400, height: 300, html: '' }
const session = {
  state: createStore(() => ({ boxes: {}, active: null, format: null })),
  watch: () => () => {},
} as unknown as FrameSession

/** Each place a comment is started: `Open` and `Away` are the clicks that open its box and leave it. */
function OnCanvas() {
  const [at, setAt] = useState(0)
  const composeAt = at ? { x: 5, y: 5, at, placement: { side: 'right' as const, shift: 0 } } : null
  return (
    <>
      <button onClick={() => setAt((n) => n + 1)}>Open</button>
      <button onClick={() => setAt(0)}>Away</button>
      <CanvasComments composeAt={composeAt} onComposeDone={() => setAt(0)} />
    </>
  )
}

function OnFrame() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <button onClick={() => setOpen(false)}>Away</button>
      <FrameComments
        frame={FRAME as Frame}
        session={session}
        openThread={null}
        composer={open ? { at: { x: 5, y: 5 }, hit: null } : null}
        editing={false}
        onComposed={() => setOpen(false)}
      />
    </>
  )
}

const iframeRef = { current: { contentWindow: window } as unknown as HTMLIFrameElement }
const onNotice = vi.fn()
function InPrototype() {
  const [layer, setLayer] = useState<HTMLElement | null>(null)
  const surface = () => document.querySelector<HTMLElement>('[data-proto-comment-surface]')!.click()
  return (
    <CommentThreadLayer value={layer}>
      <button onClick={surface}>Open</button>
      <button onClick={() => document.querySelector('[data-proto-composer]') && surface()}>Away</button>
      <div ref={setLayer} />
      <PrototypeComments
        frame={FRAME as Frame}
        iframeRef={iframeRef}
        scale={1}
        width={400}
        height={300}
        rendered={1}
        commenting
        onNotice={onNotice}
      />
    </CommentThreadLayer>
  )
}

let root: Root
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(document.getElementById('root')!)
  onNotice.mockClear()
  vi.spyOn(api, 'canvasPeople').mockResolvedValue([])
  useStore.setState({
    canvas: { id: 'c', pages: [{ id: 'p', name: 'Page' }], frames: [FRAME] } as unknown as Canvas,
    activePageId: 'p',
    comments: [],
    commentReplyDrafts: {},
    limitWall: false,
    notice: null,
  })
})
afterEach(() => {
  act(() => root.unmount())
  vi.restoreAllMocks()
})

const field = () => document.querySelector('textarea')
const press = (label: string) =>
  act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === label)!.click())
function type(text: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  act(() => {
    set.call(field()!, text)
    field()!.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const PLACES = [
  { place: 'the canvas', Place: OnCanvas, route: 'addCanvasComment' },
  { place: 'a frame', Place: OnFrame, route: 'addComment' },
  { place: 'a prototype', Place: InPrototype, route: 'addComment' },
] as const

describe.each(PLACES)('a comment on $place', ({ Place, route }) => {
  const sent = () => {
    const answers: { resolve: (posted: ElementComment) => void; reject: (reason: Error) => void }[] = []
    const send = vi
      .spyOn(api, route)
      .mockImplementation(() => new Promise<ElementComment>((resolve, reject) => answers.push({ resolve, reject })))
    const texts = () => send.mock.calls.map(([, body]) => body.text)
    const accept = (n: number) => act(async () => answers[n]!.resolve({} as ElementComment))
    const refuse = (n: number, error = 'try later') =>
      act(async () =>
        answers[n]!.reject(new ApiError(error === 'resident_limit' ? 403 : 500, JSON.stringify({ error }))),
      )
    return { texts, accept, refuse }
  }
  const start = async (text: string) => {
    await press('Open')
    type(text)
    await press('Post')
  }

  it('closes its box once the server has it', async () => {
    const server = sent()
    await act(async () => root.render(<Place />))
    await start('Bigger logo')
    await server.accept(0)
    expect(field()).toBeNull()
    await press('Open')
    expect(field()!.value).toBe('')
  })

  it('keeps the text in the box when the server refuses it, and posts it again', async () => {
    const server = sent()
    await act(async () => root.render(<Place />))
    await start('Bigger logo')
    await server.refuse(0)
    expect(field()?.value).toBe('Bigger logo')
    expect([useStore.getState().notice?.text, ...onNotice.mock.calls.flat()]).toContain('try later')
    await press('Post')
    await server.accept(1)
    expect(server.texts()).toEqual(['Bigger logo', 'Bigger logo'])
    expect(field()).toBeNull()
  })

  it('brings the text back in the next box when its own was left before the answer', async () => {
    const server = sent()
    await act(async () => root.render(<Place />))
    await start('Bigger logo')
    await press('Away')
    expect(field()).toBeNull()
    await server.refuse(0)
    await press('Open')
    expect(field()!.value).toBe('Bigger logo')
  })

  it('brings the text back after the wall for a used-up agent allowance', async () => {
    const server = sent()
    await act(async () => root.render(<Place />))
    await start('@doop bigger logo')
    await server.refuse(0, 'resident_limit')
    expect(useStore.getState().limitWall).toBe(true)
    if (field()) await press('Away')
    await press('Open')
    expect(field()!.value).toBe('@doop bigger logo')
  })

  it('leaves the next box alone when an earlier comment is answered', async () => {
    const server = sent()
    await act(async () => root.render(<Place />))
    await start('First')
    await press('Away')
    await press('Open')
    expect(field()!.value).toBe('')
    type('Second')
    await server.accept(0)
    expect(field()!.value).toBe('Second')
  })

  it('offers nobody to mention while the comment is on its way', async () => {
    vi.mocked(api.canvasPeople).mockResolvedValue([{ id: 'u1', name: 'Ada Lovelace' }])
    const server = sent()
    await act(async () => root.render(<Place />))
    await press('Open')
    type('Ask @ad')
    expect(document.querySelector('[role=option]')?.textContent).toContain('Ada Lovelace')
    await press('Post')
    expect(document.querySelector('[role=option]')).toBeNull()
    act(
      () => void field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })),
    )
    expect(field()!.value).toBe('Ask @ad')
    await server.refuse(0)
    expect(document.querySelector('[role=option]')?.textContent).toContain('Ada Lovelace')
  })

  it('forgets a text that was never posted', async () => {
    sent()
    await act(async () => root.render(<Place />))
    await press('Open')
    type('Never mind')
    await press('Away')
    await press('Open')
    expect(field()!.value).toBe('')
  })
})

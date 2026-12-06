// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Frame } from '../shared/types'
import { MAX_PDF_FRAMES } from '../shared/pdfLimits'
import { ExportModal } from '../src/components/ExportModal'
import { downloadFramesPdf } from '../src/lib/frameExport'

vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))
vi.mock('../src/lib/frameExport', () => ({ downloadFramesPdf: vi.fn(async () => {}) }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const base: Frame = {
  id: 'a',
  canvasId: 'canvas',
  name: 'Poster',
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  html: '',
  createdAt: 0,
  updatedAt: 0,
  updatedBy: 'me',
}
let container: HTMLDivElement
let root: Root
const onClose = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', async () => Response.json({ meta: { enabled: false, connected: false } }))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function open(frames: Frame[]): Promise<Element> {
  await act(async () => {
    root.render(<ExportModal frames={frames} initialSelection={[]} onClose={onClose} />)
  })
  return document.querySelector('[role="dialog"]')!
}

function checkboxes(dialog: Element): HTMLInputElement[] {
  return Array.from(dialog.querySelectorAll<HTMLInputElement>('[aria-label="Frames to export"] input[type="checkbox"]'))
}

async function click(el: Element | undefined) {
  await act(async () => {
    ;(el as HTMLElement).click()
  })
}

it('holds a PDF over the frame limit on the checklist until enough frames are unchecked', async () => {
  const many = Array.from({ length: MAX_PDF_FRAMES + 2 }, (_, i) => ({
    ...base,
    id: `f${i}`,
    name: `F${i}`,
    x: i * 200,
  }))
  const dialog = await open(many)
  expect(dialog.textContent).not.toContain('Send to Canva')
  const action = () =>
    Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.startsWith('Download PDF'))!
  expect(action().disabled).toBe(true)
  expect(dialog.textContent).toContain(`A PDF holds at most ${MAX_PDF_FRAMES} frames. Uncheck 2 frames to download.`)
  await click(checkboxes(dialog)[0])
  expect(dialog.textContent).toContain('Uncheck 1 frame to download.')
  await click(checkboxes(dialog)[1])
  expect(action().disabled).toBe(false)
  await click(action())
  expect(vi.mocked(downloadFramesPdf).mock.calls[0]?.[1]).toHaveLength(MAX_PDF_FRAMES)
  expect(onClose).toHaveBeenCalledOnce()
})

it('sends a same-size selection to Canva in reading order and links the resulting design', async () => {
  const requests = vi.fn(async (url: RequestInfo | URL) => {
    if (url === '/api/integrations')
      return Response.json({ meta: { enabled: false, connected: false }, canva: { configured: true, connected: true } })
    expect(url).toBe('/api/canvases/canvas/canva/export')
    return Response.json({ designId: 'DAEditable', editUrl: 'https://www.canva.com/design/DAEditable/edit' })
  })
  vi.stubGlobal('fetch', requests)
  try {
    const dialog = await open([
      { ...base, id: 'right', x: 200 },
      { ...base, id: 'left' },
    ])
    const send = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Send to Canva')
    expect(send).toBeDefined()
    await click(send)
    expect(requests).toHaveBeenCalledWith(
      '/api/canvases/canvas/canva/export',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ frameIds: ['left', 'right'] }),
      }),
    )
    expect(dialog.querySelector('a[target="_blank"]')?.getAttribute('href')).toBe(
      'https://www.canva.com/design/DAEditable/edit',
    )
    expect(onClose).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('blocks mixed frame sizes for Canva while leaving PDF available', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({ meta: { enabled: false, connected: false }, canva: { configured: true, connected: true } }),
  )
  try {
    const dialog = await open([base, { ...base, id: 'other', width: 250 }])
    const actions = Array.from(dialog.querySelectorAll('button'))
    expect(actions.find((b) => b.textContent === 'Send to Canva')?.disabled).toBe(true)
    expect(actions.find((b) => b.textContent?.startsWith('Download PDF'))?.disabled).toBe(false)
  } finally {
    vi.unstubAllGlobals()
  }
})

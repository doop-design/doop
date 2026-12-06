// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Modal } from '../src/components/ui/modal'
import { CanvaImportSection } from '../src/integrations/canva/CanvaImport'
import { useStore } from '../src/lib/store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => vi.unstubAllGlobals())

it('imports from a design link into the selected canvas page and selects the returned frame', async () => {
  const design = 'https://www.canva.com/design/DAEditable/edit'
  const request = vi.fn(async () => Response.json({ mode: 'editable', frames: [{ id: 'imported' }] }))
  vi.stubGlobal('fetch', request)
  const node = document.createElement('div')
  document.body.appendChild(node)
  const root = createRoot(node)
  const onDone = vi.fn()
  const previous = useStore.getState().activePageId
  useStore.setState({ activePageId: 'target-page' })
  try {
    await act(async () => {
      root.render(
        <Modal onClose={() => {}}>
          <CanvaImportSection
            canvasId="canvas"
            status={{ meta: { enabled: false, connected: false }, canva: { configured: true, connected: true } }}
            onDone={onDone}
            setReview={vi.fn()}
            onImporting={vi.fn()}
            onClose={vi.fn()}
            onBack={vi.fn()}
          />
        </Modal>,
      )
    })
    const dialog = document.querySelector('[role=dialog]')!
    const button = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!
    expect(button.disabled).toBe(true)
    const [input, pageInput] = Array.from(dialog.querySelectorAll('input'))
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      valueSetter.call(input, design)
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(button.disabled).toBe(false)
    async function setPages(value: string) {
      await act(async () => {
        valueSetter.call(pageInput, value)
        pageInput!.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    await setPages('1-100')
    await act(async () => button.click())
    expect(dialog.querySelector('[role="alert"]')).not.toBeNull()
    expect(request).not.toHaveBeenCalled()
    await setPages('4, 1-3, 3')
    await act(async () => button.click())
    expect(request).toHaveBeenCalledWith(
      '/api/canvases/canvas/canva/import',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ design, pageId: 'target-page', pages: [1, 2, 3, 4] }),
      }),
    )
    expect(onDone).toHaveBeenCalledWith(['imported'], 0)
  } finally {
    act(() => root.unmount())
    node.remove()
    useStore.setState({ activePageId: previous })
  }
})

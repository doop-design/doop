// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Frame } from '../shared/types'
import { Inspector } from '../src/components/Inspector'
import { TooltipProvider } from '../src/components/ui/tooltip'
import { api } from '../src/lib/api'
import { clearFrameContentSize, setFrameContentSize } from '../src/lib/frameContentSize'
import { clearHistory, undo } from '../src/lib/history'
import { useStore } from '../src/lib/store'

vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const baseFrame: Frame = {
  id: 'f1',
  canvasId: 'c1',
  name: 'Card',
  x: 100,
  y: 100,
  width: 400,
  height: 300,
  html: '<div style="height:600px">Card</div>',
  createdAt: 1,
  updatedAt: 10,
  updatedBy: 'Designer',
}

let root: Root
let container: HTMLDivElement

function Panel() {
  const current = useStore((s) => s.canvas?.frames[0])
  if (!current) return null
  return (
    <TooltipProvider>
      <Inspector frame={current} />
    </TooltipProvider>
  )
}

function stored() {
  return useStore.getState().canvas!.frames[0]
}

beforeEach(() => {
  clearHistory()
  clearFrameContentSize('f1')
  useStore.getState().setCanvas({ id: 'c1', name: 'Canvas', frames: [baseFrame], createdAt: 1, updatedAt: 10 })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<Panel />))
})

afterEach(() => {
  vi.restoreAllMocks()
  clearFrameContentSize('f1')
  act(() => root.unmount())
  container.remove()
})

it('shows Fixed/Hug controls and overflow callout actions calling POST /api/frames/:id/fit', async () => {
  expect(container.querySelector('[aria-label="Width sizing"]')).not.toBeNull()
  expect(container.querySelector('[aria-label="Height sizing"]')).not.toBeNull()
  expect(container.querySelector('[data-testid="frame-overflow-callout"]')).toBeNull()

  act(() => {
    setFrameContentSize('f1', { width: 400, height: 620, overflowsX: false, overflowsY: true })
  })

  const callout = container.querySelector('[data-testid="frame-overflow-callout"]')
  expect(callout).not.toBeNull()
  const fitSpy = vi.spyOn(api, 'fitFrame').mockResolvedValue({
    frame: { ...baseFrame, height: 620, heightMode: 'hug', updatedAt: 11 },
  })
  const buttons = Array.from(callout!.querySelectorAll('button'))
  const hugButton = buttons.find((b) => b.textContent?.includes('Hug'))!
  expect(hugButton).toBeTruthy()

  await act(async () => {
    hugButton.click()
  })

  expect(fitSpy).toHaveBeenCalledWith('f1', 'height', { setMode: true })
  expect(stored().height).toBe(620)
  expect(stored().heightMode).toBe('hug')
  expect(container.querySelector('[data-testid="frame-overflow-callout"]')).toBeNull()

  const updateSpy = vi.spyOn(api, 'updateFrame').mockResolvedValue({ ...stored(), height: 500, updatedAt: 12 })
  const heightInput = container.querySelector<HTMLInputElement>('input[aria-label="Height"]')!
  await act(async () => {
    heightInput.focus()
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(heightInput, '500')
    heightInput.dispatchEvent(new Event('input', { bubbles: true }))
    heightInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    heightInput.blur()
  })

  expect(updateSpy).toHaveBeenCalledWith('f1', { height: 500, heightMode: 'fixed' })
  expect(stored().height).toBe(500)
  expect(stored().heightMode).toBeUndefined()

  await act(async () => {
    await undo()
  })
  expect(stored().height).toBe(620)
  expect(stored().heightMode).toBe('hug')
})

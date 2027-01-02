// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Frame } from '../shared/types'
import { Inspector } from '../src/components/Inspector'
import { TooltipProvider } from '../src/components/ui/tooltip'
import { useFrameDrag } from '../src/components/frame/useFrameDrag'
import { api } from '../src/lib/api'
import { clearFrameContentSize, setFrameContentSize } from '../src/lib/frameContentSize'
import { fitFrameTracked } from '../src/lib/frameFit'
import { commitFrameEdit } from '../src/lib/frameMutations'
import { beginFrameSave } from '../src/lib/frameSaves'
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
  vi.useRealTimers()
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

it('waits for slow saves before running silent Hug auto-fit', async () => {
  vi.useFakeTimers()
  act(() => {
    useStore.getState().patchFrameLocal('f1', { heightMode: 'hug' })
  })
  vi.spyOn(api, 'updateFrame').mockResolvedValue({ ...stored(), html: '<div>Longer</div>', updatedAt: 11 })
  const fitSpy = vi.spyOn(api, 'fitFrame').mockResolvedValue({
    frame: { ...stored(), html: '<div>Longer</div>', height: 740, heightMode: 'hug', updatedAt: 12 },
  })
  const finishSlowSave = beginFrameSave('f1')
  act(() => {
    commitFrameEdit('f1', { html: stored().html }, { html: '<div>Longer</div>' })
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(450)
  })
  expect(fitSpy).not.toHaveBeenCalled()

  finishSlowSave()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50)
  })
  expect(fitSpy).toHaveBeenCalledWith('f1', 'height', { setMode: false })
  expect(stored().height).toBe(740)
})

it('auto-fits Hug frames after HTML code editor saves, undo, and width edits', async () => {
  vi.useFakeTimers()
  act(() => {
    useStore.getState().patchFrameLocal('f1', { heightMode: 'hug' })
  })
  const updateSpy = vi.spyOn(api, 'updateFrame').mockImplementation(async (_id, patch) => ({
    ...stored(),
    ...patch,
    updatedAt: stored().updatedAt + 1,
  }))
  const fitSpy = vi.spyOn(api, 'fitFrame').mockImplementation(async () => ({
    frame: { ...stored(), height: 680, heightMode: 'hug', updatedAt: stored().updatedAt + 1 },
  }))

  const textarea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit the HTML"]')!
  await act(async () => {
    textarea.focus()
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
    setter.call(textarea, '<div style="height:680px">Edited</div>')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1200)
  })
  expect(updateSpy).toHaveBeenCalledWith('f1', { html: '<div style="height:680px">Edited</div>' })
  expect(fitSpy).toHaveBeenCalledTimes(1)

  await act(async () => {
    await undo()
    await vi.advanceTimersByTimeAsync(450)
  })
  expect(fitSpy).toHaveBeenCalledTimes(2)

  act(() => {
    commitFrameEdit('f1', { width: 400 }, { width: 220 })
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(450)
  })
  expect(fitSpy).toHaveBeenCalledTimes(3)
})

it('keeps undo behind an in-flight fitFrameTracked request', async () => {
  let resolveFit!: (value: { frame: Frame }) => void
  vi.spyOn(api, 'fitFrame').mockImplementation(
    () =>
      new Promise<{ frame: Frame }>((resolve) => {
        resolveFit = resolve
      }),
  )
  const updateSpy = vi.spyOn(api, 'updateFrame').mockResolvedValue({
    ...baseFrame,
    height: 300,
    updatedAt: 12,
  })

  const fitting = fitFrameTracked(stored(), 'height', { setMode: true })
  const undoing = undo()
  await Promise.resolve()
  expect(updateSpy).not.toHaveBeenCalled()

  await act(async () => {
    resolveFit({ frame: { ...baseFrame, height: 620, heightMode: 'hug', updatedAt: 11 } })
    await fitting
    await undoing
  })
  expect(updateSpy).toHaveBeenCalledWith('f1', { height: 300, heightMode: 'fixed' })
  expect(stored().height).toBe(300)
  expect(stored().heightMode).toBeUndefined()
})

it('clears both Hug modes when Shift-edge resizing changes width and height', async () => {
  act(() => {
    useStore.getState().patchFrameLocal('f1', { widthMode: 'hug', heightMode: 'hug' })
    useStore.getState().select('f1')
  })
  const updateSpy = vi.spyOn(api, 'updateFrame').mockImplementation(async (_id, patch) => ({
    ...stored(),
    ...patch,
    updatedAt: stored().updatedAt + 1,
  }))
  const surface = document.createElement('div')
  const surfaceRect = {
    left: 100,
    top: 100,
    width: 400,
    height: 300,
    right: 500,
    bottom: 400,
    x: 100,
    y: 100,
    toJSON: () => ({}),
  }
  surface.getBoundingClientRect = () => surfaceRect
  surface.setPointerCapture = () => {}
  const surfaceRef = { current: surface }
  const dragRef: { current: ReturnType<typeof useFrameDrag> | null } = { current: null }
  function DragHost() {
    const current = useStore((s) => s.canvas!.frames[0])
    const drag = useFrameDrag({
      frame: current,
      surfaceRef,
      clearHover: () => {},
      selection: { clickAt: async () => {}, dismiss: () => {}, dropPick: () => {} },
    })
    useEffect(() => {
      dragRef.current = drag
    }, [drag])
    return null
  }
  const dragBox = document.createElement('div')
  document.body.appendChild(dragBox)
  const dragRoot = createRoot(dragBox)
  act(() => dragRoot.render(<DragHost />))
  try {
    act(() => {
      dragRef.current!.beginDrag(
        {
          pointerId: 1,
          button: 0,
          clientX: 500,
          clientY: 250,
          shiftKey: false,
          altKey: false,
          metaKey: false,
          ctrlKey: false,
          stopPropagation: () => {},
          preventDefault: () => {},
          currentTarget: surface,
        } as unknown as React.PointerEvent<HTMLDivElement>,
        'e',
      )
      window.dispatchEvent(
        new PointerEvent('pointermove', { pointerId: 1, clientX: 600, clientY: 250, shiftKey: true }),
      )
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 600, clientY: 250, shiftKey: true }))
    })
    expect(stored().width).toBe(500)
    expect(stored().height).toBe(375)
    expect(stored().widthMode).toBeUndefined()
    expect(stored().heightMode).toBeUndefined()
    expect(updateSpy).toHaveBeenCalledWith(
      'f1',
      expect.objectContaining({ width: 500, height: 375, widthMode: 'fixed', heightMode: 'fixed' }),
    )
  } finally {
    act(() => dragRoot.unmount())
    dragBox.remove()
  }
})

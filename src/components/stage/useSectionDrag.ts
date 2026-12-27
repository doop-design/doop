import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { CanvasSection } from '../../../shared/types'
import { translateSection } from '../../../shared/sectionGeometry'
import { sameSection } from '../../../shared/sectionWrites'
import { useCamera } from '../../lib/camera'
import type { ResizeHandle } from '../../lib/elementResize'
import { resizeFrameRect } from '../../lib/frameResize'
import { ARROW_NUDGE } from '../../lib/keys'
import { gesture } from '../../lib/gesture'
import { canEditOpenCanvas, useStore } from '../../lib/store'
import { contentsOf, createSection } from '../../lib/sections'
import { beginSectionPreview, editSections } from '../../lib/sectionEdits'
import type { WorldBox } from '../../lib/viewFit'
import { usePointerGesture } from './usePointerGesture'

function point(stage: HTMLElement, e: Pick<PointerEvent, 'clientX' | 'clientY'>) {
  const rect = stage.getBoundingClientRect()
  const { x, y, zoom } = useCamera.getState().viewport
  return { x: Math.round((e.clientX - rect.left - x) / zoom), y: Math.round((e.clientY - rect.top - y) / zoom) }
}

export function useSectionDrag(stage: RefObject<HTMLDivElement | null>) {
  const [drawing, setDrawing] = useState<WorldBox | null>(null)
  const watch = usePointerGesture()

  function start(e: ReactPointerEvent, section?: CanvasSection, handle?: ResizeHandle) {
    const state = useStore.getState()
    const { canvas, activePageId: pageId } = state
    const el = stage.current
    if (!canvas || !pageId || !el || !e.isPrimary || e.button !== 0 || state.panMode) return
    e.preventDefault()
    e.stopPropagation()
    if (section) state.selectSection(section.id)
    if (!canEditOpenCanvas(state)) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const origin = point(el, e)
    const contents = section && !handle ? contentsOf(section) : null
    let moved = false
    const session = beginSectionPreview(pageId, () => cancel())

    function valid() {
      const s = useStore.getState()
      return (
        !gesture.pinching &&
        s.canvas?.id === canvas?.id &&
        s.activePageId === pageId &&
        s.tool === (section ? 'select' : 'section') &&
        canEditOpenCanvas(s)
      )
    }

    function geometry(ev: PointerEvent) {
      const p = point(el!, ev)
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) >= 3) moved = true
      const dx = p.x - origin.x
      const dy = p.y - origin.y
      if (!section) {
        const drawing = moved
          ? {
              x: Math.min(origin.x, p.x),
              y: Math.min(origin.y, p.y),
              width: Math.max(1, Math.abs(dx)),
              height: Math.max(1, Math.abs(dy)),
            }
          : { ...origin, width: 800, height: 600 }
        return { drawing }
      }
      if (handle) {
        const rect = resizeFrameRect(handle, section, { dx, dy }, { keepRatio: ev.shiftKey, fromCenter: ev.altKey })
        return { changes: [{ before: section, after: { ...section, ...rect } }], frames: [] }
      }
      const horizontal = Math.abs(dx) >= Math.abs(dy)
      return translateSection(contents!, ev.shiftKey && !horizontal ? 0 : dx, ev.shiftKey && horizontal ? 0 : dy)
    }

    const cancel = watch(e.pointerId, {
      escape: true,
      move(ev) {
        if (!valid()) return cancel()
        const draft = geometry(ev)
        if (!moved) return
        if ('drawing' in draft) return setDrawing(draft.drawing)
        if (!session.move(draft)) return cancel()
      },
      cleanup() {
        session.clear()
        setDrawing(null)
      },
      release(ev) {
        if (!valid()) return
        const draft = geometry(ev)
        if ('drawing' in draft) return createSection(draft.drawing)
        if (moved && draft.changes.some(({ before, after }) => !sameSection(before, after)))
          editSections(draft.changes, draft.frames)
      },
    })
  }
  const stopNudge = useRef<(() => void) | null>(null)
  useEffect(() => () => stopNudge.current?.(), [])

  function nudge(event: KeyboardEvent, section: CanvasSection) {
    const pageId = useStore.getState().activePageId
    if (!ARROW_NUDGE[event.key] || !pageId || event.repeat) return false
    const contents = contentsOf(section)
    const controller = new AbortController()
    const session = beginSectionPreview(pageId, () => finish(false))
    const options = { signal: controller.signal, capture: true }
    const held = new Set<string>()
    let dx = 0
    let dy = 0
    function finish(commit: boolean) {
      if (controller.signal.aborted) return
      controller.abort()
      stopNudge.current = null
      session.clear()
      const s = useStore.getState()
      if (
        !commit ||
        (!dx && !dy) ||
        s.activePageId !== pageId ||
        s.selectedSectionId !== section.id ||
        !canEditOpenCanvas(s)
      )
        return
      const move = translateSection(contents, dx, dy)
      editSections(move.changes, move.frames)
    }
    function step(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        return finish(false)
      }
      if (e.key === 'Shift') return
      const arrow = ARROW_NUDGE[e.key]
      if (!arrow || e.ctrlKey || e.altKey || e.metaKey) return finish(true)
      e.preventDefault()
      e.stopImmediatePropagation()
      held.add(e.key)
      const distance = e.shiftKey ? 10 : 1
      dx += arrow[0] * distance
      dy += arrow[1] * distance
      const move = translateSection(contents, dx, dy)
      if (!session.move(move)) return finish(false)
    }
    stopNudge.current = () => finish(false)
    window.addEventListener('keydown', step, options)
    window.addEventListener(
      'keyup',
      (e) => {
        if (held.delete(e.key) && !held.size) finish(true)
      },
      options,
    )
    window.addEventListener('pointerdown', () => finish(true), options)
    window.addEventListener('blur', () => finish(true), { signal: controller.signal })
    step(event)
    return true
  }
  return { drawing, start, nudge }
}

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { CanvasSection } from '../../../shared/types'
import { translateSection } from '../../../shared/sectionGeometry'
import { sameSection } from '../../../shared/sectionWrites'
import { useCamera } from '../../lib/camera'
import type { ResizeHandle } from '../../lib/elementResize'
import { canvasSnapTargets } from '../../lib/canvasSnap'
import { keepRatioAfterSnap, resizeFrameRect } from '../../lib/frameResize'
import { visibleGuides } from '../../lib/guides'
import { ARROW_NUDGE, replayWithKeys, snapBypassHeld } from '../../lib/keys'
import { snapDrawing, snapFrame } from '../../lib/snap'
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
    // A resize leaves the children in place, so its edges can snap to them.
    const moving = {
      sections: new Set(contents?.sections.map((s) => s.id) ?? (section ? [section.id] : [])),
      frames: new Set(contents?.frames.filter((f) => !f.locked).map((f) => f.id)),
    }
    let last: PointerEvent | undefined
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
      const zoom = useCamera.getState().viewport.zoom
      const free = snapBypassHeld(ev) || (ev.altKey && (!section || !!handle))
      const targets = free ? [] : canvasSnapTargets(moving)
      const rulers = free ? [] : visibleGuides()
      if (!section) return snapDrawing(origin, p, targets, zoom, rulers)

      const dx = p.x - origin.x
      const dy = p.y - origin.y
      if (handle) {
        const raw = resizeFrameRect(handle, section, { dx, dy }, { keepRatio: ev.shiftKey, fromCenter: ev.altKey })
        const snapped = snapFrame('resize', raw, targets, zoom, rulers, handle)
        const { guides, ...rect } = ev.shiftKey ? keepRatioAfterSnap(handle, section, raw, snapped) : snapped
        return { changes: [{ before: section, after: { ...section, ...rect } }], frames: [], guides }
      }

      const axis = ev.shiftKey ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : undefined
      const raw = { ...section, x: section.x + (axis === 'y' ? 0 : dx), y: section.y + (axis === 'x' ? 0 : dy) }
      const { x, y, guides } = snapFrame('move', raw, targets, zoom, rulers, undefined, axis)
      return { ...translateSection(contents!, x - section.x, y - section.y), guides }
    }

    const isClick = (ev: PointerEvent) => !last && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3

    function move(ev: PointerEvent) {
      if (!valid()) return cancel()
      if (isClick(ev)) return
      last = ev
      const draft = geometry(ev)
      if ('drawing' in draft) {
        useStore.getState().setSnapGuides(draft.guides)
        setDrawing(draft.drawing)
      } else if (!session.move(draft)) cancel()
    }

    function onKey(ev: KeyboardEvent) {
      if (!last || ev.repeat || !['Control', 'Shift', 'Alt'].includes(ev.key)) return
      if (ev.key === 'Alt') ev.preventDefault()
      move(replayWithKeys(last, ev))
    }

    const cancel = watch(e.pointerId, {
      escape: true,
      move,
      cleanup() {
        unsubscribe()
        window.removeEventListener('keydown', onKey, true)
        window.removeEventListener('keyup', onKey, true)
        session.clear()
        useStore.getState().setSnapGuides([])
        setDrawing(null)
      },
      release(ev) {
        if (!valid()) return
        if (isClick(ev)) {
          if (!section) createSection({ ...origin, width: 800, height: 600 })
          return
        }
        const draft = geometry(ev)
        if ('drawing' in draft) return createSection(draft.drawing)
        if (draft.changes.some(({ before, after }) => !sameSection(before, after)))
          editSections(draft.changes, draft.frames)
      },
    })
    const unsubscribe = useStore.subscribe(() => {
      if (!valid()) cancel()
    })
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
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

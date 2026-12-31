import { useEffect, type RefObject } from 'react'
import { framePageId } from '../../../shared/pages'
import { useAgentMotion } from '../../lib/agentMotion'
import { useCamera, type Viewport } from '../../lib/camera'
import {
  agentComfortViewport,
  agentFollowFrame,
  agentFollowInputsChanged,
  agentFollowKey,
  cameraOnCursor,
  cameraToFollow,
  followedAgent,
} from '../../lib/follow'
import { useStore } from '../../lib/store'
import type { StageInsets } from '../../lib/viewFit'

/** Moves the camera with whoever is followed: a person's own camera, or an agent's active section. */
export function useFollowCamera(ref: RefObject<HTMLDivElement | null>, insetsRef: RefObject<StageInsets>) {
  useEffect(() => {
    let raf = 0
    let lastTs = 0
    let target: Viewport | null = null
    let agentKey = ''
    let lastFrameId = ''
    let lastMode: 'focus' | 'frame' = 'focus'
    let lastTargetSig = ''

    function step(now: number) {
      raf = 0
      const s = useStore.getState()
      if (!target || !s.following) return
      const dt = lastTs ? Math.min(0.05, (now - lastTs) / 1000) : 1 / 60
      lastTs = now
      const vp = useCamera.getState().viewport
      const k = 1 - Math.exp(-8.5 * dt)
      const next = {
        x: vp.x + (target.x - vp.x) * k,
        y: vp.y + (target.y - vp.y) * k,
        zoom: vp.zoom + (target.zoom - vp.zoom) * k,
      }
      const done =
        Math.abs(next.x - target.x) < 0.5 &&
        Math.abs(next.y - target.y) < 0.5 &&
        Math.abs(next.zoom - target.zoom) < 0.001
      s.setViewportFollowing(done ? target : next)
      if (!done) raf = requestAnimationFrame(step)
      else lastTs = 0
    }

    function schedule() {
      if (!raf) {
        lastTs = 0
        raf = requestAnimationFrame(step)
      }
    }

    function retarget() {
      const el = ref.current
      const s = useStore.getState()
      if (!el || !s.following) return
      const stage = { width: el.clientWidth, height: el.clientHeight }
      if (followedAgent(s)) {
        const frame = agentFollowFrame(s)
        agentKey = agentFollowKey(frame, s.followViewMode)
        if (!frame || !s.canvas) return
        const pageId = framePageId(s.canvas, frame)
        if (pageId !== s.activePageId) s.setActivePage(pageId, { keepFollow: true })
        const motionTarget = useAgentMotion.getState().targets[s.following]
        const rect = motionTarget?.frameId === frame.id ? motionTarget.rect : null
        const sameFrame = lastFrameId === frame.id && lastMode === s.followViewMode
        lastFrameId = frame.id
        lastMode = s.followViewMode
        lastTargetSig = `${frame.id}:${rect ? `${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}` : ''}:${s.followViewMode}`
        const next = agentComfortViewport(
          frame,
          rect,
          useCamera.getState().viewport,
          stage,
          insetsRef.current,
          s.followViewMode,
          sameFrame,
        )
        if (!next) return
        target = next
        schedule()
        return
      }
      const leaderViewport = s.peerViewports[s.following]
      const cursor = s.cursors[s.following]
      if (leaderViewport?.pageId && leaderViewport.pageId !== s.activePageId)
        s.setActivePage(leaderViewport.pageId, { keepFollow: true })
      if (leaderViewport) target = cameraToFollow(leaderViewport, stage)
      else if (cursor) target = cameraOnCursor(cursor, stage, useCamera.getState().viewport.zoom)
      else return
      schedule()
    }

    const unsubStore = useStore.subscribe((s, prev) => {
      if (!s.following) {
        target = null
        agentKey = ''
        lastFrameId = ''
        lastTargetSig = ''
        return
      }
      const started = s.following !== prev.following
      if (followedAgent(s)) {
        const modeChanged = s.followViewMode !== prev.followViewMode
        if (
          started ||
          modeChanged ||
          (agentFollowInputsChanged(s, prev) && agentFollowKey(agentFollowFrame(s), s.followViewMode) !== agentKey)
        )
          retarget()
        return
      }
      const moved =
        s.peerViewports[s.following] !== prev.peerViewports[s.following] ||
        s.cursors[s.following] !== prev.cursors[s.following]
      if (started || moved) retarget()
    })

    const unsubMotion = useAgentMotion.subscribe((m, prevM) => {
      const s = useStore.getState()
      if (!s.following || !followedAgent(s)) return
      const next = m.targets[s.following]
      if (!next || next === prevM.targets[s.following]) return
      const rect = next.rect
      const sig = `${next.frameId}:${rect ? `${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}` : ''}:${s.followViewMode}`
      if (sig === lastTargetSig) return
      retarget()
    })

    const ro = new ResizeObserver(retarget)
    if (ref.current) ro.observe(ref.current)
    return () => {
      unsubStore()
      unsubMotion()
      ro.disconnect()
      if (raf) cancelAnimationFrame(raf)
    }
  }, [ref, insetsRef])
}

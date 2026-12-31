import { memo, useEffect, useLayoutEffect, useRef } from 'react'
import { shortModelLabel } from '../../shared/agentPresence'
import type { AgentActivityKind, Presence } from '../../shared/types'
import { useAgentMotion, type AgentTarget } from '../lib/agentMotion'
import { useT } from '../lib/i18n'
import { useStore } from '../lib/store'
import { cn } from '../lib/utils'
import { AgentIcon } from './AgentIcon'

type PhaseKey =
  | 'canvas.agentPhaseReading'
  | 'canvas.agentPhaseInspecting'
  | 'canvas.agentPhaseScreenshotting'
  | 'canvas.agentPhaseEditing'
  | 'canvas.agentPhaseStreaming'
  | 'canvas.agentPhaseCreating'
  | 'canvas.agentPhaseDrafting'
  | 'canvas.agentPhaseStyling'
  | 'canvas.agentPhaseGenerating'
  | 'canvas.agentPhaseCommenting'

export function agentPhaseKey(kind: AgentActivityKind): PhaseKey {
  switch (kind) {
    case 'reading':
      return 'canvas.agentPhaseReading'
    case 'inspecting':
      return 'canvas.agentPhaseInspecting'
    case 'screenshotting':
      return 'canvas.agentPhaseScreenshotting'
    case 'editing':
      return 'canvas.agentPhaseEditing'
    case 'streaming':
      return 'canvas.agentPhaseStreaming'
    case 'creating':
      return 'canvas.agentPhaseCreating'
    case 'drafting':
      return 'canvas.agentPhaseDrafting'
    case 'styling':
      return 'canvas.agentPhaseStyling'
    case 'generating':
      return 'canvas.agentPhaseGenerating'
    case 'commenting':
      return 'canvas.agentPhaseCommenting'
  }
}

const AgentCursorItem = memo(function AgentCursorItem({
  target,
  presence,
}: {
  target: AgentTarget
  presence: Presence
}) {
  const t = useT()
  const elRef = useRef<HTMLDivElement>(null)
  const prevGlideSeqRef = useRef(target.glideSeq)
  const posRef = useRef({
    x: target.worldPoint.x,
    y: target.worldPoint.y,
    sx: target.worldPoint.x,
    sy: target.worldPoint.y,
    tx: target.worldPoint.x,
    ty: target.worldPoint.y,
    arc: 0,
    startedAt: 0,
    duration: 300,
    raf: 0,
  })

  useLayoutEffect(() => {
    const el = elRef.current
    if (el) el.style.translate = `${posRef.current.x}px ${posRef.current.y}px`
  }, [])

  useEffect(() => {
    const el = elRef.current
    if (!el) return
    const p = posRef.current
    const { x: tx, y: ty } = target.worldPoint
    const isAgentMove = target.glideSeq !== prevGlideSeqRef.current
    prevGlideSeqRef.current = target.glideSeq
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced || !isAgentMove || (p.x === tx && p.y === ty && !p.raf)) {
      if (p.raf) {
        cancelAnimationFrame(p.raf)
        p.raf = 0
      }
      p.x = p.tx = tx
      p.y = p.ty = ty
      el.style.translate = `${tx}px ${ty}px`
      return
    }
    const dist = Math.hypot(tx - p.x, ty - p.y)
    if (dist < 1) return
    p.sx = p.x
    p.sy = p.y
    p.tx = tx
    p.ty = ty
    p.arc = Math.min(36, dist * 0.14)
    p.duration = Math.max(260, Math.min(440, 220 + dist * 0.25))
    p.startedAt = performance.now()
    const step = (now: number) => {
      const u = Math.min(1, (now - p.startedAt) / p.duration)
      const e = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2
      p.x = p.sx + (p.tx - p.sx) * e
      p.y = p.sy + (p.ty - p.sy) * e - Math.sin(e * Math.PI) * p.arc
      el.style.translate = `${p.x}px ${p.y}px`
      p.raf = u < 1 ? requestAnimationFrame(step) : 0
    }
    if (p.raf) cancelAnimationFrame(p.raf)
    p.raf = requestAnimationFrame(step)
    return () => {
      if (p.raf) {
        cancelAnimationFrame(p.raf)
        p.raf = 0
      }
    }
  }, [target.worldPoint, target.glideSeq])

  const model = shortModelLabel(presence.model)
  const whisper = t(agentPhaseKey(target.kind))

  return (
    <div
      ref={elRef}
      data-agent-cursor={presence.name}
      className={cn(
        'pointer-events-none absolute top-0 left-0 z-30 origin-top-left transition-opacity duration-slower',
        target.phase === 'fading' ? 'opacity-0' : 'opacity-100',
      )}
      style={{
        scale: 'calc(1 / var(--zoom, 1))',
      }}
    >
      <div className="agent-cursor-arrow relative size-5">
        <span
          key={target.pulseSeq}
          className="agent-cursor-ripple pointer-events-none absolute -top-2 -left-2 size-5 rounded-full border-2"
          style={{ borderColor: presence.color }}
        />
        <svg width="18" height="20" viewBox="0 0 18 20">
          <path
            d="M1 1 L16 8.5 L9 10.5 L6.5 18 Z"
            fill={presence.color}
            stroke="var(--surface)"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <div
        className="agent-cursor-dot absolute -top-1.5 -left-1.5 hidden size-3 rounded-full border-2 border-surface shadow-pop"
        style={{ background: presence.color }}
      >
        <span
          className="agent-cursor-dot-ring absolute -inset-1 rounded-full border"
          style={{ borderColor: presence.color }}
        />
      </div>
      <span
        className="agent-cursor-pill absolute top-4 left-3.5 inline-flex items-center gap-1 whitespace-nowrap rounded-flag px-2 py-0.5 text-caption font-medium text-white shadow-pop"
        style={{ background: presence.color }}
      >
        <AgentIcon name={presence.name} brand={presence.brand} size={9} color="currentColor" />
        <span>{presence.name}</span>
        {model && <span className="agent-cursor-model font-normal opacity-85">· {model}</span>}
      </span>
      <span
        className={cn(
          'agent-cursor-whisper absolute top-9 left-3.5 whitespace-nowrap rounded-tag bg-ink/85 px-1.5 py-0.5 text-micro font-medium text-paper shadow-pop transition-opacity duration-normal',
          target.phase === 'active' ? 'opacity-100' : 'opacity-0',
        )}
      >
        {whisper}
      </span>
    </div>
  )
})

export const AgentCursors = memo(function AgentCursors() {
  const targets = useAgentMotion((s) => s.targets)
  const presences = useStore((s) => s.presences)
  const activePageId = useStore((s) => s.activePageId)

  return (
    <>
      {Object.values(targets).map((target) => {
        if (target.pageId !== activePageId) return null
        const presence = presences[target.clientId]
        if (!presence) return null
        return <AgentCursorItem key={target.clientId} target={target} presence={presence} />
      })}
    </>
  )
})

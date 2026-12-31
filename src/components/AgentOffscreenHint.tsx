import { useEffect, useState, type RefObject } from 'react'
import type { AgentActivityKind } from '../../shared/types'
import { useAgentMotion } from '../lib/agentMotion'
import { useCamera } from '../lib/camera'
import { useT } from '../lib/i18n'
import { useStore } from '../lib/store'
import { cn } from '../lib/utils'
import type { StageInsets } from '../lib/viewFit'
import { agentPhaseKey } from './AgentCursors'
import { ArrowDownIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon } from './ui/icons'
import { Pressable } from './ui/pressable'

type Edge = 'top' | 'bottom' | 'left' | 'right'

interface HintState {
  clientId: string
  name: string
  color: string
  kind: AgentActivityKind
  edge: Edge
}

function sameHint(a: HintState | null, b: HintState | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.clientId === b.clientId && a.edge === b.edge && a.kind === b.kind && a.name === b.name && a.color === b.color
}

function computeHint(el: HTMLElement | null, insets: StageInsets): HintState | null {
  if (!el) return null
  const store = useStore.getState()
  if (store.following || store.uiHidden || !store.activePageId) return null
  const vp = useCamera.getState().viewport
  const targets = useAgentMotion.getState().targets
  const left = insets.left + 16
  const right = el.clientWidth - insets.right - 16
  const top = insets.top + 16
  const bottom = el.clientHeight - insets.bottom - 16
  if (right <= left || bottom <= top) return null

  let candidate: { hint: HintState; updatedAt: number } | null = null
  for (const target of Object.values(targets)) {
    if (target.phase !== 'active' || target.pageId !== store.activePageId) continue
    const presence = store.presences[target.clientId]
    if (!presence) continue
    const sx = target.worldPoint.x * vp.zoom + vp.x
    const sy = target.worldPoint.y * vp.zoom + vp.y
    const edge: Edge | null =
      sy > bottom ? 'bottom' : sy < top ? 'top' : sx > right ? 'right' : sx < left ? 'left' : null
    if (!edge) continue
    if (!candidate || target.updatedAt > candidate.updatedAt) {
      candidate = {
        updatedAt: target.updatedAt,
        hint: {
          clientId: target.clientId,
          name: presence.name,
          color: presence.color,
          kind: target.kind,
          edge,
        },
      }
    }
  }
  return candidate?.hint ?? null
}

const EDGE_CLASS: Record<Edge, string> = {
  top: 'left-1/2 top-[calc(var(--chrome-top,0px)+14px)] -translate-x-1/2',
  bottom: 'bottom-14 left-1/2 -translate-x-1/2',
  left: 'top-1/2 left-4 -translate-y-1/2',
  right: 'top-1/2 right-4 -translate-y-1/2',
}

function EdgeArrow({ edge }: { edge: Edge }) {
  switch (edge) {
    case 'top':
      return <ArrowUpIcon size={12} />
    case 'bottom':
      return <ArrowDownIcon size={12} />
    case 'left':
      return <ArrowLeftIcon size={12} />
    case 'right':
      return <ArrowRightIcon size={12} />
  }
}

export function AgentOffscreenHint({
  stageRef,
  insetsRef,
}: {
  stageRef: RefObject<HTMLDivElement | null>
  insetsRef: RefObject<StageInsets>
}) {
  const t = useT()
  const [hint, setHint] = useState<HintState | null>(null)

  useEffect(() => {
    const sync = () => {
      const next = computeHint(stageRef.current, insetsRef.current)
      setHint((prev) => (sameHint(prev, next) ? prev : next))
    }
    sync()
    const unsubCamera = useCamera.subscribe(sync)
    const unsubMotion = useAgentMotion.subscribe(sync)
    const unsubStore = useStore.subscribe((s, prev) => {
      if (
        s.following !== prev.following ||
        s.uiHidden !== prev.uiHidden ||
        s.activePageId !== prev.activePageId ||
        s.presences !== prev.presences
      )
        sync()
    })
    return () => {
      unsubCamera()
      unsubMotion()
      unsubStore()
    }
  }, [stageRef, insetsRef])

  if (!hint) return null
  return (
    <Pressable
      layout="inline"
      focus="ring"
      className={cn(
        'absolute z-[34] inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-caption font-medium text-paper shadow-pop transition-opacity duration-fast hover:opacity-90',
        EDGE_CLASS[hint.edge],
      )}
      onClick={() => {
        const target = useAgentMotion.getState().targets[hint.clientId]
        if (target) useStore.getState().requestFlyToPoint(target.worldPoint.x, target.worldPoint.y)
      }}
    >
      <span className="size-2 rounded-full" style={{ background: hint.color }} />
      <EdgeArrow edge={hint.edge} />
      <span>{hint.name}</span>
      <span className="font-normal opacity-75">· {t(agentPhaseKey(hint.kind))}</span>
    </Pressable>
  )
}

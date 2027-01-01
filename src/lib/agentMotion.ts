import { create } from 'zustand'
import { agentKeyOf } from '../../shared/agentIdentity'
import { isReadActivity, normalizeThought } from '../../shared/agentPresence'
import { frameWorldPoint } from '../../shared/frameRotation'
import { framePageId } from '../../shared/pages'
import type { Actor, AgentActivity, AgentActivityKind, Canvas, Frame, Presence } from '../../shared/types'
import { requestFrame } from './frameBridge'
import { useStore } from './store'

type AgentMotionPhase = 'active' | 'quieting' | 'fading'

export interface AgentRect {
  x: number
  y: number
  width: number
  height: number
}

export interface AgentTarget {
  clientId: string
  frameId: string
  pageId: string
  rect: AgentRect | null
  localPoint: { x: number; y: number } | null
  worldPoint: { x: number; y: number }
  kind: AgentActivityKind
  thought: string | null
  thoughtAt: number
  phase: AgentMotionPhase
  updatedAt: number
  settledAt: number | null
  pulseSeq: number
  glideSeq: number
}

export interface AgentFrameWork {
  clientId: string
  color: string
  kind: AgentActivityKind
  rect: AgentRect
  settling: boolean
  pulseSeq: number
}

export const ACTIVE_MS = 3500
export const QUIET_MS = 6500
export const FADE_MS = 7800
export const EDIT_SETTLE_MS = 2400
export const SETTLE_FLASH_MS = 600
const MUTATION_COALESCE_MS = 80
const RECENT_ACTOR_MS = 4500

interface AgentMotionState {
  targets: Record<string, AgentTarget>
  byFrame: Record<string, AgentFrameWork[]>
}

const recentFrameAgents = new Map<string, { clientId: string; at: number }>()
let decayTimer: number | null = null

function clamp(v: number, min: number, max: number): number {
  return min > max ? min : Math.min(max, Math.max(min, v))
}

export function clampRectToFrame(rect: AgentRect, frame: Pick<Frame, 'width' | 'height'>): AgentRect {
  if (rect.y >= frame.height) {
    return {
      x: clamp(rect.x, 8, Math.max(8, frame.width - 40)),
      y: Math.max(0, frame.height - 8),
      width: clamp(rect.width, 24, Math.max(24, frame.width - 16)),
      height: Math.min(8, frame.height),
    }
  }
  const x1 = clamp(rect.x, 0, frame.width)
  const y1 = clamp(rect.y, 0, frame.height)
  const x2 = clamp(rect.x + rect.width, Math.min(frame.width, x1 + 2), frame.width)
  const y2 = clamp(rect.y + rect.height, Math.min(frame.height, y1 + 2), frame.height)
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
}

function agentPointInFrame(
  frame: Pick<Frame, 'x' | 'y' | 'width' | 'height' | 'rotation'>,
  rect: AgentRect | null,
  point?: { x: number; y: number },
): { x: number; y: number } {
  if (point) return frameWorldPoint(point, frame)
  if (rect) {
    const safe = clampRectToFrame(rect, frame)
    return frameWorldPoint(
      {
        x: clamp(safe.x + safe.width * 0.72, 12, frame.width - 12),
        y: clamp(safe.y + Math.min(safe.height * 0.45, 72), 12, frame.height - 12),
      },
      frame,
    )
  }
  return frameWorldPoint({ x: Math.min(frame.width * 0.28, 180), y: Math.min(frame.height * 0.18, 64) }, frame)
}

function sameFrameWorkList(a: AgentFrameWork[] | undefined, b: AgentFrameWork[]): boolean {
  if (!a || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!
    const y = b[i]!
    if (
      x.clientId !== y.clientId ||
      x.color !== y.color ||
      x.kind !== y.kind ||
      x.settling !== y.settling ||
      x.pulseSeq !== y.pulseSeq ||
      x.rect.x !== y.rect.x ||
      x.rect.y !== y.rect.y ||
      x.rect.width !== y.rect.width ||
      x.rect.height !== y.rect.height
    )
      return false
  }
  return true
}

export function recomputeFrameWork(
  targets: Record<string, AgentTarget>,
  presences: Record<string, Presence>,
  previous: Record<string, AgentFrameWork[]>,
  now: number,
): Record<string, AgentFrameWork[]> {
  const grouped: Record<string, AgentFrameWork[]> = {}
  for (const target of Object.values(targets)) {
    if (!target.rect) continue
    if (target.settledAt !== null && now - target.settledAt > SETTLE_FLASH_MS) continue
    if (target.settledAt === null && target.phase === 'fading') continue
    const presence = presences[target.clientId]
    if (!presence) continue
    const list = (grouped[target.frameId] ??= [])
    list.push({
      clientId: target.clientId,
      color: presence.color,
      kind: target.kind,
      rect: target.rect,
      settling: target.settledAt !== null,
      pulseSeq: target.pulseSeq,
    })
  }
  const next: Record<string, AgentFrameWork[]> = {}
  let anyChanged = Object.keys(grouped).length !== Object.keys(previous).length
  for (const [frameId, items] of Object.entries(grouped)) {
    const prevItems = previous[frameId]
    if (sameFrameWorkList(prevItems, items)) {
      next[frameId] = prevItems!
    } else {
      next[frameId] = items
      anyChanged = true
    }
  }
  return anyChanged ? next : previous
}

export function decayAgentTargets(
  targets: Record<string, AgentTarget>,
  streamingFrameIds: ReadonlySet<string>,
  now: number,
): { targets: Record<string, AgentTarget>; changed: boolean } {
  const next: Record<string, AgentTarget> = {}
  let changed = false
  for (const [clientId, target] of Object.entries(targets)) {
    const streaming = streamingFrameIds.has(target.frameId)
    const elapsed = now - target.updatedAt
    if (streaming) {
      if (target.phase !== 'active' || target.settledAt !== null) {
        next[clientId] = { ...target, phase: 'active', settledAt: null }
        changed = true
      } else {
        next[clientId] = target
      }
      continue
    }
    if (elapsed >= FADE_MS) {
      changed = true
      continue
    }
    const phase: AgentMotionPhase = elapsed >= QUIET_MS ? 'fading' : elapsed >= ACTIVE_MS ? 'quieting' : 'active'
    const thought = target.thought && now - target.thoughtAt >= ACTIVE_MS ? null : target.thought
    const settledAt =
      target.settledAt !== null
        ? target.settledAt
        : !isReadActivity(target.kind) && elapsed >= EDIT_SETTLE_MS && target.rect
          ? now
          : null
    if (phase !== target.phase || settledAt !== target.settledAt || thought !== target.thought) {
      next[clientId] = { ...target, phase, settledAt, thought }
      changed = true
    } else {
      next[clientId] = target
    }
  }
  return changed ? { targets: next, changed: true } : { targets, changed: false }
}

export const useAgentMotion = create<AgentMotionState>(() => ({
  targets: {},
  byFrame: {},
}))

function syncTimer() {
  if (typeof window === 'undefined') return
  const hasTargets = Object.keys(useAgentMotion.getState().targets).length > 0
  if (hasTargets && decayTimer === null) {
    decayTimer = window.setInterval(tickDecay, 500)
  } else if (!hasTargets && decayTimer !== null) {
    window.clearInterval(decayTimer)
    decayTimer = null
  }
}

function tickDecay() {
  const now = Date.now()
  const store = useStore.getState()
  const streamingIds = new Set(Object.keys(store.streams))
  const motion = useAgentMotion.getState()
  const decayed = decayAgentTargets(motion.targets, streamingIds, now)
  const byFrame = recomputeFrameWork(decayed.targets, store.presences, motion.byFrame, now)
  if (decayed.changed || byFrame !== motion.byFrame) {
    useAgentMotion.setState({ targets: decayed.targets, byFrame })
  }
  syncTimer()
}

function commitTarget(target: AgentTarget, now: number) {
  const store = useStore.getState()
  const motion = useAgentMotion.getState()
  const targets = { ...motion.targets, [target.clientId]: target }
  const byFrame = recomputeFrameWork(targets, store.presences, motion.byFrame, now)
  useAgentMotion.setState({ targets, byFrame })
  syncTimer()
}

function resolveFrameAndPage(frameId: string | null | undefined) {
  if (!frameId) return null
  const canvas = useStore.getState().canvas
  const frame = canvas?.frames.find((f) => f.id === frameId)
  if (!canvas || !frame) return null
  return { frame, pageId: framePageId(canvas, frame) }
}

function rectCenterDistance(a: AgentRect, b: AgentRect): number {
  return Math.hypot(a.x + a.width / 2 - (b.x + b.width / 2), a.y + a.height / 2 - (b.y + b.height / 2))
}

export function syncTargetsToCanvas(
  targets: Record<string, AgentTarget>,
  canvas: Pick<Canvas, 'id' | 'pages' | 'frames'> | null,
): { targets: Record<string, AgentTarget>; changed: boolean } {
  const next: Record<string, AgentTarget> = {}
  let changed = false
  for (const [clientId, target] of Object.entries(targets)) {
    const frame = canvas?.frames.find((f) => f.id === target.frameId)
    if (!canvas || !frame) {
      changed = true
      continue
    }
    const pageId = framePageId(canvas, frame)
    const worldPoint = agentPointInFrame(frame, target.rect, target.localPoint ?? undefined)
    if (pageId !== target.pageId || worldPoint.x !== target.worldPoint.x || worldPoint.y !== target.worldPoint.y) {
      next[clientId] = { ...target, pageId, worldPoint }
      changed = true
    } else {
      next[clientId] = target
    }
  }
  return changed ? { targets: next, changed: true } : { targets, changed: false }
}

export function noteAgentActivity(clientId: string, activity: AgentActivity | null) {
  if (!activity) return clearAgentMotion(clientId)
  const resolved = resolveFrameAndPage(activity.frameId)
  if (!resolved) return
  const { frame, pageId } = resolved
  const now = Date.now()
  const prev = useAgentMotion.getState().targets[clientId]
  const sameFrame = prev?.frameId === frame.id
  const keepRect = sameFrame && !activity.point ? prev.rect : null
  const rawSeeded =
    keepRect ??
    (isReadActivity(activity.kind) && !activity.point && !activity.selector
      ? { x: 0, y: 0, width: frame.width, height: Math.min(frame.height, 900) }
      : null)
  const seededRect = rawSeeded ? clampRectToFrame(rawSeeded, frame) : null
  const incomingThought = normalizeThought(activity.thought) ?? null
  const keepThought = !incomingThought && sameFrame && !!prev?.thought && now - prev.thoughtAt < ACTIVE_MS
  const thought = incomingThought ?? (keepThought ? prev.thought : null)
  const thoughtAt = incomingThought ? now : keepThought ? prev.thoughtAt : 0
  const localPoint = activity.point ?? null
  const worldPoint = localPoint ? agentPointInFrame(frame, null, localPoint) : agentPointInFrame(frame, seededRect)
  const target: AgentTarget = {
    clientId,
    frameId: frame.id,
    pageId,
    rect: seededRect,
    localPoint,
    worldPoint,
    kind: activity.kind,
    thought,
    thoughtAt,
    phase: 'active',
    updatedAt: now,
    settledAt: null,
    pulseSeq: (prev?.pulseSeq ?? 0) + 1,
    glideSeq: (prev?.glideSeq ?? 0) + 1,
  }
  commitTarget(target, now)
  if (activity.selector) {
    const stamp = now
    void requestFrame(frame.id, 'doop:locate', { selector: activity.selector }).then((reply) => {
      if (!reply?.rect) return
      const current = useAgentMotion.getState().targets[clientId]
      if (!current || current.updatedAt !== stamp || current.frameId !== frame.id) return
      const liveFrame = resolveFrameAndPage(frame.id)?.frame
      if (!liveFrame) return
      const rect = clampRectToFrame(
        {
          x: reply.rect.x,
          y: reply.rect.y,
          width: reply.rect.width,
          height: reply.rect.height,
        },
        liveFrame,
      )
      commitTarget(
        {
          ...current,
          rect,
          localPoint: null,
          worldPoint: agentPointInFrame(liveFrame, rect),
          glideSeq: current.glideSeq + 1,
        },
        Date.now(),
      )
    })
  }
}

export function noteRemoteFrameActor(frameId: string, actor: Actor) {
  if (actor.kind !== 'agent') {
    recentFrameAgents.delete(frameId)
    return
  }
  recentFrameAgents.set(frameId, { clientId: `agent:${agentKeyOf(actor)}`, at: Date.now() })
}

export function noteFrameStreamEnded(frameId: string, actor: Actor) {
  if (actor.kind !== 'agent') return
  const clientId = `agent:${agentKeyOf(actor)}`
  const current = useAgentMotion.getState().targets[clientId]
  if (!current || current.frameId !== frameId) return
  const now = Date.now()
  commitTarget({ ...current, settledAt: now, phase: 'quieting' }, now)
}

export function noteFrameMutation(frameId: string, rect: AgentRect) {
  const store = useStore.getState()
  const now = Date.now()
  const stream = store.streams[frameId]
  const recent = recentFrameAgents.get(frameId)
  const clientId = stream
    ? `agent:${agentKeyOf(stream)}`
    : recent && now - recent.at <= RECENT_ACTOR_MS
      ? recent.clientId
      : null
  if (!clientId || !store.presences[clientId]) return
  const resolved = resolveFrameAndPage(frameId)
  if (!resolved) return
  const { frame, pageId } = resolved
  const clamped = clampRectToFrame(rect, frame)
  const prev = useAgentMotion.getState().targets[clientId]
  if (
    prev &&
    prev.frameId === frameId &&
    prev.rect &&
    now - prev.updatedAt < MUTATION_COALESCE_MS &&
    rectCenterDistance(prev.rect, clamped) < 80
  )
    return
  const keepThought = prev?.frameId === frameId && !!prev.thought && now - prev.thoughtAt < ACTIVE_MS
  commitTarget(
    {
      clientId,
      frameId,
      pageId,
      rect: clamped,
      localPoint: null,
      worldPoint: agentPointInFrame(frame, clamped),
      kind: stream ? 'streaming' : (prev?.kind ?? 'editing'),
      thought: keepThought ? prev.thought : null,
      thoughtAt: keepThought ? prev.thoughtAt : 0,
      phase: 'active',
      updatedAt: now,
      settledAt: null,
      pulseSeq: (prev?.pulseSeq ?? 0) + 1,
      glideSeq: (prev?.glideSeq ?? 0) + 1,
    },
    now,
  )
}

export function clearAgentMotion(clientId: string) {
  const motion = useAgentMotion.getState()
  if (!motion.targets[clientId]) return
  const targets = { ...motion.targets }
  delete targets[clientId]
  const byFrame = recomputeFrameWork(targets, useStore.getState().presences, motion.byFrame, Date.now())
  useAgentMotion.setState({ targets, byFrame })
  syncTimer()
}

export function resetAgentMotion() {
  recentFrameAgents.clear()
  if (decayTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(decayTimer)
    decayTimer = null
  }
  useAgentMotion.setState({ targets: {}, byFrame: {} })
}

useStore.subscribe((state, prev) => {
  if (state.canvas === prev.canvas) return
  const motion = useAgentMotion.getState()
  if (Object.keys(motion.targets).length === 0) return
  const synced = syncTargetsToCanvas(motion.targets, state.canvas)
  if (!synced.changed) return
  const byFrame = recomputeFrameWork(synced.targets, state.presences, motion.byFrame, Date.now())
  useAgentMotion.setState({ targets: synced.targets, byFrame })
  syncTimer()
})

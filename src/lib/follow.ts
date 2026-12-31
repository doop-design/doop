import { frameWorldPoint } from '../../shared/frameRotation'
import type { Frame, PeerViewport, Presence } from '../../shared/types'
import type { useStore } from './store'
import type { Viewport } from './camera'
import { locatePresence } from './locate'
import { FIT_PAD, fitBox, type StageInsets } from './viewFit'

const FOLLOW_MIN_ZOOM = 0.08
/* the Stage's own limits: following never zooms past what the canvas allows */
const FOLLOW_MAX_ZOOM = 16

/** The camera that shows the same stretch of canvas a peer is looking at.
 *  Screens differ in size, so the peer's visible world rect is fitted (never
 *  cropped) into ours and centred — the follower may see a little more, but
 *  everything the leader sees is on screen. */
export function cameraToFollow(leader: PeerViewport, stage: { width: number; height: number }): Viewport {
  const worldW = leader.width / leader.zoom
  const worldH = leader.height / leader.zoom
  const centerX = -leader.x / leader.zoom + worldW / 2
  const centerY = -leader.y / leader.zoom + worldH / 2
  const zoom = Math.min(
    FOLLOW_MAX_ZOOM,
    Math.max(FOLLOW_MIN_ZOOM, Math.min(stage.width / worldW, stage.height / worldH)),
  )
  return {
    x: stage.width / 2 - centerX * zoom,
    y: stage.height / 2 - centerY * zoom,
    zoom,
  }
}

/** Fallback when a peer has not shared a camera yet (older client, or one
 *  that never moved): keep our zoom and put their cursor at the centre. */
export function cameraOnCursor(
  cursor: { x: number; y: number },
  stage: { width: number; height: number },
  zoom: number,
): Viewport {
  return { x: stage.width / 2 - cursor.x * zoom, y: stage.height / 2 - cursor.y * zoom, zoom }
}

type State = ReturnType<typeof useStore.getState>

/** The agent being followed: as the roster has it now, or, while it is idle
 *  and out of the roster, as it was last seen. Undefined when following a
 *  person, or nobody. */
export function followedAgent(s: State): Presence | undefined {
  const last = s.followedAgent
  if (!last || !s.following || last.clientId !== s.following) return undefined
  return s.presences[last.clientId] ?? last
}

/** Whoever is being followed, person or agent, for naming them. */
export function followedLeader(s: State): Presence | undefined {
  return s.following ? (s.presences[s.following] ?? followedAgent(s)) : undefined
}

/** The frame a followed agent is working on: where its presence says it is,
 *  or where it was last seen. An agent that has touched nothing yet has none,
 *  and the camera stays put. */
export function agentFollowFrame(s: State): Frame | undefined {
  const agent = followedAgent(s)
  const at = agent && locatePresence(agent, s)
  if (!at || !('frameId' in at)) return undefined
  return s.canvas?.frames.find((f) => f.id === at.frameId)
}

/** What makes the camera move again while following an agent: another frame,
 *  or the same frame moved or widened. Whole-frame mode also tracks height;
 *  focus mode omits it so streaming growth does not keep zooming out. */
export function agentFollowKey(frame: Frame | undefined, mode: 'focus' | 'frame' = 'focus'): string {
  if (!frame) return ''
  return mode === 'frame'
    ? `${frame.id}:${frame.x},${frame.y},${frame.width},${frame.height}`
    : `${frame.id}:${frame.x},${frame.y},${frame.width}`
}

export function agentComfortViewport(
  frame: Frame,
  targetRect: { x: number; y: number; width: number; height: number } | null,
  currentVp: Viewport,
  stage: { width: number; height: number },
  insets: StageInsets,
  mode: 'focus' | 'frame',
  sameFrame: boolean,
): Viewport | null {
  const whole = fitBox(frame, stage, insets, { min: FOLLOW_MIN_ZOOM, max: 1 })
  if (mode === 'frame') return whole
  const acrossLen = stage.width - insets.left - insets.right
  const downLen = stage.height - insets.top - insets.bottom
  const across = acrossLen > FIT_PAD * 2 ? { from: insets.left, length: acrossLen } : { from: 0, length: stage.width }
  const down = downLen > FIT_PAD * 2 ? { from: insets.top, length: downLen } : { from: 0, length: stage.height }
  const widthZoom = Math.min(1, Math.max(FOLLOW_MIN_ZOOM, (across.length - FIT_PAD * 2) / Math.max(1, frame.width)))
  if (frame.height * widthZoom <= down.length * 1.25 || whole.zoom >= widthZoom * 0.78) return whole
  const zoom = widthZoom
  const targetX = across.from + (across.length - frame.width * zoom) / 2 - frame.x * zoom
  const focusWorldY = targetRect
    ? frameWorldPoint({ x: targetRect.x + targetRect.width / 2, y: targetRect.y + targetRect.height / 2 }, frame).y
    : frame.y + Math.min(frame.height * 0.25, down.length / (2 * zoom))
  if (sameFrame && Math.abs(currentVp.zoom - zoom) < 0.04 && Math.abs(currentVp.x - targetX) < 40) {
    const screenY = focusWorldY * currentVp.zoom + currentVp.y
    const dzTop = down.from + down.length * 0.19
    const dzBot = down.from + down.length * 0.81
    if (screenY >= dzTop && screenY <= dzBot) return null
  }
  const rawY = down.from + down.length * 0.46 - focusWorldY * zoom
  const minY = down.from + down.length - FIT_PAD - (frame.y + frame.height) * zoom
  const maxY = down.from + FIT_PAD - frame.y * zoom
  const targetY = minY > maxY ? (minY + maxY) / 2 : Math.min(maxY, Math.max(minY, rawY))
  return { x: targetX, y: targetY, zoom }
}

/** Whether locating the followed agent could have changed between two states:
 *  the store changes on every cursor and camera step, and the lookup scans
 *  frames, streams and tasks. */
export function agentFollowInputsChanged(s: State, prev: State): boolean {
  const id = s.following
  return (
    !id ||
    id !== prev.following ||
    s.followedAgent !== prev.followedAgent ||
    s.presences[id] !== prev.presences[id] ||
    s.canvas?.frames !== prev.canvas?.frames ||
    s.streams !== prev.streams ||
    s.tasks !== prev.tasks
  )
}

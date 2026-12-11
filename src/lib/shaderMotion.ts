import { useSyncExternalStore } from 'react'

/**
 * How many frames of a canvas keep their shaders moving (.context/specs/shaders.md). Chromium keeps a limited
 * number of live WebGL contexts in one renderer process and loses the oldest past it, and every frame of a canvas
 * shares one: 24 frames with one moving shader each lost contexts over and over, though each document's own loader
 * keeps to its cap (two moving). So the editor lets at most `MOVING_FRAMES` frames move their shaders, in the order
 * they asked, and pauses the rest (`doop:shaders-paused`), whose loaders show each shader as a still of its frame. A
 * frame that stops wanting, or goes, gives its turn to the next.
 */

export const MOVING_FRAMES = 6

/** frames that hold a shader, in the order they asked */
const wanting = new Set<string>()
let allowed = new Set<string>()
const listeners = new Set<() => void>()

function allot(): void {
  const next = new Set([...wanting].slice(0, MOVING_FRAMES))
  const changed = next.size !== allowed.size || [...next].some((id) => !allowed.has(id))
  allowed = next
  if (changed) for (const listener of listeners) listener()
}

/** The frame holds a shader that may move (true), or no longer does or is gone (false). */
export function wantShaderMotion(id: string, wants: boolean): void {
  if (wants === wanting.has(id)) return
  if (wants) wanting.add(id)
  else wanting.delete(id)
  allot()
}

export function mayMoveShaders(id: string): boolean {
  return allowed.has(id)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Whether this frame's shaders may move; its component re-renders only when its own answer changes. */
export function useShaderMotion(id: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => mayMoveShaders(id),
    () => true,
  )
}

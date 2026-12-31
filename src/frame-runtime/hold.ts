/*
 * Hold animations during zoom to avoid repainting at each scale. Set playback speed to zero because pause()
 * would override CSS animation-play-state. Only notify frames known to animate since a message wakes the frame.
 */

import { postToEditor } from './channel'

interface Held {
  animations: { animation: Animation; rate: number }[]
  svgs: SVGSVGElement[]
}

let held: Held | null = null
let told = false

function running(): Held {
  const animations = document
    .getAnimations()
    .filter((animation) => animation.playState === 'running' && animation.playbackRate !== 0)
    .map((animation) => ({ animation, rate: animation.playbackRate }))
  for (const { animation } of animations) animation.playbackRate = 0
  /* an SVG's animations run on its outermost <svg>'s clock */
  const svgs = [...document.querySelectorAll('svg')].filter(
    (svg) => !svg.parentElement?.closest('svg') && !svg.animationsPaused(),
  )
  for (const svg of svgs) svg.pauseAnimations()
  return { animations, svgs }
}

function holdNew(): void {
  if (!held) return
  /* elements replaced while parked are gone: no need to resume them */
  held.animations = held.animations.filter(({ animation }) => animation.playState !== 'idle')
  held.svgs = held.svgs.filter((svg) => svg.isConnected)
  const added = running()
  held.animations.push(...added.animations)
  held.svgs.push(...added.svgs)
}

function tellAnimates(): void {
  if (held) holdNew()
  if (told) return
  told = true
  postToEditor({ type: 'doop:animates' })
}

export function installHold(): void {
  window.addEventListener('animationstart', tellAnimates, true)
  /* an SVG <animate>'s start, which does not bubble */
  window.addEventListener('beginEvent', tellAnimates, true)
}

export function setHeld(on: boolean): void {
  if (on === (held !== null)) return
  if (on) {
    held = running()
    return
  }
  const { animations, svgs } = held!
  held = null
  /* a speed the design set meanwhile is its own */
  for (const { animation, rate } of animations) if (animation.playbackRate === 0) animation.playbackRate = rate
  for (const svg of svgs) svg.unpauseAnimations()
}

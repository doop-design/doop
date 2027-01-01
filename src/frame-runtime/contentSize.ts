import { DOOP_ATTR } from '../../shared/doopAttrs'
import { bleed, designRect, frameHeight, frameWidth } from './bleed'
import { postToEditor } from './channel'
import type { FrameContentSize } from './protocol'
import { requestAnimationFrame } from './timers'

let last: FrameContentSize | null = null
let pending = 0

function measureContentSize(): FrameContentSize | null {
  const body = document.body
  const docEl = document.documentElement
  if (!body || !docEl || body.hasAttribute(DOOP_ATTR.canvasElement)) return null
  const vw = Math.max(1, Math.round(frameWidth()))
  const vh = Math.max(1, Math.round(frameHeight()))
  let maxRight = Math.ceil(Math.max(docEl.scrollWidth, body.scrollWidth) - 2 * bleed)
  let maxBottom = Math.ceil(Math.max(docEl.scrollHeight, body.scrollHeight) - 2 * bleed)
  /* Inspect direct children too so body { overflow: hidden } still flags clipped content. */
  for (const child of Array.from(body.children)) {
    const style = getComputedStyle(child)
    if (style.display === 'none' || style.visibility === 'hidden') continue
    const r = designRect(child)
    if (r.width <= 0 && r.height <= 0) continue
    maxRight = Math.max(maxRight, Math.ceil(r.x + r.width + window.scrollX))
    maxBottom = Math.max(maxBottom, Math.ceil(r.y + r.height + window.scrollY))
  }
  const width = Math.max(0, maxRight)
  const height = Math.max(0, maxBottom)
  return {
    width,
    height,
    overflowsX: width > vw + 2,
    overflowsY: height > vh + 2,
  }
}

export function scheduleContentSize(): void {
  if (pending) return
  pending = requestAnimationFrame(() => {
    pending = 0
    const next = measureContentSize()
    if (!next) return
    if (
      last &&
      last.width === next.width &&
      last.height === next.height &&
      last.overflowsX === next.overflowsX &&
      last.overflowsY === next.overflowsY
    )
      return
    last = next
    postToEditor({ type: 'doop:content-size', ...next })
  })
}

export function installContentSize(): void {
  try {
    const ro = new ResizeObserver(scheduleContentSize)
    ro.observe(document.documentElement)
    if (document.body) ro.observe(document.body)
  } catch {
    /* resize and update hooks still report changes */
  }
  window.addEventListener('resize', scheduleContentSize)
  scheduleContentSize()
}

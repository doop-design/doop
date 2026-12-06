import { FRAME_DOCUMENTS_TAKE_ZOOM_AS_DENSITY } from './layoutZoom'
import { useStore } from './store'
import type { Frame } from '../../shared/types'

export const wheelPreviewEnabled =
  (import.meta.env.DEV || import.meta.env.DOOP_PREVIEW_FIXTURE) &&
  FRAME_DOCUMENTS_TAKE_ZOOM_AS_DENSITY &&
  typeof location !== 'undefined' &&
  new URLSearchParams(location.search).has('motionPreview')

type Job = () => void | Promise<void>
type Bounds = Pick<Frame, 'x' | 'y' | 'width' | 'height'>
const mounts = new Map<Job, Bounds>()
const captures = new Map<Job, Bounds>()
let timer = 0
let capturing = false
let lastInput = -Infinity
let lastStart = -Infinity
let pivot: { x: number; y: number } | undefined

type ZoomListener = (zoom: number, refine: boolean) => void
const zoomListeners = new Map<ZoomListener, Bounds>()

export function trackPreviewZoom(frame: Bounds, listener: ZoomListener) {
  zoomListeners.set(listener, frame)
  listener(useStore.getState().viewport.zoom, false)
  return () => zoomListeners.delete(listener)
}

export function syncPreviewZoom(zoom: number, settledWheel = false) {
  const viewport = useStore.getState().viewport
  const x = ((pivot?.x ?? innerWidth / 2) - viewport.x) / zoom
  const y = ((pivot?.y ?? innerHeight / 2) - viewport.y) / zoom
  for (const [listener, frame] of zoomListeners) {
    const refine =
      settledWheel &&
      zoom >= 1 &&
      x >= frame.x &&
      x <= frame.x + frame.width &&
      y >= frame.y &&
      y <= frame.y + frame.height
    listener(zoom, refine)
  }
}

export function notePreviewWheel(x: number, y: number) {
  lastInput = performance.now()
  pivot = { x, y }
}

export function previewInputDelay() {
  return Math.max(0, lastInput + 120 - performance.now())
}

function schedule() {
  const canMount = mounts.size > 0 && captures.size < 3
  if (timer || (!canMount && (!captures.size || capturing))) return
  const now = performance.now()
  const delay = Math.min(previewInputDelay(), lastStart + 300 - now)
  timer = window.setTimeout(run, Math.max(24, delay))
}

function run() {
  timer = 0
  const now = performance.now()
  if (previewInputDelay() && now - lastStart < 300) {
    schedule()
    return
  }
  const queue = !capturing && captures.size ? captures : mounts
  const vp = useStore.getState().viewport
  const x = ((pivot?.x ?? innerWidth / 2) - vp.x) / vp.zoom
  const y = ((pivot?.y ?? innerHeight / 2) - vp.y) / vp.zoom
  let best: Job | undefined
  let distance = Infinity
  for (const [job, frame] of queue) {
    const dx = Math.max(frame.x - x, 0, x - frame.x - frame.width)
    const dy = Math.max(frame.y - y, 0, y - frame.y - frame.height)
    const squared = dx * dx + dy * dy
    if (squared < distance) {
      distance = squared
      best = job
      if (distance === 0) break
    }
  }
  if (!best) return
  queue.delete(best)
  lastStart = now
  if (queue === captures) {
    capturing = true
    void Promise.resolve(best()).finally(() => {
      capturing = false
      schedule()
    })
  } else {
    void best()
  }
  schedule()
}

export function queuePreviewWork(kind: 'mount' | 'capture', frame: Bounds, job: Job) {
  const queue = kind === 'mount' ? mounts : captures
  queue.set(job, frame)
  schedule()
  return () => {
    queue.delete(job)
  }
}

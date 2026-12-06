import { useLayoutEffect, useRef } from 'react'
import type { Frame } from '../../shared/types'

/* Only one live document is serialized and rasterized at a time. Frames that
   leave the viewport margin before their turn leave the queue too. */
const waiting = new Set<() => Promise<void>>()
let scheduled = false

function schedule() {
  if (scheduled || !waiting.size) return
  scheduled = true
  const next = () => {
    const job = waiting.values().next().value
    if (job) waiting.delete(job)
    void Promise.resolve(job?.()).finally(() => {
      scheduled = false
      schedule()
    })
  }
  if (typeof requestIdleCallback === 'function') requestIdleCallback(next)
  else window.setTimeout(next, 100)
}

export function FrameBacking({ frame, pixelBudget }: { frame: Frame; pixelBudget: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const { id, width, height, html } = frame
  useLayoutEffect(() => {
    const paper = ref.current
    if (!paper) return
    const controller = new AbortController()
    let url: string | undefined
    const capture = async () => {
      observer.disconnect()
      try {
        const scale = Math.min(1, 768 / Math.max(width, height), Math.sqrt(pixelBudget / (width * height)))
        const { rasterizeFrame } = await import('@/lib/frameRaster')
        controller.signal.throwIfAborted()
        const blob = await rasterizeFrame(
          { id, width, height, html },
          {
            type: 'jpeg',
            quality: 0.85,
            scale,
            liveBacking: true,
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
          },
        )
        if (controller.signal.aborted) return
        url = URL.createObjectURL(blob)
        const image = new Image()
        image.src = url
        await image.decode()
        if (!controller.signal.aborted) paper.style.backgroundImage = `url("${url}")`
      } catch {
        // A transparent document or an unreadable asset keeps its ordinary paper.
      }
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (controller.signal.aborted) return
        if (entry?.isIntersecting) {
          waiting.add(capture)
          schedule()
        } else waiting.delete(capture)
      },
      { rootMargin: '640px' },
    )
    observer.observe(paper)
    return () => {
      observer.disconnect()
      waiting.delete(capture)
      controller.abort()
      paper.style.removeProperty('background-image')
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, width, height, html, pixelBudget])
  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-frame-backing=""
      className="pointer-events-none absolute inset-0 bg-size-[100%_100%] bg-no-repeat"
    />
  )
}

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * A frame's rendered preview (`/i/<id>.jpg?preview`) filling whatever box it
 * is given, with the two states a box must be able to show instead: nothing
 * to preview (`empty`), and a render that failed to load. A failed render
 * must look different from an empty canvas — silence here once made preview
 * outages undiagnosable — and the failure is remembered per frame id, so a
 * new preview frame retries rather than inheriting the old one's failure.
 */
export function FramePreview({
  frameId,
  empty = 'empty canvas',
  unavailable = 'preview unavailable',
  overviewRevision,
  className,
}: {
  frameId?: string | null
  unavailable?: ReactNode
  overviewRevision?: string
  /** what an empty box says; `null` for a plain blank (a tiny thumb) */
  empty?: ReactNode
  /** the fallback text's size and colour; the image itself always fills the box */
  className?: string
}) {
  const [shownRevision, setShownRevision] = useState(overviewRevision)
  useEffect(() => {
    if (overviewRevision === shownRevision) return
    const timer = window.setTimeout(() => setShownRevision(overviewRevision), 900)
    return () => window.clearTimeout(timer)
  }, [overviewRevision, shownRevision])
  const overview = overviewRevision !== undefined
  const variant = overview ? 'preview=frame' : 'preview'
  const src = frameId
    ? `/i/${frameId}.jpg?${variant}${shownRevision ? `&v=${encodeURIComponent(shownRevision)}` : ''}`
    : null
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const fallbackRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const well = fallbackRef.current
    if (!overview || !src || src !== failedSrc || !well) return
    const url = src
    let request: AbortController | undefined
    let timer: number | undefined

    async function recover(signal: AbortSignal) {
      try {
        const response = await fetch(url, { signal })
        if (response.ok) {
          const image = await createImageBitmap(await response.blob())
          image.close()
          if (!signal.aborted) setFailedSrc(null)
        } else if (response.status === 429 || response.status === 503) {
          const seconds = Number(response.headers.get('Retry-After')) || 60
          if (!signal.aborted) timer = window.setTimeout(() => void recover(signal), Math.max(1, seconds) * 1000)
        }
      } catch {
        return
      }
    }

    function cancel() {
      request?.abort()
      window.clearTimeout(timer)
    }
    const observer = new IntersectionObserver(([entry]) => {
      cancel()
      if (entry?.isIntersecting) {
        request = new AbortController()
        void recover(request.signal)
      }
    })
    observer.observe(well)
    return () => {
      cancel()
      observer.disconnect()
    }
  }, [overview, src, failedSrc])
  const fallback = (text: ReactNode) =>
    text === null ? null : (
      <span
        ref={fallbackRef}
        className={cn('grid h-full w-full place-items-center text-label text-ink-faint', className)}
      >
        {text}
      </span>
    )
  if (!src) return fallback(empty)
  if (failedSrc === src) return fallback(unavailable)
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      className={cn('h-full w-full', overview ? 'object-contain' : 'object-cover object-top')}
      onError={() => setFailedSrc(src)}
    />
  )
}

/** The well per size: xs sits in a table row or menu item, sm leads a list
 *  row, md is a strip tile that takes its column's width. */
const THUMB_SIZE = {
  xs: 'h-[22px] w-[34px]',
  sm: 'h-10 w-16',
  md: 'h-24 w-full',
} as const

type FrameThumbSize = keyof typeof THUMB_SIZE

/** What each size says when there is nothing to preview; xs is too small for words. */
const THUMB_EMPTY: Record<FrameThumbSize, ReactNode> = {
  xs: null,
  sm: 'empty',
  md: 'empty canvas',
}

/**
 * A `FramePreview` in a boxed well: the one thumbnail a list row, menu item
 * or frame strip shows, so every list draws the same corner, ring and fill.
 */
export function FrameThumb({
  frameId,
  size = 'sm',
  empty = THUMB_EMPTY[size],
  overviewRevision,
  unavailable,
  className,
}: {
  frameId?: string | null
  overviewRevision?: string
  unavailable?: ReactNode
  size?: FrameThumbSize
  /** what an empty well says; defaults per size, `null` for a plain blank */
  empty?: ReactNode
  /** placement only (margins, flex); the box comes from `size` */
  className?: string
}) {
  return (
    <span
      className={cn(
        'grid flex-none grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-row bg-paper-deep shadow-ring',
        THUMB_SIZE[size],
        className,
      )}
      aria-hidden
    >
      <FramePreview
        frameId={frameId}
        empty={empty}
        overviewRevision={overviewRevision}
        unavailable={unavailable}
        className="text-micro"
      />
    </span>
  )
}

import { memo, useLayoutEffect, useMemo } from 'react'
import type { Frame } from '../../../shared/types'
import { useCanvasFrame, usePageFramesIgnoringBoxes } from '../../lib/pages'
import { useStore } from '../../lib/store'
import { FrameFailed, FrameView, HiddenFrameView } from '../FrameView'
import { ErrorBoundary } from '../ui/error-boundary'
import { Pressable } from '../ui/pressable'

/* the order frames mount in: creation, then id (frames copied together
   share a creation time), neither of which ever changes */
function byCreation(a: Frame, b: Frame) {
  return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** Restack via z-index. Reordering iframe nodes can reload their documents. */
export const FrameStack = memo(function FrameStack({
  layoutZoom,
  onFollowLink,
  onDrawn,
}: {
  layoutZoom: number
  onFollowLink: (source: Frame, href: string) => void
  /** told the frames once their boxes are in (useParkedFrames) */
  onDrawn: (frames: readonly Frame[]) => void
}) {
  const frames = usePageFramesIgnoringBoxes()
  const pending = useStore((s) => s.pendingFrames)
  useLayoutEffect(() => onDrawn(frames), [frames, onDrawn])
  const mounted = useMemo(() => [...frames].sort(byCreation), [frames])
  const rank = useMemo(() => new Map(frames.map((f, i) => [f.id, i + 1])), [frames])
  return (
    <div className="absolute top-0 left-0 isolate">
      {mounted.map((f) => (
        <FrameSlot
          key={f.id}
          frame={f}
          stack={rank.get(f.id)}
          pending={!!pending[f.id]}
          layoutZoom={layoutZoom}
          onFollowLink={onFollowLink}
        />
      ))}
    </div>
  )
})

/** One frame's place on the stage: it subscribes to its own frame object so a
 *  box-only change redraws only the frame that moved. */
function FrameSlot({
  frame: snapshot,
  stack,
  pending,
  layoutZoom,
  onFollowLink,
}: {
  frame: Frame
  stack: number | undefined
  pending: boolean
  layoutZoom: number
  onFollowLink: (source: Frame, href: string) => void
}) {
  const frame = useCanvasFrame(snapshot.id, snapshot)
  if (frame.hidden) return <HiddenFrameView frame={frame} stack={stack} />
  if (pending && !frame.html)
    return (
      <Pressable
        type="button"
        data-frame-pending={frame.id}
        aria-label={frame.name}
        className="absolute overflow-hidden bg-paper-deep/40 text-ink-faint"
        style={{
          left: frame.x,
          top: frame.y,
          width: frame.width,
          height: frame.height,
          zIndex: stack,
          transform: frame.rotation ? 'rotate(' + frame.rotation + 'deg)' : undefined,
        }}
        onClick={() => useStore.getState().select(frame.id)}
      >
        {frame.name}
      </Pressable>
    )
  return (
    /* one frame that fails to draw shows in its own box; the rest of
       the page keeps working. A new version of it gets a fresh try. */
    <ErrorBoundary resetKey={frame} fallback={(retry) => <FrameFailed frame={frame} stack={stack} retry={retry} />}>
      <FrameView frame={frame} stack={stack} layoutZoom={layoutZoom} onFollowLink={onFollowLink} />
    </ErrorBoundary>
  )
}

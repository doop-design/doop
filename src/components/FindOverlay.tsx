import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { Rect } from '../frame-runtime/types'
import { useCamera } from '../lib/camera'
import { useFindMarks } from '../lib/findMarks'
import { onFrameChange, requestFrame } from '../lib/frameBridge'
import { usePageCanvas } from '../lib/pages'

/* room around each match's box, in design px */
const PAD = 2

/* apart, so a camera step renders this alone and nothing while the find bar is closed */
function WorldGroup({ children }: { children: ReactNode }) {
  const { x, y, zoom } = useCamera((s) => s.viewport)
  return <g transform={`translate(${x} ${y}) scale(${zoom})`}>{children}</g>
}

/**
 * While ⌘F has a query, the canvas dims and every match stays lit: each frame
 * paints its matches (frame-runtime/findMarks.ts) and answers their boxes, and
 * this cuts those boxes out of a dark layer over the stage, in screen px.
 */
export function FindOverlay() {
  const marks = useFindMarks((s) => s.marks)
  const page = usePageCanvas()
  const frames = (page?.frames ?? []).filter((f) => !f.hidden)
  const frameIds = frames.map((f) => f.id).join(' ')
  /* React's ids carry characters a url(#…) reference would need escaped */
  const maskId = `find-mask-${useId().replace(/[^\w-]/g, '')}`
  const searching = !!marks?.query.trim()

  /* a frame that mounts or renders anew is asked again */
  const [changes, setChanges] = useState(0)
  useEffect(() => {
    if (!searching) return
    const offs = frameIds.split(' ').map((id) => onFrameChange(id, () => setChanges((n) => n + 1)))
    return () => offs.forEach((off) => off())
  }, [searching, frameIds])

  const [boxes, setBoxes] = useState<Record<string, Rect[]>>({})
  /* frames are told once when the search ends, so they drop their highlights */
  const highlighted = useRef(false)
  useEffect(() => {
    if (!searching && !highlighted.current) return
    highlighted.current = searching
    let stale = false
    const ids = frameIds ? frameIds.split(' ') : []
    void Promise.all(
      ids.map((id) =>
        requestFrame(id, 'doop:find-marks', {
          query: searching ? marks!.query : '',
          matchCase: marks?.matchCase ?? false,
          current: marks?.current?.frameId === id ? marks.current.n : null,
        }).then((reply) => [id, reply?.rects ?? []] as const),
      ),
    ).then((entries) => {
      if (!stale) setBoxes(Object.fromEntries(entries))
    })
    return () => {
      stale = true
    }
  }, [searching, marks, frameIds, changes])

  if (!searching) return null
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
      <defs>
        <mask id={maskId}>
          <rect width="100%" height="100%" fill="white" />
          <WorldGroup>
            {frames.map((f) => {
              const inFrame = (boxes[f.id] ?? []).filter(
                (r) => r.x + r.width > 0 && r.y + r.height > 0 && r.x < f.width && r.y < f.height,
              )
              if (!inFrame.length) return null
              const turn = f.rotation ? `rotate(${f.rotation} ${f.x + f.width / 2} ${f.y + f.height / 2})` : undefined
              return (
                <g key={f.id} transform={turn}>
                  {inFrame.map((r, i) => (
                    <rect
                      key={i}
                      x={f.x + r.x - PAD}
                      y={f.y + r.y - PAD}
                      width={r.width + 2 * PAD}
                      height={r.height + 2 * PAD}
                      rx={PAD}
                      fill="black"
                    />
                  ))}
                </g>
              )
            })}
          </WorldGroup>
        </mask>
      </defs>
      <rect width="100%" height="100%" fill="rgb(0 0 0 / 0.55)" mask={`url(#${maskId})`} />
    </svg>
  )
}

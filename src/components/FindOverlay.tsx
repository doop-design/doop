import { useEffect, useId, useState, type ReactNode } from 'react'
import type { Frame } from '../../shared/types'
import type { Rect } from '../frame-runtime/types'
import { useCamera } from '../lib/camera'
import { useFindMarks, type FindMarks } from '../lib/findMarks'
import { onFrameChange, requestFrame } from '../lib/frameBridge'
import { usePageCanvas } from '../lib/pages'

/* room around each match's box, in design px */
const PAD = 2

/* apart, so a camera step renders this alone and nothing while the find bar is closed */
function WorldGroup({ children }: { children: ReactNode }) {
  const { x, y, zoom } = useCamera((s) => s.viewport)
  return <g transform={`translate(${x} ${y}) scale(${zoom})`}>{children}</g>
}

/* One frame's matches, cut out where they are. Asked of the frame again whenever it renders or
   resizes, so an edit to one frame measures that frame alone. */
function FrameCutOuts({ frame, marks }: { frame: Frame; marks: FindMarks }) {
  const { id } = frame
  const { query, matchCase } = marks
  const current = marks.current?.frameId === id ? marks.current.place : null
  const [boxes, setBoxes] = useState<Rect[]>([])
  useEffect(() => {
    let asked = 0
    const ask = () => {
      const mine = ++asked
      void requestFrame(id, 'doop:find-marks', { query, matchCase, current }).then((reply) => {
        if (mine === asked) setBoxes(reply?.rects ?? [])
      })
    }
    ask()
    const off = onFrameChange(id, ask)
    return () => {
      asked = -1
      off()
    }
  }, [id, query, matchCase, current])
  /* the search is over: the frame drops its highlights */
  useEffect(() => () => void requestFrame(id, 'doop:find-marks', { query: '', matchCase: false, current: null }), [id])

  const inFrame = boxes.filter(
    (r) => r.x + r.width > 0 && r.y + r.height > 0 && r.x < frame.width && r.y < frame.height,
  )
  const turn = frame.rotation
    ? `rotate(${frame.rotation} ${frame.x + frame.width / 2} ${frame.y + frame.height / 2})`
    : undefined
  return (
    <g transform={turn} data-find-frame={id}>
      {inFrame.map((r, i) => (
        <rect
          key={i}
          x={frame.x + r.x - PAD}
          y={frame.y + r.y - PAD}
          width={r.width + 2 * PAD}
          height={r.height + 2 * PAD}
          rx={PAD}
          fill="black"
        />
      ))}
    </g>
  )
}

/**
 * While ⌘F has a query, the canvas dims and every match stays lit: each frame
 * paints its matches (frame-runtime/findMarks.ts) and answers their boxes, and
 * this cuts those boxes out of a dark layer over the stage, in screen px.
 */
export function FindOverlay() {
  const marks = useFindMarks((s) => s.marks)
  const page = usePageCanvas()
  /* React's ids carry characters a url(#…) reference would need escaped */
  const maskId = `find-mask-${useId().replace(/[^\w-]/g, '')}`

  if (!marks?.query.trim()) return null
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
      <defs>
        <mask id={maskId}>
          <rect width="100%" height="100%" fill="white" />
          <WorldGroup>
            {(page?.frames ?? [])
              .filter((f) => !f.hidden)
              .map((f) => (
                <FrameCutOuts key={f.id} frame={f} marks={marks} />
              ))}
          </WorldGroup>
        </mask>
      </defs>
      <rect width="100%" height="100%" fill="rgb(0 0 0 / 0.55)" mask={`url(#${maskId})`} />
    </svg>
  )
}

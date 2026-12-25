import { memo, useEffect, useId, useState, type ReactNode } from 'react'
import type { Frame } from '../../shared/types'
import type { Rect } from '../frame-runtime/types'
import { useCamera } from '../lib/camera'
import type { FindOptions, TextPlace } from '../../shared/textMatch'
import { useFindMarks } from '../lib/findMarks'
import { onFrameChange, requestFrame } from '../lib/frameBridge'
import { usePageCanvas } from '../lib/pages'
import { useStore } from '../lib/store'

/* room around each match's box, in design px */
const PAD = 2

/* apart, so a camera step renders this alone and nothing while Find lists no text */
function WorldGroup({ children }: { children: ReactNode }) {
  const { x, y, zoom } = useCamera((s) => s.viewport)
  return <g transform={`translate(${x} ${y}) scale(${zoom})`}>{children}</g>
}

/* One frame's matches, cut out where they are. Asked of the frame again whenever it renders or
   resizes, so an edit to one frame measures that frame alone. */
const FrameCutOuts = memo(function FrameCutOuts({
  frame,
  query,
  options,
  current,
  lit,
}: {
  frame: Frame
  query: string
  options: FindOptions
  current: TextPlace | null
  /** a layer or the frame itself is the result: the whole frame stays lit */
  lit: boolean
}) {
  const { id } = frame
  const [boxes, setBoxes] = useState<Rect[]>([])
  useEffect(() => {
    let asked = 0
    const ask = () => {
      const mine = ++asked
      void requestFrame(id, 'doop:find-marks', { query, options, current }).then((reply) => {
        if (mine === asked) setBoxes(reply?.rects ?? [])
      })
    }
    ask()
    const off = onFrameChange(id, ask)
    return () => {
      asked = -1
      off()
    }
  }, [id, query, options, current])
  /* the search is over: the frame drops its highlights */
  useEffect(() => () => void requestFrame(id, 'doop:find-marks', { query: '', options: {}, current: null }), [id])

  const inFrame = boxes.filter(
    (r) => r.x + r.width > 0 && r.y + r.height > 0 && r.x < frame.width && r.y < frame.height,
  )
  const turn = frame.rotation
    ? `rotate(${frame.rotation} ${frame.x + frame.width / 2} ${frame.y + frame.height / 2})`
    : undefined
  return (
    <g transform={turn} data-find-frame={id}>
      {lit && <rect x={frame.x} y={frame.y} width={frame.width} height={frame.height} fill="black" />}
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
})

/**
 * While Find lists text, the canvas dims and every match stays lit: each frame
 * paints its matches (frame-runtime/findMarks.ts) and answers their boxes, and
 * this cuts those boxes out of a dark layer over the stage, in screen px.
 */
export function FindOverlay() {
  const marks = useFindMarks((s) => s.marks)
  const uiHidden = useStore((s) => s.uiHidden)
  const page = usePageCanvas()
  /* React's ids carry characters a url(#…) reference would need escaped */
  const maskId = `find-mask-${useId().replace(/[^\w-]/g, '')}`

  /* ⌘. shows the canvas with nothing over it */
  if (!marks?.query.trim() || uiHidden) return null
  const { query, options, current } = marks
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
      <defs>
        <mask id={maskId}>
          <rect width="100%" height="100%" fill="white" />
          <WorldGroup>
            {(page?.frames ?? [])
              .filter((f) => !f.hidden)
              .map((f) => {
                const picked = current?.frameId === f.id ? current : null
                return (
                  <FrameCutOuts
                    key={f.id}
                    frame={f}
                    query={query}
                    options={options}
                    current={picked?.place ?? null}
                    lit={!!picked && !picked.place}
                  />
                )
              })}
          </WorldGroup>
        </mask>
      </defs>
      <rect width="100%" height="100%" fill="rgb(0 0 0 / 0.55)" mask={`url(#${maskId})`} />
    </svg>
  )
}

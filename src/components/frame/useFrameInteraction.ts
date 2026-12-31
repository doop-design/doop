import { useEffect } from 'react'
import type { FrameMessage } from '../../frame-runtime/protocol'
import { onFrameMessage } from '../../lib/frameBridge'
import type { FrameSession } from '../../lib/frameSession'
import { followInteraction, followLink, stopInteract } from '../../lib/frameInteraction'
import { useSessionState } from './useFrameSession'

/** Turns a selected frame's document into a live, interactive preview: the runtime's prototype triggers on, the
 *  iframe takes the pointer and the keyboard like a real app, and its scripts, transitions and scrolling run in
 *  place. Only one frame at a time is interacting; selecting another frame or leaving ends it. */
export function useFrameInteraction({
  frameId,
  session,
  iframeRef,
  interacting,
}: {
  frameId: string
  session: FrameSession
  iframeRef: React.RefObject<HTMLIFrameElement | null>
  interacting: boolean
}) {
  const ready = useSessionState(session, (s) => s.ready)
  const shown = useSessionState(session, (s) => s.shown)

  useEffect(() => {
    if (!ready) return
    session.tell({ type: 'doop:proto', on: interacting, hints: true })
  }, [session, ready, shown, interacting])

  useEffect(() => {
    if (!interacting) return
    if (ready) iframeRef.current?.focus({ preventScroll: true })
    const off = onFrameMessage(
      () => iframeRef.current?.contentWindow,
      (data: FrameMessage) => {
        if (data.type === 'doop:proto-action') followInteraction(frameId, data.interaction)
        else if (data.type === 'doop:proto-link') followLink(frameId, data.href)
        else if (data.type === 'doop:esc') stopInteract()
      },
    )
    return off
  }, [frameId, ready, interacting, iframeRef])

  useEffect(() => {
    if (!interacting) return
    const iframe = iframeRef.current
    return () => {
      if (iframe && document.activeElement === iframe) iframe.blur()
    }
  }, [interacting, iframeRef])
}

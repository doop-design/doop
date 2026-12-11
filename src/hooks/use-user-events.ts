import { useEffect, useRef } from 'react'
import type { UserEvent } from '../../shared/userEvents'

type Listener = (event: UserEvent) => void

/* One stream per page, however many parts of it listen: a browser holds few
   connections to one server, and each listener only needs the pings. */
const listeners = new Set<Listener>()
let source: EventSource | null = null

function tell(event: UserEvent) {
  for (const listener of listeners) listener(event)
}

function connect() {
  source = new EventSource('/api/me/events')
  source.onopen = () => tell({ type: 'canvases' })
  source.onmessage = (ev: MessageEvent<string>) => {
    let event: UserEvent
    try {
      event = JSON.parse(ev.data) as UserEvent
    } catch {
      return /* a malformed line is not worth breaking the page over */
    }
    tell(event)
  }
}

/**
 * Listens to the signed-in user's push channel (`GET /api/me/events`) while
 * mounted and `enabled`. `onEvent` also fires with `{ type: 'canvases' }`
 * every time the stream opens, the first time included, and when a listener
 * joins a stream already open: a ping sent before the server registered the
 * stream (or while it was down) is gone, so the page refetches to catch up.
 * Every listener on the page shares one stream.
 */
export function useUserEvents(onEvent: Listener, enabled = true): void {
  const handler = useRef(onEvent)
  useEffect(() => {
    handler.current = onEvent
  })

  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return
    const listener: Listener = (event) => handler.current(event)
    listeners.add(listener)
    if (!source) connect()
    else if (source.readyState === EventSource.OPEN) listener({ type: 'canvases' })
    return () => {
      listeners.delete(listener)
      if (listeners.size || !source) return
      source.close()
      source = null
    }
  }, [enabled])
}

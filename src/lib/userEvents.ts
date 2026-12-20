import type { UserEvent } from '../../shared/userEvents'

/* Home and the desktop relay share a single connection across navigation.
   A different signed-in account always opens a fresh stream. */
const streams = new Map<string, { source: EventSource; listeners: number }>()

export function subscribeUserEvents(userId: string, type: UserEvent['type'], notify: () => void) {
  if (typeof EventSource === 'undefined') return () => {}
  let stream = streams.get(userId)
  if (!stream) {
    stream = { source: new EventSource('/api/me/events'), listeners: 0 }
    streams.set(userId, stream)
  }
  const { source } = stream
  stream.listeners++
  const receive = (message: MessageEvent<string>) => {
    let event: UserEvent
    try {
      event = JSON.parse(message.data) as UserEvent
    } catch {
      return
    }
    if (event?.type === type) notify()
  }
  /* Catch up on pings missed while the stream was opening or reconnecting. */
  source.addEventListener('open', notify)
  source.addEventListener('message', receive)
  return () => {
    source.removeEventListener('open', notify)
    source.removeEventListener('message', receive)
    if (--stream.listeners === 0) {
      source.close()
      streams.delete(userId)
    }
  }
}

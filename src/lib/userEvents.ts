import type { UserEvent } from '../../shared/userEvents'

type Listener = { type: UserEvent['type']; notify: () => void }
const RETRY_MS = 5000

const streams = new Map<string, UserStream>()

class UserStream {
  readonly listeners = new Set<Listener>()
  private source?: EventSource
  private retry?: ReturnType<typeof setTimeout>
  private delay = RETRY_MS

  connect() {
    if (this.source && this.source.readyState !== EventSource.CLOSED) return
    clearTimeout(this.retry)
    let source: EventSource
    try {
      source = new EventSource('/api/me/events')
    } catch {
      return
    }
    this.source = source
    source.addEventListener('open', () => {
      if (this.source !== source) return
      this.delay = RETRY_MS
      for (const listener of this.listeners) listener.notify()
    })
    source.addEventListener('message', (message) => {
      if (this.source !== source) return
      let event: UserEvent
      try {
        event = JSON.parse(message.data) as UserEvent
      } catch {
        return
      }
      for (const listener of this.listeners) if (event?.type === listener.type) listener.notify()
    })
    source.addEventListener('error', () => {
      // EventSource retries CONNECTING streams itself, but a proxy 503 can leave it CLOSED.
      if (this.source !== source || source.readyState !== EventSource.CLOSED) return
      this.source = undefined
      this.retry = setTimeout(() => this.connect(), this.delay)
      this.delay = Math.min(this.delay * 2, 60000)
    })
  }

  close() {
    clearTimeout(this.retry)
    this.source?.close()
    this.source = undefined
  }
}

export function subscribeUserEvents(userId: string, type: UserEvent['type'], notify: () => void) {
  if (typeof EventSource === 'undefined') return () => {}
  const stream = streams.get(userId) ?? new UserStream()
  streams.set(userId, stream)
  const listener = { type, notify }
  stream.listeners.add(listener)
  stream.connect()
  return () => {
    if (stream.listeners.delete(listener) && !stream.listeners.size) {
      stream.close()
      streams.delete(userId)
    }
  }
}

import { useEffect, useRef } from 'react'
import type { UserEvent } from '../../shared/userEvents'
import { subscribeUserEvents } from '../lib/userEvents'

export function useUserEvents(userId: string | undefined, type: UserEvent['type'], onEvent: () => void): void {
  const handler = useRef(onEvent)
  useEffect(() => {
    handler.current = onEvent
  })

  useEffect(() => {
    if (userId) return subscribeUserEvents(userId, type, () => handler.current())
  }, [userId, type])
}

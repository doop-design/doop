import { useEffect, useEffectEvent } from 'react'
import { isRunShortcut, pressedKey } from '../../lib/keys'

/** ⌘S saves and ⌘⌥↩ runs, from the step fields too: neither chord types anything. */
export function useAutomationKeys({ save, run }: { save: () => unknown; run: (() => unknown) | undefined }): void {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (pressedKey(e) === 's' && (e.metaKey || e.ctrlKey) && !e.altKey) {
      e.preventDefault()
      void save()
    } else if (isRunShortcut(e)) {
      e.preventDefault()
      if (!e.repeat) void run?.()
    }
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])
}

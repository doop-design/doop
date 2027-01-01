import { useState } from 'react'

const KEY = 'doop.automations.runs'

/** Whether the runs panel is open, remembered like the canvas side panel. */
export function useRunsOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(KEY) !== 'closed'
    } catch {
      return true
    }
  })
  function remember(next: boolean) {
    setOpen(next)
    try {
      localStorage.setItem(KEY, next ? 'open' : 'closed')
    } catch {
      /* private mode */
    }
  }
  return [open, remember]
}

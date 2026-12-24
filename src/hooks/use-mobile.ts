import { useSyncExternalStore } from 'react'

/* `max-md:` in JS, written as Tailwind writes it from --breakpoint-md in
   styles.css: below this the dashboard hides its sidebar, and the canvas leaves
   its wide layout. Change both together, and keep the rem and the `<`: a px or
   `max-width` query parts from `md:` at the boundary, or for anyone with a
   larger browser font size. */
export const MOBILE_QUERY = '(width < 56.3125rem)'

/* Tailwind's `sm:`. `dense:` in styles.css is this file's "not a phone" in CSS:
   change the two together. */
const PHONE_WIDTH_QUERY = '(width < 40rem)'
const COARSE_POINTER_QUERY = '(pointer: coarse)'

/** How the canvas lays itself out:
 *  - wide: past the `md:` boundary, whatever the pointer
 *  - narrow: a desktop window too small for that (a split pane), 640 to 900px with a mouse or trackpad
 *  - phone: under 640px, or up to 900px on a touch screen */
export type CanvasLayout = 'phone' | 'narrow' | 'wide'

type MediaMatcher = (query: string) => Pick<MediaQueryList, 'matches'>

/** The canvas layout for the window as it is now (`wide` outside a browser). */
export function readCanvasLayout(matchMedia: MediaMatcher = (query) => window.matchMedia(query)): CanvasLayout {
  try {
    if (!matchMedia(MOBILE_QUERY).matches) return 'wide'
    return matchMedia(PHONE_WIDTH_QUERY).matches || matchMedia(COARSE_POINTER_QUERY).matches ? 'phone' : 'narrow'
  } catch {
    return 'wide'
  }
}

/** Calls back with the new layout each time it changes; returns the unsubscribe. */
export function subscribeCanvasLayout(onChange: (layout: CanvasLayout) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const queries = [MOBILE_QUERY, PHONE_WIDTH_QUERY, COARSE_POINTER_QUERY].map((query) => window.matchMedia(query))
  let current = readCanvasLayout()
  const sync = () => {
    const next = readCanvasLayout()
    if (next === current) return
    current = next
    onChange(next)
  }
  for (const query of queries) query.addEventListener('change', sync)
  return () => {
    for (const query of queries) query.removeEventListener('change', sync)
  }
}

/** The canvas layout, kept current as the window or the pointer changes. */
export function useCanvasLayout(): CanvasLayout {
  return useSyncExternalStore(subscribeCanvasLayout, readCanvasLayout, () => 'wide')
}

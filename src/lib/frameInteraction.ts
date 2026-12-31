import type { Interaction } from '../../shared/prototype'
import { resolveFrameLink } from './elementLink'
import { sanitizeInteraction } from './prototypePlayer'
import { useStore } from './store'
import { loadFramePages } from './ws'

/* In-place interaction: one selected frame at a time is live in the canvas
   and its prototype triggers run there. Frames visited through navigate or
   overlay interactions stack up so Back returns to the frame before. */

let history: string[] = []

function startInteract(frameId: string): void {
  const s = useStore.getState()
  if (s.interactingId !== frameId) history = []
  if (s.tool !== 'select') s.setTool('select')
  if (s.selectedId !== frameId || s.selectedIds.length !== 1) s.select(frameId)
  useStore.getState().setInteracting(frameId)
}

export function stopInteract(): void {
  history = []
  if (useStore.getState().interactingId !== null) useStore.getState().setInteracting(null)
}

export function toggleInteract(frameId: string): void {
  if (useStore.getState().interactingId === frameId) stopInteract()
  else startInteract(frameId)
}

function go(frameId: string): boolean {
  const s = useStore.getState()
  const frame = s.canvas?.frames.find((f) => f.id === frameId && !f.hidden)
  if (!frame) return false
  if (s.selectedId !== frameId || s.selectedIds.length !== 1) s.select(frameId)
  useStore.getState().requestFlyTo(frameId)
  /* A target on another page has no HTML here until its page loads: select the page first, then interact once its
     document is ready. An unloaded frame is still a real target, not a missing one. */
  const interact = () => {
    const now = useStore.getState()
    if (now.selectedId !== frameId || !now.canvas?.frames.some((f) => f.id === frameId && !f.hidden)) return
    now.setInteracting(frameId)
  }
  if (frame.html) interact()
  else void loadFramePages([frameId]).then(interact, () => {})
  return true
}

/** A link clicked inside an interacting frame: canvas frame links move interaction there, absolute web links open
 *  in a tab, and a design's relative placeholder links do nothing. */
export function followLink(senderFrameId: string, href: string): void {
  const canvas = useStore.getState().canvas
  if (!canvas) return
  const raw = href.trim()
  const target = resolveFrameLink(canvas, raw)
  if (target?.kind === 'frame') {
    history.push(senderFrameId)
    if (!go(target.frame.id)) history.pop()
    return
  }
  if (target?.kind === 'web' && /^https?:\/\//i.test(raw)) window.open(target.url, '_blank', 'noopener,noreferrer')
}

export function followInteraction(senderFrameId: string, raw: unknown): void {
  const interaction: Interaction | null = sanitizeInteraction(raw)
  if (!interaction) return
  switch (interaction.action) {
    case 'url':
      if (interaction.target) window.open(interaction.target, '_blank', 'noopener,noreferrer')
      return
    case 'navigate':
    case 'overlay':
    case 'swap-overlay':
      if (interaction.target && interaction.target !== senderFrameId) {
        history.push(senderFrameId)
        if (!go(interaction.target)) history.pop()
      }
      return
    case 'back':
    case 'close-overlay': {
      const previous = history.pop()
      if (previous && !go(previous)) history = []
      return
    }
    case 'scroll-to':
      /* the runtime scrolls the frame's own document */
      return
  }
}

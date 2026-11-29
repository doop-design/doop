import { PROTO_SELECTOR } from '../../shared/prototype'
import type { OverlayAnchor } from '../lib/prototypePlayer'

const ids = new WeakMap<Element, number>()
let nextId = 0
let lastTrigger: Element | undefined
let animation: number | undefined

type ProjectedProperty = 'top' | 'right' | 'bottom' | 'left' | 'transform' | 'perspectiveOrigin'

// One synchronous layout read. Temporary animation effects leave authored
// transitions running. An inline override is needed only if !important wins.
function project(el: Element, property: ProjectedProperty, value: string, undo: (() => void)[]) {
  const before = getComputedStyle(el)[property]
  if (before === value) return
  const key = { [property]: value }
  const animation = el.animate([key, key], { duration: 0, fill: 'both' })
  undo.push(() => animation.cancel())
  if (getComputedStyle(el)[property] !== before || !(el instanceof HTMLElement || el instanceof SVGElement)) return
  const style = el.getAttribute('style')
  undo.push(() => (style === null ? el.removeAttribute('style') : el.setAttribute('style', style)))
  // Use the attribute API for both writes so CSSOM cannot re-create an empty
  // style attribute on an element that originally matched :not([style]).
  const override = document.createElement('span').style
  override.cssText = style ?? ''
  override.setProperty(property === 'perspectiveOrigin' ? 'perspective-origin' : property, value, 'important')
  el.setAttribute('style', override.cssText)
}

function hasContainment(style: CSSStyleDeclaration) {
  return (
    style.contain !== 'none' ||
    style.contentVisibility === 'auto' ||
    style.contentVisibility === 'hidden' ||
    style.containerType.includes('size')
  )
}

function stickyScrollport(el: Element) {
  for (let node = el.parentElement; node && node !== document.scrollingElement; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (!/(auto|scroll|hidden|overlay)/.test(style.overflowX + ' ' + style.overflowY)) continue
    if (node === document.body) {
      // A visible-overflow root propagates the body's overflow to the viewport,
      // unless the root or body establishes containment (CSS Overflow §3.3).
      const root = getComputedStyle(document.documentElement)
      if (root.overflow === 'visible' && !hasContainment(root) && !hasContainment(style))
        return document.scrollingElement
    }
    return node
  }
  return document.scrollingElement
}

function projectSticky(el: Element, style: CSSStyleDeclaration, undo: (() => void)[]) {
  const port = stickyScrollport(el)
  if (!port) return
  // Shift the sticky limits by the same amount as the content. The browser
  // then applies the constraints it would apply at scroll zero, including
  // the containing block's far edge, without moving the scroller itself.
  const shifts = { top: -port.scrollTop, right: port.scrollLeft, bottom: port.scrollTop, left: -port.scrollLeft }
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const shift = shifts[side]
    if (shift && style[side] !== 'auto') project(el, side, `${parseFloat(style[side]) + shift}px`, undo)
  }
}

function openingOrigin(el: Element) {
  const undo: (() => void)[] = []
  let x = 0
  let y = 0
  try {
    for (let node: Element | null = el; node;) {
      const style = getComputedStyle(node)
      if (style.position === 'sticky') projectSticky(node, style, undo)
      // Plain scroll vectors add directly. At a transformed coordinate system
      // let layout project the local translation before accumulating outer scroll.
      if (
        (x || y) &&
        (style.transform !== 'none' ||
          style.scale !== 'none' ||
          style.rotate !== 'none' ||
          style.perspective !== 'none' ||
          (parseFloat(style.zoom) || 1) !== 1)
      ) {
        if (style.perspective !== 'none') {
          const [ox = 0, oy = 0] = style.perspectiveOrigin.split(' ').map(parseFloat)
          project(node, 'perspectiveOrigin', `${ox - x}px ${oy - y}px`, undo)
        }
        const matrix = new DOMMatrix(style.transform === 'none' ? undefined : style.transform)
        project(node, 'transform', matrix.translate(x, y).toString(), undo)
        x = y = 0
      }
      // An out-of-flow box skips scrollers outside its containing block.
      // A viewport-fixed box has no offset parent.
      const positioned = style.position === 'absolute' || style.position === 'fixed'
      node = positioned && node instanceof HTMLElement ? node.offsetParent : node.parentElement
      if (node) {
        x += node.scrollLeft
        y += node.scrollTop
      }
    }
    const rect = el.getBoundingClientRect()
    return { x: rect.left + x, y: rect.top + y }
  } finally {
    for (const restore of undo.reverse()) restore()
  }
}

function viewportPoint(el: Element, id: number): OverlayAnchor {
  const rect = el.getBoundingClientRect()
  return { id, x: rect.left, y: rect.top }
}

export function openOverlayAnchor(el: Element, position: { x: number; y: number }) {
  const origin = openingOrigin(el)
  const id = ids.get(el) ?? ++nextId
  ids.set(el, id)
  lastTrigger = el
  // The playback message carries the menu's offset from the live trigger.
  // The authored coordinates in the frame HTML remain in document space.
  return { anchor: viewportPoint(el, id), position: { x: position.x - origin.x, y: position.y - origin.y } }
}

export function watchOverlayAnchor(id: unknown): void {
  if (animation !== undefined) cancelAnimationFrame(animation)
  animation = undefined
  if (typeof id !== 'number') {
    lastTrigger = undefined
    return
  }
  // Several actions can reach the player before its covered-screen switch
  // comes back. Follow the accepted action's element, including after a reorder.
  const el =
    lastTrigger && ids.get(lastTrigger) === id
      ? lastTrigger
      : Array.from(document.querySelectorAll(PROTO_SELECTOR)).find((candidate) => ids.get(candidate) === id)
  lastTrigger = undefined
  if (!el) return

  let previous: OverlayAnchor | undefined
  const sample = () => {
    if (!el.isConnected) return
    const anchor = viewportPoint(el, id)
    if (!previous || anchor.x !== previous.x || anchor.y !== previous.y) {
      parent.postMessage({ type: 'doop:proto-anchor', anchor }, '*')
      previous = anchor
    }
    animation = requestAnimationFrame(sample)
  }
  sample()
}

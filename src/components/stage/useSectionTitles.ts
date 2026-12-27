import { useLayoutEffect, useRef } from 'react'
import { DEFAULT_SECTION_PADDING } from '../../../shared/sectionGeometry'
import type { CanvasSection } from '../../../shared/types'
import { useCamera } from '../../lib/camera'

type Title = { node: HTMLElement; section: CanvasSection; width: number }
const GAP = 8
const ROW = 28 + GAP

function positionTitles(titles: Title[], zoom: number) {
  const placed = []
  for (const { node, section, width } of titles) {
    const anchor = section.x * zoom
    let x = anchor
    let y = section.y * zoom - Math.max(ROW, 60 - (section.padding ?? DEFAULT_SECTION_PADDING) * zoom)
    // Slide beside a neighbour only while the label still covers its own corner.
    for (const other of placed) {
      if (Math.abs(y - other.y) >= ROW || section.x + section.width > other.section.x) continue
      if (other.x - GAP >= anchor) x = Math.min(x, other.x - GAP - width)
    }
    for (const other of placed) {
      if (x < other.x + other.width + GAP && x + width + GAP > other.x) y = Math.min(y, other.y - ROW)
    }
    placed.push({ x, y, width, section })
    node.style.transform = `translate(${x}px,${y}px)`
  }
}

export function useSectionTitles(sections: readonly CanvasSection[], layer: HTMLElement | null) {
  const container = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = container.current
    if (!root || !sections.length) return
    const byNode = new Map<Element, Title>()
    const titles = sections.map((section, index) => {
      const node = root.children[index] as HTMLElement
      const title = { node, section, width: node.offsetWidth }
      byNode.set(node, title)
      return title
    })
    // Place inner titles first so a crowded stack pushes its parents up.
    titles.sort(({ section: a }, { section: b }) => b.y - a.y || b.x - a.x || a.width * a.height - b.width * b.height)
    const update = () => positionTitles(titles, useCamera.getState().viewport.zoom)
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) byNode.get(entry.target)!.width = entry.contentRect.width
      update()
    })
    // Offscreen controls should not take keyboard focus when tabbing through the canvas.
    const visibility = new IntersectionObserver((entries) => {
      for (const entry of entries) (entry.target as HTMLElement).inert = !entry.isIntersecting
    })
    for (const { node } of titles) {
      observer.observe(node)
      visibility.observe(node)
    }
    update()
    const unsubscribe = useCamera.subscribe(({ viewport }, previous) => {
      if (viewport.zoom !== previous.viewport.zoom) positionTitles(titles, viewport.zoom)
    })
    return () => {
      unsubscribe()
      observer.disconnect()
      visibility.disconnect()
    }
  }, [sections, layer])
  return container
}

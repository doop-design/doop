import { useLayoutEffect, useRef } from 'react'
import { DEFAULT_SECTION_PADDING } from '../../../shared/sectionGeometry'
import type { CanvasSection } from '../../../shared/types'
import { useCamera, type Viewport } from '../../lib/camera'
import { FIT_PAD, type StageInsets } from '../../lib/viewFit'

type Title = { node: HTMLElement; section: CanvasSection; width: number }
const GAP = 8
const ROW = 28 + GAP

function overlap(a: { x: number; width: number }, b: { x: number; width: number }) {
  return a.x < b.x + b.width + GAP && a.x + a.width + GAP > b.x
}

function positionTitles(
  titles: Iterable<Title>,
  viewport: Viewport,
  insets: Pick<StageInsets, 'left' | 'right' | 'top'>,
  width: number,
  height: number,
) {
  const { zoom } = viewport
  const hasRoom = width - insets.left - insets.right > FIT_PAD * 2
  const left = hasRoom ? insets.left + GAP : GAP
  const right = width - (hasRoom ? insets.right : 0) - GAP
  const top = insets.top + GAP
  const visible = []
  for (const title of titles) {
    const { section, node } = title
    const x = viewport.x + section.x * zoom
    const y = viewport.y + section.y * zoom
    const bottom = y + section.height * zoom
    const gap = Math.max(ROW, 60 - (section.padding ?? DEFAULT_SECTION_PADDING) * zoom)
    const hidden = x + section.width * zoom < left || bottom < top || x > right || y - gap > height
    node.style.visibility = hidden ? 'hidden' : ''
    if (hidden) continue
    visible.push({
      ...title,
      x: Math.max(left, Math.min(x, right - title.width)),
      y: Math.max(y - gap, top),
    })
  }

  visible.sort(
    (a, b) =>
      b.section.y - a.section.y ||
      b.section.x - a.section.x ||
      a.section.width * a.section.height - b.section.width * b.section.height,
  )
  for (let i = 0; i < visible.length; i++) {
    const title = visible[i]!
    for (let j = 0; j < i; j++) {
      const other = visible[j]!
      if (title.y <= other.y - ROW || !overlap(title, other)) continue
      const shifted = other.x - title.width - GAP
      if (title.section.x + title.section.width <= other.section.x && shifted >= left) {
        title.x = shifted
      } else title.y = other.y - ROW
    }
  }

  let nextX = left
  for (let i = visible.length - 1; i >= 0; i--) {
    const title = visible[i]!
    if (title.y <= top && nextX + title.width <= right) {
      title.x = Math.max(title.x, nextX)
      nextX = title.x + title.width + GAP
    }
    title.y = Math.max(title.y, top)
    for (let j = i + 1; j < visible.length; j++) {
      const other = visible[j]!
      if (overlap(title, other)) title.y = Math.max(title.y, other.y + ROW)
    }
    title.node.style.transform = `translate(${Math.round(title.x)}px,${Math.round(title.y)}px)`
  }
}

export function useSectionTitles(sections: readonly CanvasSection[], insets: StageInsets, layer: HTMLElement | null) {
  const container = useRef<HTMLDivElement>(null)
  const { left, right, top } = insets
  useLayoutEffect(() => {
    const root = container.current
    if (!root || !sections.length) return
    const titles = new Map<Element, Title>()
    let width = root.clientWidth
    let height = root.clientHeight
    const update = () =>
      positionTitles(titles.values(), useCamera.getState().viewport, { left, right, top }, width, height)
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const title = titles.get(entry.target)
        if (title) title.width = entry.contentRect.width
        else {
          width = entry.contentRect.width
          height = entry.contentRect.height
        }
      }
      update()
    })
    observer.observe(root)
    for (const [index, section] of sections.entries()) {
      const node = root.children[index] as HTMLElement
      titles.set(node, { node, section, width: node.offsetWidth })
      observer.observe(node)
    }
    update()
    const unsubscribe = useCamera.subscribe(update)
    return () => {
      unsubscribe()
      observer.disconnect()
    }
  }, [sections, layer, left, right, top])
  return container
}

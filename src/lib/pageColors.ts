import { parseColor, swatchValue } from './colorModel'
import { currentPageCanvas } from './pages'

const PAINT_SOURCE =
  /<style\b[^>]*>([\s\S]*?)<\/style>|\s(?:style|fill|stroke|color|stop-color|bgcolor)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
const COLOR_IN_SOURCE = /url\([^)]*\)|#[0-9a-f]{8}\b|#[0-9a-f]{6}\b|#[0-9a-f]{3,4}\b|rgba?\([^()]*\)|hsla?\([^()]*\)/gi

type Counts = Map<string, number>
const cache = new WeakMap<object, Counts>()

function count(source: string) {
  const counts: Counts = new Map()
  for (const [, sheet, double, single, bare] of source.matchAll(PAINT_SOURCE)) {
    const css = sheet ?? double ?? single ?? bare ?? ''
    for (const match of css.matchAll(COLOR_IN_SOURCE)) {
      if (/^url/i.test(match[0])) continue
      const color = parseColor(match[0])
      if (!color || color.a === 0) continue
      const key = swatchValue(color)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return counts
}

function palette(groups: Counts[], limit: number) {
  const counts: Counts = new Map()
  for (const group of groups) for (const [key, n] of group) counts.set(key, (counts.get(key) ?? 0) + n)
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([color]) => color)
}

export function loadPageColors(show: (colors: string[]) => void) {
  const frames = currentPageCanvas()?.frames ?? []
  const groups: Counts[] = []
  function scan() {
    const start = performance.now()
    while (groups.length < frames.length) {
      const frame = frames[groups.length]!
      let counts = cache.get(frame)
      if (!counts) {
        counts = count(frame.html ?? '')
        cache.set(frame, counts)
      }
      groups.push(counts)
      if (performance.now() - start >= 4) {
        timer = window.setTimeout(scan, 0)
        return
      }
    }
    show(palette(groups, 32))
  }
  let timer = window.setTimeout(scan, 0)
  return () => window.clearTimeout(timer)
}

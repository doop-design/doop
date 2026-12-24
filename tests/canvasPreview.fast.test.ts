import { expect, it } from 'vitest'
import { isCanvasElementHtml, pickPreviewFrame, preferredPreview, previewFrameOf } from '../shared/canvasPreview'
import { readingOrder } from '../shared/frameOrder'
import type { Canvas, Frame } from '../shared/types'

const STANDALONE = '<html><body data-doop-canvas-element="rect"><svg></svg></body></html>'

function frame(id: string, fields: Partial<Frame> = {}): Frame {
  return {
    id,
    canvasId: 'c',
    pageId: 'p1',
    name: id,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    html: '<p>frame</p>',
    createdAt: 1,
    updatedAt: 1,
    updatedBy: 'test',
    ...fields,
  }
}

function canvas(frames: Frame[], fields: Partial<Canvas> = {}): Canvas {
  return {
    id: 'c',
    name: 'Canvas',
    createdAt: 1,
    updatedAt: 1,
    pages: [
      { id: 'p1', name: 'Page 1' },
      { id: 'p2', name: 'Page 2' },
    ],
    frames,
    ...fields,
  }
}

const preview = (c: Canvas) => previewFrameOf(c, (f) => isCanvasElementHtml(f.html))

it('tells a standalone shape by its body tag alone', () => {
  expect(isCanvasElementHtml(STANDALONE)).toBe(true)
  expect(isCanvasElementHtml(STANDALONE.replace('<body', '<BODY class="a"'))).toBe(true)
  expect(isCanvasElementHtml('<body><p data-doop-canvas-element="rect"></p></body>')).toBe(false)
  expect(isCanvasElementHtml('<p data-doop-canvas-element="rect"></p>')).toBe(false)
  expect(isCanvasElementHtml('<body')).toBe(false)
})

it('previews the first frame of the first page, in reading order', () => {
  const c = canvas([
    frame('right', { x: 500 }),
    frame('below', { y: 400 }),
    frame('left', { x: 0, y: 10 }),
    frame('other-page', { pageId: 'p2', x: -900, y: -900 }),
  ])
  expect(preview(c)).toBe('left')
})

it('passes over hidden frames and standalone shapes', () => {
  const c = canvas([frame('shape', { html: STANDALONE }), frame('hidden', { hidden: true }), frame('kept', { x: 900 })])
  expect(preview(c)).toBe('kept')
})

it('goes to a later page when the first has nothing to show', () => {
  const c = canvas([frame('shape', { html: STANDALONE }), frame('second', { pageId: 'p2' })])
  expect(preview(c)).toBe('second')
})

it('shows a seeded demo frame only when the canvas has nothing else', () => {
  expect(preview(canvas([frame('welcome', { demo: true })]))).toBe('welcome')
  expect(preview(canvas([frame('welcome', { demo: true }), frame('mine', { x: 900 })]))).toBe('mine')
})

it('previews the picked thumbnail while that frame is there, hidden or not', () => {
  const frames = [frame('first'), frame('picked', { x: 900, hidden: true })]
  expect(preview(canvas(frames, { thumbnailFrameId: 'picked' }))).toBe('picked')
  expect(preview(canvas([frame('first')], { thumbnailFrameId: 'gone' }))).toBe('first')
})

it('previews nothing on a canvas without frames', () => {
  expect(preview(canvas([]))).toBeUndefined()
})

it('prefers a screen to banners, tiny annotations and tall strips on the same page', () => {
  const frames = [
    frame('banner', { width: 4520, height: 120 }),
    frame('note', { y: 200 }),
    frame('strip', { y: 400, width: 300, height: 2400 }),
    frame('screen', { y: 3000, width: 390, height: 844 }),
    frame('desktop', { y: 4000, width: 1440, height: 900 }),
  ]
  expect(preview(canvas(frames))).toBe('screen')
  expect(preview(canvas(frames, { thumbnailFrameId: 'banner' }))).toBe('banner')
  expect(preview(canvas(frames.slice(0, 3)))).toBe('banner')
})

it('picks what sorting every page into reading order picks', () => {
  let seed = 7
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const sorted = (c: Canvas, standalone: (f: Frame) => boolean | undefined) => {
    const pageOf = (f: Frame) =>
      Math.max(
        0,
        c.pages!.findIndex((page) => page.id === f.pageId),
      )
    const visible = c.frames.filter((f) => !f.hidden)
    for (const pool of [visible.filter((f) => !f.demo), visible])
      for (const page of [...new Set(pool.map(pageOf))].sort((a, b) => a - b)) {
        const onPage = pool.filter((f) => pageOf(f) === page)
        const unknown = onPage.filter((f) => standalone(f) === undefined)
        if (unknown.length) return { unknown }
        const ordered = readingOrder(onPage.filter((f) => !standalone(f)))
        if (ordered.length) return { frameId: (ordered.find(preferredPreview) ?? ordered[0]!).id }
      }
    return { frameId: undefined }
  }
  for (let round = 0; round < 3000; round++) {
    const frames = Array.from({ length: random(9) }, (_, i) =>
      frame(`f${i}`, {
        pageId: [undefined, 'p1', 'p2', 'gone'][random(4)],
        x: random(4) * 50,
        y: random(6) * 60,
        width: [0, 100, 300, 2000][random(4)],
        height: [0, 100, 300, 2000][random(4)],
        hidden: random(5) === 0,
        demo: random(3) === 0,
        html: ['shape', 'unread', 'frame', 'frame', 'frame'][random(5)],
      }),
    )
    const standalone = (f: Frame) => (f.html === 'unread' ? undefined : f.html === 'shape')
    const c = canvas(frames)
    expect(pickPreviewFrame(c, standalone)).toEqual(sorted(c, standalone))
  }
})

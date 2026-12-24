import { expect, it, vi } from 'vitest'
import { inspectFrames, problemsOnly } from '../server/frameInspections.ts'
import * as screenshot from '../server/screenshot.ts'
import type { FrameInspection } from '../server/screenshot.ts'
import { store } from '../server/store.ts'
import type { Frame } from '../shared/types.ts'

/** inspect_frame over many frames, with the renderer played by the test: what the answer keeps of each frame. */

const rendering = { now: 0, most: 0 }

vi.mock('../server/screenshot.ts', () => ({
  inspectFrame: async (frame: Frame): Promise<FrameInspection> => {
    rendering.most = Math.max(rendering.most, ++rendering.now)
    await new Promise((resolve) => setTimeout(resolve, 5))
    rendering.now--
    if (frame.name === 'Broken') throw new Error('Timed out inspecting the frame')
    const problems = frame.name.startsWith('Faulty')
      ? [{ type: 'clipped' as const, selector: 'p', rect: { x: 0, y: 0, width: 1, height: 1 }, detail: frame.html }]
      : []
    return {
      document: { title: frame.name, width: 400, height: 300, htmlChars: frame.html.length },
      design: { colors: [], backgrounds: [], fonts: [], fontSizes: [], radii: [], shadows: [], cssVariables: {} },
      elements: [],
      problems,
      problemCount: problems.length * 40,
    }
  },
}))

store.init([
  { id: 'many', name: 'Many', pages: [{ id: 'first', name: 'First' }], createdAt: 0, updatedAt: 0, frames: [] },
])

const frame = (name: string, pageId?: string): Frame => ({
  id: name.toLowerCase(),
  canvasId: 'many',
  name,
  html: `<p>${name}</p>`,
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  createdAt: 0,
  updatedAt: 0,
  updatedBy: 'alice',
  ...(pageId ? { pageId } : {}),
})

it('keeps only the frames with problems, counts every problem, and lists a frame that failed', async () => {
  const frames = [frame('Clean'), frame('Faulty one'), frame('Broken'), frame('Faulty two', 'second'), frame('Fine')]
  const checking = inspectFrames(frames)
  /* a frame edited while the others render is reported as it was when the call began */
  frames[1]!.pageId = 'second'
  frames[3]!.pageId = 'first'
  frames[3]!.name = 'Renamed'
  frames[3]!.html = '<p>edited since</p>'
  expect(await checking).toEqual({
    inspected: 4,
    withProblems: 2,
    problemCount: 80,
    frames: [
      {
        id: 'faulty one',
        name: 'Faulty one',
        pageId: 'first',
        problemCount: 40,
        problems: [expect.objectContaining({ type: 'clipped', detail: '<p>Faulty one</p>' })],
      },
      {
        id: 'faulty two',
        name: 'Faulty two',
        pageId: 'second',
        problemCount: 40,
        problems: [expect.objectContaining({ detail: '<p>Faulty two</p>' })],
      },
    ],
    failed: [{ id: 'broken', name: 'Broken', error: 'Timed out inspecting the frame' }],
  })
  expect(rendering.most).toBe(2)
})

it('finishes in-flight renders but skips queued frames after 30 seconds', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  const render = vi.spyOn(screenshot, 'inspectFrame')
  try {
    const checking = inspectFrames([frame('Clean'), frame('Faulty'), frame('Third'), frame('Fourth')])
    expect(render).toHaveBeenCalledTimes(2)
    clock.mockReturnValue(30_001)
    const report = await checking
    expect(render).toHaveBeenCalledTimes(2)
    expect(report).toMatchObject({
      inspected: 2,
      withProblems: 1,
      frames: [{ id: 'faulty' }],
      failed: [
        { id: 'third', error: expect.stringContaining('ran out of time') },
        { id: 'fourth', error: expect.stringContaining('ran out of time') },
      ],
    })
  } finally {
    render.mockRestore()
    clock.mockRestore()
  }
})

it('answers a clean set with no frames and nothing failed', async () => {
  expect(await inspectFrames([frame('Clean'), frame('Fine')])).toEqual({
    inspected: 2,
    withProblems: 0,
    problemCount: 0,
    frames: [],
  })
  expect(await inspectFrames([])).toEqual({ inspected: 0, withProblems: 0, problemCount: 0, frames: [] })
})

it('leaves the design summary and the automatic outline out of a short answer', () => {
  const inspection: FrameInspection = {
    document: { title: 'T', width: 1, height: 1, htmlChars: 1 },
    design: { colors: ['red'], backgrounds: [], fonts: [], fontSizes: [], radii: [], shadows: [], cssVariables: {} },
    elements: [
      {
        selector: 'p',
        tag: 'p',
        rect: { x: 0, y: 0, width: 1, height: 1 },
        style: { color: '', background: '', font: '', fontSize: '', fontWeight: '' },
      },
    ],
    unmatched: [{ selector: '.none', reason: 'no visible match' }],
    problems: [],
    problemCount: 0,
  }
  const { document, elements, unmatched, problems, problemCount } = inspection
  expect(problemsOnly(inspection, false)).toEqual({ document, problems, problemCount })
  expect(problemsOnly(inspection, true)).toEqual({ document, elements, unmatched, problems, problemCount })
})

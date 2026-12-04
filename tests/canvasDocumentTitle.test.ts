// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { useCanvasDocumentTitle } from '../src/lib/canvasDocumentTitle'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('tracks the loaded canvas and page, and restores the title when navigating away', () => {
  const root = createRoot(document.createElement('div'))
  const original = 'Doop'
  document.title = original
  const canvas = { id: 'one', name: 'Website', pages: [{ id: 'home', name: 'Home' }] }
  type TitleArgs = Parameters<typeof useCanvasDocumentTitle>
  function CanvasTitle({ args }: { args: TitleArgs }) {
    useCanvasDocumentTitle(...args)
    return null
  }
  const render = (...args: TitleArgs) => act(() => root.render(createElement(CanvasTitle, { args })))

  try {
    render(canvas, 'one', 'home')
    expect(document.title).toBe('Website — Doop')
    const pages = [...canvas.pages, { id: 'about', name: 'About' }]
    render({ ...canvas, pages }, 'one', 'about')
    expect(document.title).toBe('About · Website — Doop')
    render({ ...canvas, name: 'Site', pages }, 'one', 'home')
    expect(document.title).toBe('Home · Site — Doop')
    render({ ...canvas, name: 'Site', pages: [{ id: 'home', name: 'Start' }, pages[1]!] }, 'one', 'home')
    expect(document.title).toBe('Start · Site — Doop')
    render(canvas, 'two', 'home')
    expect(document.title).toBe(original)
    render({ id: 'two', name: 'Mobile' }, 'two', null)
    expect(document.title).toBe('Mobile — Doop')
  } finally {
    act(() => root.unmount())
  }
  expect(document.title).toBe(original)
})

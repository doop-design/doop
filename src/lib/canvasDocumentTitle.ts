import { useEffect } from 'react'
import { canvasPages } from '../../shared/pages'
import type { Canvas } from '../../shared/types'
import { isDesktopShell } from './shell'

export function useCanvasDocumentTitle(
  canvas: Pick<Canvas, 'id' | 'name' | 'pages'> | null,
  canvasId: string,
  activePageId: string | null,
) {
  const currentCanvas = canvas?.id === canvasId ? canvas : null
  const pages = currentCanvas ? canvasPages(currentCanvas) : []
  const page = pages.length > 1 ? pages.find(({ id }) => id === activePageId) : undefined
  const title = currentCanvas ? `${page ? `${page.name} · ` : ''}${currentCanvas.name} — Doop` : null

  useEffect(() => {
    if (!title || isDesktopShell()) return
    const previous = document.title
    document.title = title
    return () => {
      document.title = previous
    }
  }, [title])
}

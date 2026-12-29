import { useMemo } from 'react'
import type { Frame } from '../../shared/types'
import { commitFrameBatch } from '../lib/frameMutations'
import { useT } from '../lib/i18n'
import { usePageCanvas } from '../lib/pages'
import {
  resolveNextTheme,
  toggleFramesTheme,
  type FrameThemeChange,
  type ToggleFramesThemeResult,
} from '../lib/sections'
import { canEditOpenCanvas, useStore } from '../lib/store'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { MoonIcon, PaletteIcon, SunIcon } from './ui/icons'
import { Tooltip } from './ui/tooltip'

export { resolveNextTheme, toggleFramesTheme, type FrameThemeChange, type ToggleFramesThemeResult }

const NO_THEMES: readonly string[] = []
const NO_FRAMES: readonly Frame[] = []

/** One-click button in the canvas TopBar that flips `data-doop-theme` on selected (or page) frames. */
export function QuickThemeToggle({ docked = false, className }: { docked?: boolean; className?: string }) {
  const t = useT()
  const canvasId = useStore((s) => s.canvas?.id)
  const themes = useStore((s) => s.canvas?.tokenThemes ?? NO_THEMES)
  const selectedIds = useStore((s) => s.selectedIds)
  const readOnly = useStore((s) => !canEditOpenCanvas(s))
  const pageFrames = usePageCanvas()?.frames ?? NO_FRAMES

  const preview = useMemo(
    () => toggleFramesTheme(pageFrames, selectedIds, themes, { fallbackToAll: true }),
    [pageFrames, selectedIds, themes],
  )

  if (!canvasId || readOnly) return null

  const labelOf = (theme: string | null) => {
    if (theme === null) return t('stage.quickThemeDefault')
    if (theme === 'dark') return t('stage.quickThemeDark')
    if (theme === 'light') return t('stage.quickThemeLight')
    return theme
  }

  const hasTargets = pageFrames.some(
    (frame) => !frame.locked && (!selectedIds.length || selectedIds.includes(frame.id)),
  )
  const nextLabel = labelOf(preview.nextTheme)
  const tooltip = hasTargets ? t('stage.quickThemeToggle', { next: nextLabel }) : t('stage.quickThemeNoFrames')
  const Icon =
    preview.nextTheme === 'dark'
      ? MoonIcon
      : preview.nextTheme === 'light' || preview.nextTheme === null
        ? SunIcon
        : PaletteIcon

  function onToggle() {
    if (!hasTargets || !preview.changes.length) return
    commitFrameBatch(preview.changes)
  }

  return (
    <Tooltip label={tooltip} side="bottom" align="end">
      <span className="inline-flex shrink-0">
        <Button
          variant={docked ? 'bare' : 'ghost'}
          size={docked ? 'icon-sm' : 'icon'}
          className={cn(
            docked
              ? 'size-[30px] rounded-control p-0 text-ink-soft hover:bg-paper-deep hover:text-ink disabled:opacity-40'
              : 'size-9 rounded-pill bg-surface hover:bg-paper-deep disabled:opacity-40',
            className,
          )}
          aria-label={tooltip}
          disabled={!hasTargets}
          onClick={onToggle}
        >
          <Icon className="size-3.5" />
        </Button>
      </span>
    </Tooltip>
  )
}

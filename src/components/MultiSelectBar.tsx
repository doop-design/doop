import { useMemo, useState } from 'react'
import { AlignHorizontalDistributeCenter, AlignVerticalDistributeCenter } from 'lucide-react'
import type { Frame } from '../../shared/types'
import { align, distributeSpacingOf, tidy } from '../lib/actions/edits'
import { api } from '../lib/api'
import { editorSession } from '../lib/editorSession'
import { recordCreate } from '../lib/history'
import { useT } from '../lib/i18n'
import { usePageCanvas } from '../lib/pages'
import { wrapSelectionInSection } from '../lib/sections'
import { canEditOpenCanvas, useStore } from '../lib/store'
import { tellEditFailed } from '../lib/tellEditFailed'
import { cn } from '../lib/utils'
import {
  AlignCenterHorizontalIcon,
  AlignCenterVerticalIcon,
  AlignEndHorizontalIcon,
  AlignEndVerticalIcon,
  AlignStartHorizontalIcon,
  AlignStartVerticalIcon,
  Grid2x2Icon,
  ICON_STROKE,
  SquareDashedIcon,
} from './ui/icons'
import { Toolbar, ToolbarControl, ToolbarDivider } from './ui/toolbar'

const NO_FRAMES: readonly Frame[] = []

/** Floating toolbar shown when two or more frames are selected on the canvas. */
export function MultiSelectBar({ hidden = false }: { hidden?: boolean }) {
  const t = useT()
  const canvasId = useStore((s) => s.canvas?.id)
  const activePageId = useStore((s) => s.activePageId)
  const selectedIds = useStore((s) => s.selectedIds)
  const hasElementPick = useStore((s) => !!s.selectedElement)
  const readOnly = useStore((s) => !canEditOpenCanvas(s))
  const pageFrames = usePageCanvas()?.frames ?? NO_FRAMES
  const [wrapping, setWrapping] = useState(false)

  const selectedFrames = useMemo(() => {
    if (selectedIds.length < 2) return NO_FRAMES
    const ids = new Set(selectedIds)
    return pageFrames.filter((frame) => ids.has(frame.id))
  }, [pageFrames, selectedIds])

  const movableCount = useMemo(() => selectedFrames.filter((frame) => !frame.locked).length, [selectedFrames])

  if (hidden || readOnly || !canvasId || hasElementPick || selectedFrames.length < 2) {
    return null
  }

  const canAlign = movableCount >= 2
  const canDistribute = movableCount >= 3
  const distributeTip = (label: string) => (canDistribute ? label : t('stage.distributeHint'))

  async function onWrapInSection() {
    if (!canvasId || wrapping || selectedFrames.length < 2) return
    const session = editorSession()
    const targetCanvasId = canvasId
    const targetPageId = activePageId
    const initialSelection = selectedFrames.map((frame) => frame.id)
    const wrapped = wrapSelectionInSection(pageFrames, initialSelection, { title: t('stage.sectionName') })
    if (!wrapped) return
    setWrapping(true)
    try {
      const created = await api.createFrame(targetCanvasId, {
        name: wrapped.name,
        ...(targetPageId ? { pageId: targetPageId } : {}),
        x: wrapped.x,
        y: wrapped.y,
        width: wrapped.width,
        height: wrapped.height,
        z: wrapped.z,
        html: wrapped.html,
      })
      const state = useStore.getState()
      if (session.disposed || state.canvas?.id !== targetCanvasId) return
      state.upsertFrame(created)
      recordCreate(created)
      const initialSet = new Set(initialSelection)
      const selectionUnchanged =
        state.activePageId === targetPageId &&
        state.selectedIds.length === initialSelection.length &&
        new Set(state.selectedIds).size === initialSet.size &&
        state.selectedIds.every((id) => initialSet.has(id))
      if (selectionUnchanged) {
        state.select(created.id)
      }
    } catch (error) {
      const shown = !session.disposed && useStore.getState().canvas?.id === targetCanvasId
      tellEditFailed(t('stage.sectionCreateFailed'), { error, canvasId: targetCanvasId, shown })
    } finally {
      setWrapping(false)
    }
  }

  return (
    <Toolbar
      data-multi-select-bar=""
      aria-label={t('stage.multiSelectToolbar')}
      className={cn(
        'absolute bottom-[calc(98px+env(safe-area-inset-bottom))] left-1/2 z-[35] max-w-[calc(100vw-16px)] -translate-x-1/2 overflow-x-auto transition-[left,max-width] duration-150 ease-[ease] desktop:top-[calc(var(--chrome-top,52px)+10px)] desktop:bottom-auto desktop:left-[calc((100%+var(--chrome-left,12px)-var(--chrome-right,12px))/2)] desktop:max-w-[calc(100%-var(--chrome-left,12px)-var(--chrome-right,12px)-16px)]',
      )}
    >
      <span className="shrink-0 px-2 text-caption font-medium whitespace-nowrap text-ink-soft">
        {t('stage.multiSelectCount', { count: selectedFrames.length })}
      </span>
      <ToolbarDivider className="mx-0.5 shrink-0" />

      <ToolbarControl label={t('stage.alignLeft')} side="bottom" disabled={!canAlign} onClick={() => align('left')}>
        <AlignStartVerticalIcon />
      </ToolbarControl>
      <ToolbarControl
        label={t('stage.alignCenter')}
        side="bottom"
        disabled={!canAlign}
        onClick={() => align('hcenter')}
      >
        <AlignCenterVerticalIcon />
      </ToolbarControl>
      <ToolbarControl label={t('stage.alignRight')} side="bottom" disabled={!canAlign} onClick={() => align('right')}>
        <AlignEndVerticalIcon />
      </ToolbarControl>
      <ToolbarControl label={t('stage.alignTop')} side="bottom" disabled={!canAlign} onClick={() => align('top')}>
        <AlignStartHorizontalIcon />
      </ToolbarControl>
      <ToolbarControl
        label={t('stage.alignMiddle')}
        side="bottom"
        disabled={!canAlign}
        onClick={() => align('vcenter')}
      >
        <AlignCenterHorizontalIcon />
      </ToolbarControl>
      <ToolbarControl label={t('stage.alignBottom')} side="bottom" disabled={!canAlign} onClick={() => align('bottom')}>
        <AlignEndHorizontalIcon />
      </ToolbarControl>

      <ToolbarDivider className="mx-0.5 shrink-0" />

      <ToolbarControl
        label={distributeTip(t('stage.distributeHorizontal'))}
        side="bottom"
        disabled={!canDistribute}
        onClick={() => distributeSpacingOf('x')}
      >
        <AlignHorizontalDistributeCenter strokeWidth={ICON_STROKE} aria-hidden />
      </ToolbarControl>
      <ToolbarControl
        label={distributeTip(t('stage.distributeVertical'))}
        side="bottom"
        disabled={!canDistribute}
        onClick={() => distributeSpacingOf('y')}
      >
        <AlignVerticalDistributeCenter strokeWidth={ICON_STROKE} aria-hidden />
      </ToolbarControl>
      <ToolbarControl label={t('stage.tidyGrid')} side="bottom" disabled={!canAlign} onClick={() => tidy()}>
        <Grid2x2Icon />
      </ToolbarControl>

      <ToolbarDivider className="mx-0.5 shrink-0" />

      <ToolbarControl
        label={t('stage.wrapInSection')}
        side="bottom"
        disabled={wrapping}
        onClick={() => void onWrapInSection()}
      >
        <SquareDashedIcon />
      </ToolbarControl>
    </Toolbar>
  )
}

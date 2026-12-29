import { useMemo, useState } from 'react'
import { AlignHorizontalDistributeCenter, AlignVerticalDistributeCenter } from 'lucide-react'
import type { Frame } from '../../shared/types'
import { align, distributeSpacingOf, tidy } from '../lib/actions/edits'
import { api, errorMessage } from '../lib/api'
import { recordCreate } from '../lib/history'
import { useT } from '../lib/i18n'
import { usePageCanvas } from '../lib/pages'
import { wrapSelectionInSection } from '../lib/sections'
import { canEditOpenCanvas, useStore } from '../lib/store'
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
import { Toolbar, ToolbarButton, ToolbarControl, ToolbarDivider } from './ui/toolbar'
import { Tooltip } from './ui/tooltip'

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
    const wrapped = wrapSelectionInSection(
      pageFrames,
      selectedFrames.map((frame) => frame.id),
      { title: t('stage.sectionName') },
    )
    if (!wrapped) return
    setWrapping(true)
    try {
      const created = await api.createFrame(canvasId, {
        name: wrapped.name,
        ...(activePageId ? { pageId: activePageId } : {}),
        x: wrapped.x,
        y: wrapped.y,
        width: wrapped.width,
        height: wrapped.height,
        z: wrapped.z,
        html: wrapped.html,
      })
      useStore.getState().upsertFrame(created)
      recordCreate(created)
      useStore.getState().select(created.id)
    } catch (error) {
      useStore.getState().pushNotice(errorMessage(error, t('stage.sectionCreateFailed')))
    } finally {
      setWrapping(false)
    }
  }

  return (
    <Toolbar
      data-multi-select-bar=""
      aria-label={t('stage.multiSelectToolbar')}
      className={cn(
        'absolute bottom-[calc(98px+env(safe-area-inset-bottom))] left-1/2 z-[35] max-w-[calc(100vw-16px)] -translate-x-1/2 overflow-x-auto desktop:bottom-3.5',
      )}
    >
      <span className="shrink-0 px-2 text-caption font-medium whitespace-nowrap text-ink-soft">
        {t('stage.multiSelectCount', { count: selectedFrames.length })}
      </span>
      <ToolbarDivider className="mx-0.5 shrink-0" />

      <ToolbarControl label={t('stage.alignLeft')} side="top" disabled={!canAlign} onClick={() => align('left')}>
        <AlignStartVerticalIcon />
      </ToolbarControl>
      <ToolbarControl label={t('stage.alignCenter')} side="top" disabled={!canAlign} onClick={() => align('hcenter')}>
        <AlignCenterVerticalIcon />
      </ToolbarControl>
      <ToolbarControl label={t('stage.alignRight')} side="top" disabled={!canAlign} onClick={() => align('right')}>
        <AlignEndVerticalIcon />
      </ToolbarControl>
      <ToolbarControl label={t('stage.alignTop')} side="top" disabled={!canAlign} onClick={() => align('top')}>
        <AlignStartHorizontalIcon />
      </ToolbarControl>
      <ToolbarControl label={t('stage.alignMiddle')} side="top" disabled={!canAlign} onClick={() => align('vcenter')}>
        <AlignCenterHorizontalIcon />
      </ToolbarControl>
      <ToolbarControl label={t('stage.alignBottom')} side="top" disabled={!canAlign} onClick={() => align('bottom')}>
        <AlignEndHorizontalIcon />
      </ToolbarControl>

      <ToolbarDivider className="mx-0.5 shrink-0" />

      <ToolbarControl
        label={distributeTip(t('stage.distributeHorizontal'))}
        side="top"
        disabled={!canDistribute}
        onClick={() => distributeSpacingOf('x')}
      >
        <AlignHorizontalDistributeCenter strokeWidth={ICON_STROKE} aria-hidden />
      </ToolbarControl>
      <ToolbarControl
        label={distributeTip(t('stage.distributeVertical'))}
        side="top"
        disabled={!canDistribute}
        onClick={() => distributeSpacingOf('y')}
      >
        <AlignVerticalDistributeCenter strokeWidth={ICON_STROKE} aria-hidden />
      </ToolbarControl>
      <ToolbarControl label={t('stage.tidyGrid')} side="top" disabled={!canAlign} onClick={() => tidy()}>
        <Grid2x2Icon />
      </ToolbarControl>

      <ToolbarDivider className="mx-0.5 shrink-0" />

      <Tooltip label={t('stage.wrapInSection')} side="top">
        <span className="inline-flex shrink-0">
          <ToolbarButton
            aria-label={t('stage.wrapInSection')}
            disabled={wrapping}
            className="w-auto gap-1.5 px-2 font-medium whitespace-nowrap text-ink"
            onClick={() => void onWrapInSection()}
          >
            <SquareDashedIcon />
            <span>{t('stage.wrapInSection')}</span>
          </ToolbarButton>
        </span>
      </Tooltip>
    </Toolbar>
  )
}

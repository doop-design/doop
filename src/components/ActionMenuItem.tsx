import type { ReactNode } from 'react'
import type { Frame } from '../../shared/types'
import { canvasPages, framePageId } from '../../shared/pages'
import { chordHint, firstChord } from '../lib/actions/chords'
import { actionById, isEnabled, runAction } from '../lib/actions/registry'
import { useT, t as translate } from '../lib/i18n'
import { api, errorMessage } from '../lib/api'
import { moveFramesToPage } from '../lib/pageEdits'
import { beginMutation } from '../lib/editorMutation'
import { canEditOpenCanvas, useStore } from '../lib/store'
import { ContextMenuItem, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from './ui/context-menu'
import { DropdownMenuItem } from './ui/dropdown-menu'
import { MenuHint } from './ui/menu'

/** The chord a registry command is bound to, as a menu row's trailing hint. */
export function ActionHint({ id }: { id: string }) {
  const chord = firstChord(actionById(id).keys)
  return chord ? <MenuHint>{chordHint(chord)}</MenuHint> : null
}

/** A menu row that runs a registry command on the selection: its
 *  name, chord and enabled state come from the registry, so the menu, the
 *  keyboard and the main menu cannot drift apart. The right-click picked the
 *  layer or frame first, so the selection is what was clicked. */
export function ActionMenuItem({
  id,
  label,
  disabled,
  tone,
  dropdown,
}: {
  dropdown?: boolean
  id: string
  label?: ReactNode
  /** greyed for a reason the registry cannot see (a locked layer) */
  disabled?: boolean
  tone?: 'danger'
}) {
  const t = useT()
  const action = actionById(id)
  const Item = dropdown ? DropdownMenuItem : ContextMenuItem
  return (
    <Item tone={tone} disabled={disabled || !isEnabled(action)} onSelect={() => runAction(action)}>
      {label ?? t(action.label)}
      <ActionHint id={id} />
    </Item>
  )
}

/** "Move to page ▸": every other page of the canvas, as Figma lists them.
 *  Locked frames stay where they are; nothing shows on a one-page canvas or
 *  for a reader. */
export function MoveToPageMenu({ frames }: { frames: readonly Frame[] }) {
  const t = useT()
  const canvas = useStore((s) => s.canvas)
  const editable = useStore((s) => canEditOpenCanvas(s))
  if (!canvas || !editable) return null
  const movable = frames.filter((f) => !f.locked)
  const here = new Set(frames.map((f) => framePageId(canvas, f)))
  const pages = canvasPages(canvas).filter((page) => !(here.size === 1 && here.has(page.id)))
  if (canvasPages(canvas).length < 2 || !pages.length) return null
  const move = (pageId: string) => {
    const { current: isCurrent } = beginMutation(canvas.id)
    moveFramesToPage(
      canvas,
      movable.map((f) => f.id),
      pageId,
    ).catch(() => {
      if (isCurrent()) useStore.getState().pushNotice(t('panels.pagesMoveFailed'))
    })
  }
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger disabled={!movable.length}>{t('stage.moveToPage')}</ContextMenuSubTrigger>
      <ContextMenuSubContent>
        {pages.map((page) => (
          <ContextMenuItem key={page.id} onSelect={() => move(page.id)}>
            <span className="min-w-0 flex-1 truncate">{page.name}</span>
          </ContextMenuItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}

/** "Set as thumbnail" (or back to the default): shown at once, put back if the save fails. */
async function setThumbnail(frame: Frame, picked: boolean) {
  const s = useStore.getState()
  const before = s.canvas?.thumbnailFrameId ?? null
  const next = picked ? frame.id : null
  s.setThumbnailLocal(next)
  try {
    await api.setCanvasThumbnail(frame.canvasId, next)
  } catch (err) {
    /* only on the canvas it was changed on: another one opened meanwhile keeps its own */
    const current = useStore.getState()
    if (current.canvas?.id === frame.canvasId && (current.canvas.thumbnailFrameId ?? null) === next)
      current.setThumbnailLocal(before)
    s.pushNotice(errorMessage(err, translate('stage.thumbnailFailed')))
  }
}

export function FrameThumbnailItem({
  frame,
  dropdown,
  sectionStart,
}: {
  frame: Frame
  dropdown?: boolean
  sectionStart?: boolean
}) {
  const t = useT()
  const active = useStore((s) => s.canvas?.thumbnailFrameId === frame.id)
  const Item = dropdown ? DropdownMenuItem : ContextMenuItem
  const label = active ? t('stage.removeThumbnail') : t(sectionStart ? 'stage.startThumbnail' : 'stage.setAsThumbnail')
  return (
    <Item onSelect={() => void setThumbnail(frame, !active)}>
      {sectionStart ? (
        <span className="min-w-0">
          {label}
          <span className="block max-w-48 truncate text-caption text-ink-faint" title={frame.name}>
            {frame.name}
          </span>
        </span>
      ) : (
        label
      )}
    </Item>
  )
}

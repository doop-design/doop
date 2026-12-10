import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { nanoid } from 'nanoid'
import { canvasPages } from '../../shared/pages'
import type { CanvasPageInfo } from '../../shared/types'
import { canEditOpenCanvas, useStore } from '../lib/store'
import { savePages, duplicatePage, moveFramesToPage, setPageDividers, setPageIcon } from '../lib/pageEdits'
import { copyPageLink } from '../lib/pageUrl'
import { ApiError } from '../lib/api'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Pressable } from './ui/pressable'
import { CheckIcon, PageIcon, PlusIcon } from './ui/icons'
import {
  PAGE_ICON_GROUPS,
  addDivider,
  listOfRows,
  moveRow,
  pageListRows,
  removeDivider,
  type PageIconName,
  type PageListRow,
} from '../../shared/pageLook'
import { PAGE_ICON_GLYPHS, pageGlyph } from './pageIcons'
import { cn } from '../lib/utils'
import {
  clampPagesPx,
  pagesHeightCss,
  pagesMaxPx,
  pagesMinPx,
  pagesPctOf,
  pagesPxAfterKey,
  usePagesPct,
} from '../lib/pagesSplit'
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from './ui/context-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { useT } from '@/lib/i18n'

/** The small grey sub-heading over a section of the Layers panel, shared with
 *  its "Layers" row: the two must read as one family (a browser test checks
 *  their typography). */
export const sectionHeading = 'text-caption font-normal text-ink-faint'
const sectionBtn = 'size-5 rounded-tag text-ink-faint hover:bg-paper-deep hover:text-ink'

export function PagesPanel({ canvasId }: { canvasId: string }) {
  const [pagesPct, setPagesPct] = usePagesPct(canvasId)
  const canvas = useStore((s) => s.canvas)
  const activePageId = useStore((s) => s.activePageId)
  const selectedIds = useStore((s) => s.selectedIds)
  /* view and comment links switch pages; they add, rename and move none */
  const readOnly = useStore((s) => !canEditOpenCanvas(s))
  const [busy, setBusy] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [name, setName] = useState('')
  /* set once Enter, Esc or a blur has settled the rename, so the blur that
     follows (the field unmounting, or being disabled while it saves) does
     not settle it a second time */
  const renameSettled = useRef(false)
  const renameInput = useRef<HTMLInputElement>(null)
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve())
  /* the row being dragged, and the row whose top or bottom edge it would drop on */
  const [drag, setDrag] = useState<{ row: number; target: number | null; after: boolean } | null>(null)
  const didDrag = useRef(false)
  const stopDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => stopDrag.current?.(), [])
  const t = useT()
  if (!canvas) return null
  const pages = canvasPages(canvas)
  const movableIds = canvas.frames.filter((f) => selectedIds.includes(f.id) && !f.locked).map((f) => f.id)
  /* the picker is there to move the selection somewhere else, so it needs a second page */
  const showMovePicker = !readOnly && selectedIds.length > 0 && pages.length > 1
  const minPx = pagesMinPx(showMovePicker)

  async function moveSelection(pageId: string) {
    if (!canvas || busy || !movableIds.length) return
    setBusy(true)
    try {
      await moveFramesToPage(canvas, movableIds, pageId)
    } catch {
      if (useStore.getState().canvas?.id === canvas.id) useStore.getState().pushNotice(t('panels.pagesMoveFailed'))
    } finally {
      setBusy(false)
    }
  }

  /** Page-list edits run one after another, each built from the pages as the
   *  previous one left them: a rename committed by the press that starts a
   *  drag must not race the reorder that drag drops. Resolves to whether the
   *  edit saved. */
  function save(
    edit: (pages: CanvasPageInfo[]) => CanvasPageInfo[] | { pages: CanvasPageInfo[]; dividers: number[] } | null,
    selectId?: string,
  ) {
    const canvasId = canvas?.id
    const task = saveQueue.current.then(async () => {
      const current = useStore.getState().canvas
      if (!current || current.id !== canvasId) return false
      const edited = edit(canvasPages(current))
      if (!edited) return false
      const { pages: next, dividers } = Array.isArray(edited) ? { pages: edited, dividers: undefined } : edited
      setBusy(true)
      try {
        await savePages(current, next, selectId, dividers)
        return true
      } catch (error) {
        if (useStore.getState().canvas?.id === canvasId) {
          useStore
            .getState()
            .pushNotice(
              error instanceof ApiError && typeof error.body.error === 'string'
                ? error.body.error
                : t('panels.pagesSaveFailed'),
            )
        }
        return false
      } finally {
        setBusy(false)
      }
    })
    saveQueue.current = task.then(() => undefined)
    return task
  }

  function startRename(page: CanvasPageInfo) {
    renameSettled.current = false
    setRenaming(page.id)
    setName(page.name)
  }

  /** Enter or a click elsewhere keeps the typed name, as in Figma; an empty or
   *  unchanged one just closes the field. A failed save leaves it open. */
  async function commitRename(page: CanvasPageInfo) {
    if (renameSettled.current) return
    renameSettled.current = true
    const next = name.trim()
    if (!next || next === page.name) return setRenaming(null)
    const saved = await save((current) => current.map((p) => (p.id === page.id ? { ...p, name: next } : p)))
    if (saved) setRenaming(null)
    else renameSettled.current = false
  }

  /** Drag a row (a page or a divider) to another gap in the list, Paper's
   *  way: dividers are rows of their own, so a page dropped between two of
   *  them lands there, and a divider can go anywhere, the top and the end too. */
  function startDrag(e: ReactPointerEvent<HTMLElement>, row: number) {
    if (busy || e.button !== 0 || e.detail > 1) return
    stopDrag.current?.()
    const dragged = rowKey(rows[row])
    const startY = e.clientY
    const startX = e.clientX
    const pointerId = e.pointerId
    const controller = new AbortController()
    let moving = false
    let gap: number | null = null
    const cleanup = () => {
      controller.abort()
      stopDrag.current = null
      setDrag(null)
    }
    stopDrag.current = cleanup
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return
      if (!moving && Math.abs(event.clientY - startY) + Math.abs(event.clientX - startX) < 4) return
      moving = true
      didDrag.current = true
      event.preventDefault()
      const over = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-row]')
      const target = over ? Number(over.dataset.row) : NaN
      let after = false
      gap = null
      if (over && Number.isInteger(target)) {
        const box = over.getBoundingClientRect()
        after = event.clientY >= box.y + box.height / 2
        const at = target + (after ? 1 : 0)
        /* the gaps on either side of the row itself leave it where it is */
        if (at !== row && at !== row + 1) gap = at
      }
      setDrag({ row, target: gap === null ? null : target, after })
    }
    window.addEventListener('pointermove', move, { signal: controller.signal, passive: false })
    window.addEventListener(
      'pointerup',
      (event) => {
        if (event.pointerId !== pointerId) return
        cleanup()
        if (!moving || gap === null) return
        const into = gap
        void dropRow(dragged, into)
      },
      { signal: controller.signal },
    )
    window.addEventListener('pointercancel', cleanup, { signal: controller.signal })
  }

  /** Move the row `key` names into gap `gap` of the list as it is when the
   *  drop runs: a divider moved, or a page moved along with the dividers it
   *  now sits between. */
  function dropRow(key: string, gap: number) {
    const shown = useStore.getState().canvas
    if (!shown) return
    const before = canvasPages(shown)
    const list = pageListRows(before)
    const from = list.findIndex((row) => rowKey(row) === key)
    if (from < 0 || gap > list.length) return
    const moved = listOfRows(moveRow(list, from, gap))
    const reordered = moved.pages.some((page, i) => page.id !== before[i]!.id)
    if (!reordered) return changeDividers(() => moved.slots)
    return save((current) =>
      current.length === before.length && current.every((page, i) => page.id === before[i]!.id)
        ? { pages: moved.pages.map((page) => current.find((p) => p.id === page.id)!), dividers: moved.slots }
        : null,
    )
  }

  function duplicate(pageId: string) {
    const canvasId = canvas?.id
    const task = saveQueue.current.then(async () => {
      const current = useStore.getState().canvas
      if (!current || current.id !== canvasId) return
      setBusy(true)
      try {
        await duplicatePage(current, pageId)
      } catch (error) {
        if (useStore.getState().canvas?.id !== canvasId) return
        useStore
          .getState()
          .pushNotice(
            error instanceof ApiError && typeof error.body.error === 'string'
              ? error.body.error
              : t('panels.pagesDuplicateFailed'),
          )
      } finally {
        setBusy(false)
      }
    })
    saveQueue.current = task
    return task
  }

  /** A page's icon: not a page-list edit, so it saves on its own
   *  (lib/pageEdits), shown at once and undoable. */
  function changeIcon(pageId: string, icon: PageIconName | null) {
    if (!canvas) return
    const canvasId = canvas.id
    setPageIcon(canvas, pageId, icon).catch(() => {
      if (useStore.getState().canvas?.id === canvasId) useStore.getState().pushNotice(t('panels.pagesLookFailed'))
    })
  }

  /** Lay the dividers out again, after the page-list edits queued before it. */
  function changeDividers(edit: (slots: number[]) => number[] | null) {
    const canvasId = canvas?.id
    const task = saveQueue.current.then(async () => {
      const current = useStore.getState().canvas
      if (!current || current.id !== canvasId) return
      try {
        await setPageDividers(current, edit)
      } catch {
        if (useStore.getState().canvas?.id === canvasId) useStore.getState().pushNotice(t('panels.pagesLookFailed'))
      }
    })
    saveQueue.current = task
    return task
  }

  const addPage = (
    <Button
      variant="bare"
      size="icon-sm"
      className={sectionBtn}
      aria-label={t('panels.pagesAdd')}
      disabled={busy}
      onClick={() => {
        const id = nanoid(10)
        void save((current) => [...current, { id, name: `Page ${current.length + 1}` }], id)
      }}
    >
      <PlusIcon className="size-3.5" />
    </Button>
  )

  const rows = pageListRows(pages)
  const dropLine = (row: number) =>
    drag?.target === row && (
      <div className={`pointer-events-none absolute inset-x-0 h-0.5 bg-brand ${drag.after ? 'bottom-0' : 'top-0'}`} />
    )

  const list = rows.map((row, at) => {
    if (row.kind === 'divider') {
      const divider = (
        <div
          data-row={at}
          data-slot="page-divider"
          role="separator"
          aria-label={t('panels.pagesDivider')}
          className={cn(
            'relative flex h-[27px] touch-none items-center pr-2.5 pl-3.5',
            !readOnly && (drag ? 'cursor-grabbing' : 'cursor-grab'),
            drag?.row === at && 'opacity-40',
          )}
          onPointerDown={(e) => {
            didDrag.current = false
            if (!readOnly) startDrag(e, at)
          }}
        >
          {dropLine(at)}
          <div className="h-px w-full bg-line" />
        </div>
      )
      /* a viewer gets the line alone: a divider has nothing to link or open */
      if (readOnly) return <div key={rowKey(row)}>{divider}</div>
      return (
        <ContextMenu key={rowKey(row)}>
          <ContextMenuTrigger asChild>{divider}</ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem
              disabled={busy}
              onSelect={() => void changeDividers((slots) => addDivider(slots, row.slot))}
            >
              {t('panels.pagesDividerDuplicate')}
            </ContextMenuItem>
            <ContextMenuItem
              tone="danger"
              disabled={busy}
              onSelect={() => void changeDividers((slots) => removeDivider(slots, row.slot))}
            >
              {t('panels.pagesDividerDelete')}
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      )
    }
    const { page, index } = row
    const Glyph = pageGlyph(page.icon)
    return (
      <ContextMenu key={rowKey(row)}>
        <ContextMenuTrigger asChild>
          <div
            data-row={at}
            data-page-id={page.id}
            className={cn(
              'group relative flex h-[27px] items-center gap-1 rounded-row pr-2.5 text-label text-ink-soft hover:bg-sub',
              page.id === activePageId && 'bg-paper-deep text-ink hover:bg-paper-deep',
              drag?.row === at && 'opacity-40',
            )}
          >
            {dropLine(at)}
            <span
              className={cn(
                'grid size-4 flex-none place-items-center pl-2.5 pr-0 box-content text-ink-faint',
                page.id === activePageId && 'text-ink',
              )}
            >
              <Glyph className="size-3.5" />
            </span>
            {renaming === page.id ? (
              <form
                className="min-w-0 flex-1"
                onSubmit={(e) => {
                  e.preventDefault()
                  void commitRename(page)
                }}
              >
                <Input
                  ref={renameInput}
                  variant="bare"
                  inputSize="auto"
                  autoFocus
                  aria-label={t('panels.pagesName')}
                  maxLength={100}
                  disabled={busy}
                  onFocus={(e) => e.target.select()}
                  className="rounded-row bg-surface px-2 py-1 text-label shadow-elevation-1-focus md:text-label"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={() => void commitRename(page)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Escape') return
                    renameSettled.current = true
                    setRenaming(null)
                  }}
                />
              </form>
            ) : (
              <Pressable
                className={cn(
                  'min-w-0 flex-1 touch-none select-none truncate py-1.5 pl-0.5 text-label',
                  drag ? 'cursor-grabbing' : 'cursor-grab',
                  page.id === activePageId && 'font-medium',
                )}
                aria-current={page.id === activePageId ? 'page' : undefined}
                onPointerDown={(e) => {
                  didDrag.current = false
                  if (!readOnly) startDrag(e, at)
                }}
                onClick={(e) => {
                  if (didDrag.current) {
                    e.preventDefault()
                    return
                  }
                  useStore.getState().setActivePage(page.id)
                }}
                onDoubleClick={() => {
                  if (busy || readOnly || didDrag.current) return
                  startRename(page)
                }}
              >
                {page.name}
              </Pressable>
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent
          onCloseAutoFocus={(e) => {
            if (renaming !== page.id) return
            /* the menu held focus when the field mounted, so autoFocus missed it */
            e.preventDefault()
            renameInput.current?.focus()
          }}
        >
          {/* the one entry a viewer has too: a link changes nothing */}
          <ContextMenuItem onSelect={() => void copyPageLink(canvas.id, page.id)}>
            {t('panels.pagesCopyLink')}
          </ContextMenuItem>
          {!readOnly && (
            <>
              <ContextMenuItem disabled={busy} onSelect={() => startRename(page)}>
                {t('panels.pagesRename')}
              </ContextMenuItem>
              <ContextMenuItem disabled={busy || pages.length >= 100} onSelect={() => void duplicate(page.id)}>
                {t('panels.pagesDuplicate')}
              </ContextMenuItem>
              <ContextMenuSeparator />
              {/* right below the page, above any dividers already there */}
              <ContextMenuItem
                disabled={busy}
                onSelect={() => void changeDividers((slots) => addDivider(slots, index + 1))}
              >
                {t('panels.pagesDividerAdd')}
              </ContextMenuItem>
              <ContextMenuSub>
                <ContextMenuSubTrigger>{t('panels.pagesIcon')}</ContextMenuSubTrigger>
                <PageIconPicker current={page.icon} onPick={(icon) => changeIcon(page.id, icon)} />
              </ContextMenuSub>
              <ContextMenuSeparator />
              <ContextMenuItem
                tone="danger"
                disabled={busy || pages.length === 1}
                onSelect={() =>
                  void save((current) => (current.length > 1 ? current.filter((p) => p.id !== page.id) : null))
                }
              >
                {t('panels.pagesDelete')}
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
    )
  })

  return (
    <div
      data-slot="pages-panel"
      className="relative flex flex-none flex-col border-b border-line-soft"
      style={
        pagesPct === null ? { maxHeight: pagesHeightCss(100, minPx) } : { height: pagesHeightCss(pagesPct, minPx) }
      }
    >
      <div className={cn('mt-1.5 flex h-6 flex-none items-center justify-between pr-2.5 pl-3.5', sectionHeading)}>
        <span data-slot="page-section-heading" className={sectionHeading}>
          {t('panels.pagesTitle')}
        </span>
        {!readOnly && addPage}
      </div>
      <div className={cn('min-h-0 overflow-y-auto px-2 pb-1', pagesPct === null && 'max-h-[30vh]')}>{list}</div>
      {showMovePicker && (
        /* the canvas shortcuts listen on window: ⌫ would delete the frames
           being moved and typed letters would switch tools, so the picker's
           keys stop here; React bubbles the portalled list's keys through this
           div too, before the native event reaches window */
        <div className="flex-none px-2 pb-2" onKeyDown={(e) => e.stopPropagation()}>
          <Select value="" disabled={busy || !movableIds.length} onValueChange={(id) => void moveSelection(id)}>
            <SelectTrigger size="sm" className="w-full" aria-label={t('panels.pagesMoveSelection')}>
              <SelectValue placeholder={t('panels.pagesMoveSelectionPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {pages
                .filter((page) => page.id !== activePageId)
                .map((page) => (
                  <SelectItem key={page.id} value={page.id}>
                    {page.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <PagesSplitHandle minPx={minPx} onChange={setPagesPct} />
    </div>
  )
}

/** A row's identity across renders and drags: a page by its id, a divider
 *  by its gap and place in it (dividers in one gap are alike). */
function rowKey(row: PageListRow | undefined): string {
  if (!row) return ''
  return row.kind === 'page' ? `page:${row.page.id}` : `divider:${row.slot}:${row.nth}`
}

/** The Page icon submenu, as Paper lists it: the plain page first, then each
 *  group of icons, every one named, the page's own checked. */
function PageIconPicker({
  current,
  onPick,
}: {
  current: CanvasPageInfo['icon']
  onPick: (icon: PageIconName | null) => void
}) {
  const t = useT()
  const check = (on: boolean) => on && <CheckIcon size="rail" className="ml-auto text-ink-faint" />
  return (
    <ContextMenuSubContent className="w-[180px]" aria-label={t('panels.pagesIcon')}>
      <ContextMenuItem data-page-icon="none" onSelect={() => onPick(null)}>
        <PageIcon size="rail" />
        {t('panels.pagesPlainIcon')}
        {check(!current)}
      </ContextMenuItem>
      {PAGE_ICON_GROUPS.map((group) => (
        <div key={group[0]} role="group">
          <ContextMenuSeparator />
          {group.map((name) => {
            const { Glyph, label } = PAGE_ICON_GLYPHS[name]
            return (
              <ContextMenuItem key={name} data-page-icon={name} onSelect={() => onPick(name)}>
                <Glyph size="rail" />
                {t(label)}
                {check(current === name)}
              </ContextMenuItem>
            )
          })}
        </div>
      ))}
    </ContextMenuSubContent>
  )
}

/** The Pages section's bottom edge: dragged, or moved with the arrow keys, Home and End. Each step measures the
 *  section and its rail again, so it starts from what is on screen. The separator's value and range are those
 *  measures too: the section also changes height when its content or the window does, not only on a drag. The
 *  browser releases the pointer's capture when the drag ends, which resets the drag. */
function PagesSplitHandle({ minPx, onChange }: { minPx: number; onChange: (pct: number) => void }) {
  const t = useT()
  const handle = useRef<HTMLDivElement>(null)
  const drag = useRef<{ y: number; pagesPx: number; railPx: number } | null>(null)
  const [sizes, setSizes] = useState({ pagesPx: 0, railPx: 0 })
  useEffect(() => {
    const el = handle.current
    if (!el) return
    const measure = () => {
      const next = measurePages(el)
      setSizes((prev) => (prev.pagesPx === next.pagesPx && prev.railPx === next.railPx ? prev : next))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el.closest('[data-slot="pages-panel"]')!)
    observer.observe(el.closest('[data-slot="panel"]')!)
    return () => observer.disconnect()
  }, [])
  return (
    <div
      ref={handle}
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={t('panels.pagesResize')}
      aria-valuemin={minPx}
      aria-valuemax={pagesMaxPx(sizes.railPx, minPx)}
      aria-valuenow={Math.round(sizes.pagesPx)}
      data-slot="pages-split"
      className="absolute inset-x-2 top-full h-1.5 cursor-row-resize touch-none rounded-full focus-visible:bg-ink/20 focus-visible:outline-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        drag.current = { y: e.clientY, ...measurePages(e.currentTarget) }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const start = drag.current
        if (!start) return
        e.stopPropagation()
        const px = clampPagesPx(start.pagesPx + e.clientY - start.y, start.railPx, minPx)
        onChange(pagesPctOf(px, start.railPx))
      }}
      onLostPointerCapture={() => {
        drag.current = null
      }}
      onKeyDown={(e) => {
        const { pagesPx, railPx } = measurePages(e.currentTarget)
        const px = pagesPxAfterKey(e.key, pagesPx, railPx, minPx)
        if (px === undefined) return
        e.preventDefault()
        e.stopPropagation()
        onChange(pagesPctOf(px, railPx))
      }}
    />
  )
}

/** The Pages section and the rail it sits in, both in px. */
function measurePages(handle: HTMLElement) {
  const pages = handle.closest<HTMLElement>('[data-slot="pages-panel"]')!
  const rail = handle.closest<HTMLElement>('[data-slot="panel"]')!
  return { pagesPx: pages.getBoundingClientRect().height, railPx: rail.getBoundingClientRect().height }
}

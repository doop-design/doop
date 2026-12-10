import type { ClientCanvas, CanvasPageInfo } from '../../shared/types'
import { canvasPages, framePageId, samePages } from '../../shared/pages'
import { stackOf } from '../../shared/frameStack'
import { api, ApiError } from './api'
import { useStore } from './store'
import { pageBackground } from '../../shared/pageBackground'
import { dividerSlots, sameSlots, slotsWithCopyBelow, withDividerSlots, type PageIconName } from '../../shared/pageLook'
import {
  guidesLeaving,
  historyEpoch,
  recordPageDividers,
  recordPageIcon,
  recordPageBackground,
  recordPageCopy,
  recordPages,
  recordUpdates,
  trackSave,
} from './history'

/** Save a new page list. `dividers` lays out the dividers between its pages
 *  (a page dragged past one); left out, they stay in their gaps. */
export function savePages(canvas: ClientCanvas, next: CanvasPageInfo[], selectId?: string, dividers?: number[]) {
  const task = savePagesAndRecord(canvas, next, selectId, dividers)
  trackSave(task)
  return task
}

async function savePagesAndRecord(
  canvas: ClientCanvas,
  next: CanvasPageInfo[],
  selectId?: string,
  dividers?: number[],
) {
  const expected = canvasPages(canvas)
  const activeBefore = useStore.getState().activePageId
  /* the guides a deleted page takes with it, for undo to bring back */
  const leaving = guidesLeaving(canvas, next)
  try {
    const saved = await api.setPages(canvas.id, next, expected, dividers)
    const state = useStore.getState()
    if (state.canvas?.id !== canvas.id) return
    const activeAfter = selectId ?? (saved.some((p) => p.id === activeBefore) ? activeBefore : saved[0]!.id)
    recordPages(canvas.id, expected, saved, activeBefore, activeAfter, leaving)
    // A newer broadcast can arrive before this HTTP response.
    if (!samePages(canvasPages(state.canvas), expected) && !samePages(canvasPages(state.canvas), saved)) return
    state.setPages(saved, canvas.id)
    if (selectId) state.setActivePage(selectId)
  } catch (error) {
    if (useStore.getState().canvas?.id !== canvas.id) return
    if (error instanceof ApiError && error.status === 409 && Array.isArray(error.body.pages)) {
      // Refresh instead of replacing a possibly newer WebSocket state with the rejected save.
      const beforeRefresh = canvasPages(useStore.getState().canvas!)
      const current = await api.getCanvas(canvas.id)
      const state = useStore.getState()
      if (state.canvas?.id === canvas.id && samePages(canvasPages(state.canvas), beforeRefresh)) {
        state.setPages(canvasPages(current), canvas.id)
      }
    }
    throw error
  }
}

/** Copy a page and its frames in one server call, then show the copy. */
export function duplicatePage(canvas: ClientCanvas, pageId: string) {
  const task = (async () => {
    const expected = canvasPages(canvas)
    const activeBefore = useStore.getState().activePageId
    const copy = await api.duplicatePage(canvas.id, pageId)
    const state = useStore.getState()
    if (state.canvas?.id !== canvas.id) return
    /* history holds only this action's change (the copy after its source),
       not whatever collaborators did to the list meanwhile, so undo takes
       back the copy alone */
    const source = expected.findIndex((page) => page.id === pageId)
    const list = [...expected]
    list.splice(source + 1, 0, copy.page)
    /* with the dividers placed as the server places them, so a redo puts the
       ones below the source back below the copy */
    const after = withDividerSlots(list, slotsWithCopyBelow(dividerSlots(expected), source))
    recordPageCopy(canvas.id, expected, after, activeBefore, copy.page.id, copy.frames)
    /* the broadcast usually lands first; a page list or frame that already
       moved on past this response is left alone */
    if (samePages(canvasPages(state.canvas), expected)) state.setPages(copy.pages, canvas.id)
    for (const frame of copy.frames) {
      const local = state.canvas.frames.find((f) => f.id === frame.id)
      if (!local || local.updatedAt < frame.updatedAt) state.upsertFrame(frame)
    }
    useStore.getState().setActivePage(copy.page.id)
  })()
  trackSave(task)
  return task
}

export function moveFramesToPage(canvas: ClientCanvas, ids: string[], pageId: string) {
  const task = (async () => {
    const moved: Parameters<typeof recordUpdates>[0] = []
    try {
      for (const id of ids) {
        if (useStore.getState().canvas?.id !== canvas.id) return
        const before = canvas.frames.find((f) => f.id === id)
        if (!before || framePageId(canvas, before) === pageId) continue
        const frame = await api.updateFrame(id, { pageId })
        if (useStore.getState().canvas?.id !== canvas.id) return
        useStore.getState().upsertFrame(frame)
        /* the server puts it in front on its new page; undo puts it back
           where it was in the old page's stack, not in front there */
        moved.push({
          frameId: id,
          before: { pageId: framePageId(canvas, before), z: stackOf(before) },
          after: { pageId, z: stackOf(frame) },
        })
      }
      if (useStore.getState().canvas?.id === canvas.id) useStore.getState().setActivePage(pageId)
    } finally {
      if (useStore.getState().canvas?.id === canvas.id) recordUpdates(moved)
    }
  })()
  trackSave(task)
  return task
}

/** The colour the open canvas shows for a page right now. */
function shownBackground(canvasId: string, pageId: string): string | null {
  const canvas = useStore.getState().canvas
  if (canvas?.id !== canvasId) return null
  return pageBackground(canvasPages(canvas).find((page) => page.id === pageId))
}

/* One page's colour writes in flight, run one after another so they land in
   the order they were made. `saved` is what the server last accepted, which
   a failed write puts back when no newer edit of the page is queued. */
type BackgroundWrites = { tail: Promise<unknown>; latest: number; saved: string | null; shown: string | null }
const backgroundWrites = new Map<string, BackgroundWrites>()

/** Paint a page's canvas (`#rrggbb`) or put the theme paper back (null):
 *  shown at once, saved through the API, one undo step per save that lands.
 *  A failed save puts back what the server holds, unless the page has been
 *  painted again since; a save finishing after the canvas was left (or
 *  revisited, under a fresh history) touches nothing. */
export function setPageBackground(canvas: ClientCanvas, pageId: string, color: string | null) {
  const state = useStore.getState()
  if (state.canvas?.id !== canvas.id) return Promise.resolve()
  const before = pageBackground(canvasPages(state.canvas).find((page) => page.id === pageId))
  if (before === color) return Promise.resolve()
  state.setPageBackgroundLocal(pageId, color)
  const key = `${canvas.id}:${pageId}`
  const queue = backgroundWrites.get(key) ?? { tail: Promise.resolve(), latest: 0, saved: before, shown: before }
  backgroundWrites.set(key, queue)
  /* a colour this queue did not paint arrived meanwhile (a teammate's): that
     is what the person saw before this edit, so it is what undo and a
     failed save go back to */
  if (before !== queue.shown) queue.saved = before
  queue.shown = color
  const seq = ++queue.latest
  const epoch = historyEpoch()
  /* the canvas this save was made on is still open, under the same history */
  const current = () => useStore.getState().canvas?.id === canvas.id && historyEpoch() === epoch
  const task = queue.tail
    .then(() => api.setPageBackground(canvas.id, pageId, color))
    .then(
      () => {
        const from = queue.saved
        queue.saved = color
        if (current()) recordPageBackground(canvas.id, pageId, from, color)
      },
      (error: unknown) => {
        /* put back what the server holds, unless a newer edit of this page
           is queued or the page already shows a colour from elsewhere */
        if (current() && queue.latest === seq && shownBackground(canvas.id, pageId) === queue.shown) {
          useStore.getState().setPageBackgroundLocal(pageId, queue.saved)
          queue.shown = queue.saved
        }
        throw error
      },
    )
    .finally(() => {
      if (queue.latest === seq) backgroundWrites.delete(key)
    })
  trackSave(task)
  /* the queue carries on past a failed write; the caller still hears of it */
  queue.tail = task.catch(() => undefined)
  return task
}

/* One page's icon writes in flight, run one after another so they land in
   the order they were made. `saved` is what the server last accepted, which
   a failed write puts back and the next step's undo goes back to, so a pick
   that never saved is never brought back. */
type IconWrites = {
  tail: Promise<unknown>
  latest: number
  saved: PageIconName | null
  shown: PageIconName | null
}
const iconWrites = new Map<string, IconWrites>()

/** Give a page an icon in the Pages panel (null takes it off): shown at once,
 *  saved through the API, one undo step per save that lands. A failed save
 *  puts back what the server holds, unless the page has been given another
 *  icon since. */
export function setPageIcon(canvas: ClientCanvas, pageId: string, icon: PageIconName | null) {
  const state = useStore.getState()
  if (state.canvas?.id !== canvas.id) return Promise.resolve()
  const page = canvasPages(state.canvas).find((p) => p.id === pageId)
  if (!page) return Promise.resolve()
  const before = page.icon ?? null
  if (before === icon) return Promise.resolve()
  state.setPageIconLocal(pageId, icon)
  const key = `${canvas.id}:${pageId}`
  const queue = iconWrites.get(key) ?? { tail: Promise.resolve(), latest: 0, saved: before, shown: before }
  iconWrites.set(key, queue)
  /* an icon this queue did not set arrived meanwhile (a teammate's): that is
     what the server holds now */
  if (before !== queue.shown) queue.saved = before
  queue.shown = icon
  const seq = ++queue.latest
  const epoch = historyEpoch()
  const current = () => useStore.getState().canvas?.id === canvas.id && historyEpoch() === epoch
  const shownIcon = () => canvasPages(useStore.getState().canvas!).find((p) => p.id === pageId)?.icon ?? null
  const task = queue.tail
    .then(() => api.setPageIcon(canvas.id, pageId, icon))
    .then(
      () => {
        const from = queue.saved
        queue.saved = icon
        if (current()) recordPageIcon(canvas.id, pageId, from, icon)
      },
      (error: unknown) => {
        if (current() && queue.latest === seq && shownIcon() === queue.shown) {
          useStore.getState().setPageIconLocal(pageId, queue.saved)
          queue.shown = queue.saved
        }
        throw error
      },
    )
    .finally(() => {
      if (queue.latest === seq) iconWrites.delete(key)
    })
  trackSave(task)
  /* the queue carries on past a failed write; the caller still hears of it */
  queue.tail = task.catch(() => undefined)
  return task
}

/* A canvas's divider writes, one after another: each is laid against the list
   the one before it left. */
const dividerWrites = new Map<string, Promise<unknown>>()

/** Lay out the dividers between pages (shared/pageLook.ts divider slots, as
 *  `edit` makes them from the slots shown now): shown at once, saved through
 *  the API, one undo step when it lands. Null from `edit` changes nothing. A
 *  failed save puts back the slots it replaced while its own still show; a
 *  page list that moved on meanwhile (a 409) shows the list as it is. */
export function setPageDividers(canvas: ClientCanvas, edit: (slots: number[]) => number[] | null) {
  const key = canvas.id
  const current = () => useStore.getState().canvas?.id === canvas.id
  const task = (dividerWrites.get(key) ?? Promise.resolve()).then(async () => {
    const shown = useStore.getState().canvas
    if (!shown || shown.id !== canvas.id) return
    const pages = canvasPages(shown)
    const before = dividerSlots(pages)
    const after = edit(before)
    if (!after || sameSlots(before, after)) return
    const pageIds = pages.map((page) => page.id)
    const epoch = historyEpoch()
    useStore.getState().setPageDividersLocal(after)
    try {
      await api.setPageDividers(canvas.id, pageIds, after)
      if (current() && historyEpoch() === epoch) recordPageDividers(canvas.id, pageIds, before, after)
    } catch (error) {
      const state = useStore.getState()
      if (state.canvas?.id === canvas.id && historyEpoch() === epoch) {
        const now = canvasPages(state.canvas)
        if (error instanceof ApiError && error.status === 409 && Array.isArray(error.body.pages)) {
          /* the server's list is newer than the one this edit was laid
             against; one that reached us since (over the room) is newer
             still and stays */
          if (now.length === pageIds.length && now.every((page, i) => page.id === pageIds[i]))
            state.setPages(error.body.pages as CanvasPageInfo[], canvas.id)
        } else if (sameSlots(dividerSlots(now), after)) state.setPageDividersLocal(before)
      }
      throw error
    }
  })
  const tail = task.catch(() => undefined)
  dividerWrites.set(key, tail)
  void tail.then(() => {
    if (dividerWrites.get(key) === tail) dividerWrites.delete(key)
  })
  trackSave(task)
  return task
}

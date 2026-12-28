import { nanoid } from 'nanoid'
import { boundsOf, type Box } from '../../shared/bounds'
import { rotatedBounds } from '../../shared/frameRotation'
import { frontOf, sortByStack } from '../../shared/frameStack'
import { copyPageName, pageFrames } from '../../shared/pages'
import { remapFrameTargets } from '../../shared/prototype'
import { sectionHierarchy, sectionParent } from '../../shared/sectionGeometry'
import { MAX_SECTIONS } from '../../shared/sectionWrites'
import type { CanvasSection, Frame } from '../../shared/types'
import { useCamera } from './camera'
import { writeCanvasClipboard } from './canvasClipboard'
import { ELEMENT_CLIP_KEY, FRAME_CLIP_KEY, SECTION_CLIP_KEY } from './clipboardKeys'
import { clientToWorld, type Point } from './commentMove'
import { createFrameCopies, discardCopies } from './copiedFrames'
import { beginMutation } from './editorMutation'
import { frameCenterPosition, stageViewportSize } from './framePlacement'
import { dropEntry, recordCreates, recordSectionCopy } from './history'
import type { Command, Entry } from './history/entries'
import { t } from './i18n'
import { pageHtmlReady } from './pages'
import { reservePlacement } from './saveOrder'
import { saveSections } from './sectionEdits'
import { selectedBranch } from './sections'
import { canEditOpenCanvas, useStore } from './store'

type Screen = Pick<Frame, 'id' | 'name' | 'html' | 'x' | 'y' | 'width' | 'height' | 'rotation' | 'hidden' | 'locked'>
type Clip = { pageId?: string; sections: CanvasSection[]; frames: Screen[] }
const GAP = 40

function snapshot(): Clip | undefined {
  const state = useStore.getState()
  if (!state.activePageId || !state.selectedSectionId) return
  if (!pageHtmlReady(state, state.activePageId)) {
    state.pushNotice(t('stage.pageLoading'))
    return
  }
  const { sections, frames } = selectedBranch()
  if (!sections.length) return
  return {
    pageId: state.activePageId,
    sections,
    frames: sortByStack(frames).map(({ id, name, html, x, y, width, height, rotation, hidden, locked }) => ({
      id,
      name,
      html,
      x,
      y,
      width,
      height,
      rotation,
      hidden,
      locked,
    })),
  }
}

export function copySections(data?: DataTransfer) {
  const clip = snapshot()
  return (
    !!clip &&
    writeCanvasClipboard(() => {
      localStorage.setItem(SECTION_CLIP_KEY, JSON.stringify(clip))
      localStorage.removeItem(FRAME_CLIP_KEY)
      localStorage.removeItem(ELEMENT_CLIP_KEY)
    }, data)
  )
}

export function hasSectionClip() {
  return !!localStorage.getItem(SECTION_CLIP_KEY)
}

// Leave room for nested copies inside a larger parent, but never wrap an unrelated screen.
function freePosition(box: Box, sections: readonly CanvasSection[], frames: readonly Frame[]) {
  let x = box.x
  const candidates = [
    ...sections.filter((s) => !sectionParent(box, [s])),
    ...frames.map((f) => rotatedBounds(f, f.rotation ?? 0)),
  ].sort((a, b) => a.x - b.x)
  for (const obstacle of candidates) {
    if (obstacle.x >= x + box.width) break
    if (obstacle.y + obstacle.height <= box.y || obstacle.y >= box.y + box.height) continue
    if (obstacle.x + obstacle.width > x) x = obstacle.x + obstacle.width + GAP
  }
  return { x, y: box.y }
}

function createCopy(clip: Clip, at: Point, explicitDrag = false) {
  const initial = useStore.getState()
  const { canvas, activePageId: pageId } = initial
  if (!canvas || !pageId || !canEditOpenCanvas(initial)) return
  const canvasId = canvas.id
  const mutation = beginMutation(canvasId)
  // Rapid pastes need the preceding copy's final bounds before choosing another free spot.
  const slot = reservePlacement(['section-copy:' + canvasId])
  async function save(pageId: string) {
    await slot.ready
    if (!mutation.current()) return
    const state = useStore.getState()
    const page = state.canvas?.pages?.find((p) => p.id === pageId)
    if (!state.canvas || !page || !canEditOpenCanvas(state)) return
    const existing = page.sections ?? []
    if (existing.length + clip.sections.length > MAX_SECTIONS) {
      state.pushNotice(t('stage.sectionLimit', { count: MAX_SECTIONS }))
      return
    }
    const bounds = boundsOf(clip.sections)!
    const frames = pageFrames(state.canvas, pageId)
    const dest = explicitDrag ? at : freePosition({ ...bounds, ...at }, existing, frames)
    const offset = (box: Box) => ({ x: box.x + (dest.x - bounds.x), y: box.y + (dest.y - bounds.y) })
    const { parentById } = sectionHierarchy(clip.sections)
    const selected: string[] = []
    const names = existing.map((s) => s.name)
    const ids = new Map<string, string>()
    const sections = clip.sections.map((source) => {
      const copy = { ...source, id: nanoid(10), ...offset(source) }
      ids.set(source.id, copy.id)
      if (!parentById.has(source.id)) {
        selected.push(copy.id)
        if (names.includes(copy.name)) copy.name = copyPageName(copy.name, names)
        names.push(copy.name)
      }
      return copy
    })
    const targets = clip.pageId && { fromPageId: clip.pageId, toPageId: pageId, ids }
    const z = frontOf(frames) ?? 0
    const { results, linkFailed } = await createFrameCopies(
      clip.frames.map(({ id, ...frame }, i) => ({
        canvasId,
        sourceId: id,
        frame: {
          ...frame,
          ...offset(frame),
          pageId,
          z: z + i,
          html: targets ? remapFrameTargets(frame.html, new Map(), targets) : frame.html,
        },
      })),
    )
    const created = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
    const edit: Command<'sections'> = {
      type: 'sections',
      canvasId,
      pageId,
      frames: [],
      changes: sections.map((after) => ({ before: null, after })),
    }
    let entry: Entry | undefined
    try {
      if (created.length !== clip.frames.length || linkFailed || !mutation.current())
        throw new Error(t('stage.sectionSaveFailed'))
      entry = recordSectionCopy(edit, created)
      await saveSections(edit)
    } catch (error) {
      if (entry && mutation.current()) dropEntry(entry)
      const leftovers = await discardCopies(created)
      if (mutation.current() && leftovers.length) recordCreates(leftovers)
      throw error
    }
    if (!mutation.current()) return
    const live = useStore.getState()
    const received = new Set(live.canvas?.frames.map((f) => f.id))
    for (const frame of created) if (!received.has(frame.id)) live.upsertFrame(frame)
    if (
      live.activePageId !== pageId ||
      live.selectedSectionIds !== initial.selectedSectionIds ||
      live.selectedIds !== initial.selectedIds
    )
      return
    live.selectSections(selected)
    if (!explicitDrag)
      useStore.setState({ flyTo: { section: { ...sections[0]!, ...bounds, ...dest }, reveal: true, at: Date.now() } })
  }
  mutation.submit(save(pageId).finally(slot.finish), { failure: () => t('stage.sectionSaveFailed') })
}

export function duplicateSections(delta?: Point) {
  const clip = snapshot()
  if (!clip) return
  const box = boundsOf(clip.sections)!
  createCopy(clip, { x: box.x + (delta?.x ?? box.width + GAP), y: box.y + (delta?.y ?? 0) }, !!delta)
}

export function pasteSections(at?: Point) {
  const raw = localStorage.getItem(SECTION_CLIP_KEY)
  if (!raw) return
  try {
    const clip: Clip = JSON.parse(raw)
    if (!Array.isArray(clip.sections) || !clip.sections.length || !Array.isArray(clip.frames)) return
    const position = at
      ? clientToWorld(at.x, at.y)
      : frameCenterPosition(useCamera.getState().viewport, stageViewportSize(), boundsOf(clip.sections)!)
    createCopy(clip, position)
  } catch {
    useStore.getState().pushNotice(t('stage.sectionSaveFailed'))
  }
}

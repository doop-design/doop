import type { SectionCursor, SectionSnapshot } from '../../../actors/actor.ts'
import type { Canvas, CanvasPageInfo } from '../../../shared/types.ts'
import { restoredSections } from '../sectionSchemas.ts'

const revisions = new WeakMap<CanvasPageInfo, number>()

export function sectionRevision(page: CanvasPageInfo) {
  return revisions.get(page) ?? 0
}

export function markSectionRevision(page: CanvasPageInfo, revision: number | undefined) {
  if (revision) revisions.set(page, revision)
  return page
}

export function storedPage(page: CanvasPageInfo) {
  const revision = sectionRevision(page)
  return revision ? { ...page, sectionRevision: revision } : page
}

export function readPage({ sectionRevision, ...page }: CanvasPageInfo & { sectionRevision?: number }) {
  return markSectionRevision(page, sectionRevision)
}

export function sectionCursors(canvas: Canvas): SectionCursor[] {
  return (canvas.pages ?? []).map((page) => ({ pageId: page.id, revision: sectionRevision(page) }))
}

export function readSectionMove({ pageId, revision, sections }: SectionSnapshot) {
  return { pageId, revision, sections: restoredSections.parse(JSON.parse(sections)) }
}

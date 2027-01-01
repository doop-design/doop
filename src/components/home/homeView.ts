import type { HomeScope } from '../../../shared/homeScope'
import type { CanvasMeta } from '../../../shared/types'
import type { PlainMessageKey } from '../../lib/i18n'
import { scopeParts } from '../AppRail'

/** how the list is ordered; the default is what the server already sends */
export type Sort = 'updated' | 'name' | 'created'
export const SORT_LABELS: Record<Sort, PlainMessageKey> = {
  updated: 'home.sortUpdated',
  name: 'home.sortName',
  created: 'home.sortCreated',
}
export const isSort = (value: string): value is Sort => Object.hasOwn(SORT_LABELS, value)

/** The canvases a view of Home lists, in order. */
export function canvasesInView<T extends CanvasMeta>(canvases: T[], scope: HomeScope, sort: Sort): T[] {
  const { workspaceId: ws, folderId } = scopeParts(scope)
  const inView = (c: CanvasMeta) => (folderId ? c.workspaceId === ws && c.folderId === folderId : c.workspaceId === ws)
  const list = canvases.filter((c) =>
    ws ? inView(c) : scope === 'mine' ? !c.shared : scope === 'shared' ? !!c.shared : true,
  )
  if (sort === 'name') return [...list].sort((a, b) => a.name.localeCompare(b.name))
  if (sort === 'created') return [...list].sort((a, b) => b.createdAt - a.createdAt)
  return list
}

import type { CommentPage } from './comments.ts'
import type { ElementComment } from './types.ts'

export const COMMENT_PAGE_SIZE = 100

function page(rows: ElementComment[], roots: ElementComment[], count: number): CommentPage {
  if (roots.length <= count) return { comments: rows }
  const older = new Set(roots.slice(count).map((root) => root.id))
  return {
    comments: rows.filter((row) => !older.has(row.parentId ?? row.id)),
    nextCursor: roots[count - 1]!.id,
  }
}

export function commentPage(rows: ElementComment[], limit: number): CommentPage {
  return page(
    rows,
    rows.filter((row) => !row.parentId),
    limit,
  )
}

function resolvedThreads(rows: ElementComment[]) {
  const roots: ElementComment[] = []
  const replies = new Map<string, number>()
  for (const row of rows) {
    if (row.parentId) replies.set(row.parentId, (replies.get(row.parentId) ?? 0) + 1)
    else if (row.resolvedAt !== undefined) roots.push(row)
  }
  return { roots, size: (root: ElementComment) => 1 + (replies.get(root.id) ?? 0) }
}

export function expandedCommentLimit(rows: ElementComment[]) {
  const { roots, size } = resolvedThreads(rows)
  return roots.reduce((limit, root) => limit + size(root), COMMENT_PAGE_SIZE)
}

export function resolvedWindow(rows: ElementComment[], budget = COMMENT_PAGE_SIZE) {
  const { roots, size } = resolvedThreads(rows)
  let count = 0
  for (const root of roots) {
    budget -= size(root)
    if (budget < 0 && count > 0) break
    count++
  }
  return { roots, count }
}

export function liveCommentPage(rows: ElementComment[], budget = COMMENT_PAGE_SIZE): CommentPage {
  if (rows.length <= budget) return { comments: rows }
  const { roots, count } = resolvedWindow(rows, budget)
  return page(rows, roots, count)
}

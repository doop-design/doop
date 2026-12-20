import type { CommentPage } from '../shared/comments.ts'
import type { ElementComment } from '../shared/types.ts'

export const COMMENT_PAGE_SIZE = 100

export function commentPage(rows: ElementComment[], limit: number, keepOpen = false): CommentPage {
  const roots = rows.filter((row) => !row.parentId && (!keepOpen || row.resolvedAt !== undefined))
  let count = limit
  if (keepOpen) {
    const replies = new Map<string, number>()
    for (const { parentId } of rows) {
      if (parentId) replies.set(parentId, (replies.get(parentId) ?? 0) + 1)
    }
    count = 0
    let remaining = limit
    for (const root of roots) {
      remaining -= 1 + (replies.get(root.id) ?? 0)
      if (remaining < 0 && count > 0) break
      count++
    }
  }
  if (roots.length <= count) return { comments: rows }
  const older = new Set(roots.slice(count).map((root) => root.id))
  return {
    comments: rows.filter((row) => !older.has(row.parentId ?? row.id)),
    nextCursor: roots[count - 1]!.id,
  }
}

export function liveCommentPage(rows: ElementComment[]): CommentPage {
  return commentPage(rows, COMMENT_PAGE_SIZE, true)
}

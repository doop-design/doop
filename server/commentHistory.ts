import type { CommentPage } from '../shared/comments.ts'
import type { ElementComment } from '../shared/types.ts'

export const COMMENT_PAGE_SIZE = 100

/** Rows arrive newest first. Count only roots and keep all of their replies, even when a
 *  reply to an older thread is the newest message. The live view always includes open threads. */
export function commentPage(rows: ElementComment[], limit: number, keepOpen = false): CommentPage {
  const roots = rows.filter((row) => !row.parentId && (!keepOpen || row.resolvedAt !== undefined))
  if (roots.length <= limit) return { comments: rows }
  const older = new Set(roots.slice(limit).map((root) => root.id))
  return {
    comments: rows.filter((row) => !older.has(row.parentId ?? row.id)),
    nextCursor: roots[limit - 1]!.id,
  }
}

export function liveCommentPage(rows: ElementComment[]): CommentPage {
  return commentPage(rows, COMMENT_PAGE_SIZE, true)
}

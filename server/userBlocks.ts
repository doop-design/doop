import { and, eq, inArray } from 'drizzle-orm'
import { db } from './db/index.ts'
import { userBlocks } from './db/schema.ts'
import type { ElementComment } from '../shared/types.ts'

export async function blockedRecipients(sender: string | undefined, recipients: string[]): Promise<Set<string>> {
  if (!sender || !recipients.length) return new Set()
  const rows = await db
    .select({ id: userBlocks.userId })
    .from(userBlocks)
    .where(and(eq(userBlocks.blockedId, sender), inArray(userBlocks.userId, recipients)))
  return new Set(rows.map((row) => row.id))
}

export async function blockedAuthors(recipient: string): Promise<Set<string>> {
  const rows = await db.select({ id: userBlocks.blockedId }).from(userBlocks).where(eq(userBlocks.userId, recipient))
  return new Set(rows.map((row) => row.id))
}

export async function blockedInteraction(
  sender: string | undefined,
  mentions: readonly string[],
  thread: readonly (ElementComment | undefined)[] = [],
): Promise<boolean> {
  const authors = thread.flatMap((comment) =>
    comment?.fromUserId && comment.authorKind !== 'agent' ? [comment.fromUserId] : [],
  )
  return (await blockedRecipients(sender, [...new Set([...mentions, ...authors])])).size > 0
}

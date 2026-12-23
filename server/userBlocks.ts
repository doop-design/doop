import { and, eq, inArray } from 'drizzle-orm'
import { db } from './db/index.ts'
import { userBlocks } from './db/schema.ts'
import type { ElementComment } from '../shared/types.ts'

/* A block protects the person who made it on every canvas: whom they blocked cannot mention
   them, reply to them, invite them or reach them by comment email. The shared canvas itself
   stays the same for everyone. */

/** Which of `recipients` have blocked `sender`. */
export async function blockedRecipients(sender: string | undefined, recipients: string[]): Promise<Set<string>> {
  if (!sender || !recipients.length) return new Set()
  const rows = await db
    .select({ id: userBlocks.userId })
    .from(userBlocks)
    .where(and(eq(userBlocks.blockedId, sender), inArray(userBlocks.userId, recipients)))
  return new Set(rows.map((row) => row.id))
}

/** The accounts `recipient` has blocked. */
export async function blockedAuthors(recipient: string): Promise<Set<string>> {
  const rows = await db.select({ id: userBlocks.blockedId }).from(userBlocks).where(eq(userBlocks.userId, recipient))
  return new Set(rows.map((row) => row.id))
}

/** Whether a comment by `sender` would reach someone who blocked them: a person it mentions,
 *  or the author of the message it answers or of that thread's first message. */
export async function blockedInteraction(
  sender: string | undefined,
  mentions: readonly string[],
  thread: readonly (ElementComment | undefined)[] = [],
): Promise<boolean> {
  const authors = thread.flatMap((comment) => (comment?.fromUserId ? [comment.fromUserId] : []))
  return (await blockedRecipients(sender, [...new Set([...mentions, ...authors])])).size > 0
}

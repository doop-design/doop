import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { db } from '../index.ts'
import { frames, type StoredHtmlSummary } from '../schema.ts'

/** What the canvas's frame rows keep about their frames, by frame id. No HTML is read. */
export async function readHtmlSummaries(canvasId: string): Promise<Map<string, StoredHtmlSummary>> {
  const rows = await db
    .select({ id: frames.id, summary: frames.htmlSummary })
    .from(frames)
    .where(and(eq(frames.canvasId, canvasId), isNotNull(frames.htmlSummary)))
  return new Map(rows.flatMap(({ id, summary }) => (summary ? [[id, summary] as const] : [])))
}

/** Keep these on the rows still at the version they describe. Answers the ids of those: a frame
 *  whose own save has not landed is not among them. */
export async function writeHtmlSummaries(summaries: ReadonlyMap<string, StoredHtmlSummary>): Promise<Set<string>> {
  const entries = [...summaries].map(([id, kept]) => ({ id, at: kept.at, summary: kept }))
  if (!entries.length) return new Set()
  const { rows } = await db.execute<{ id: string }>(sql`
    UPDATE ${frames} SET "html_summary" = kept.summary
    FROM jsonb_to_recordset(${JSON.stringify(entries)}::jsonb) AS kept(id text, at bigint, summary jsonb)
    WHERE ${frames.id} = kept.id AND ${frames.updatedAt} = kept.at
    RETURNING ${frames.id}`)
  return new Set(rows.map((row) => row.id))
}

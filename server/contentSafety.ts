import express from 'express'
import { and, asc, count, eq, gte, isNull } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import { REPORT_KINDS, type SafetyReport } from '../shared/contentSafety.ts'
import type { Canvas, ElementComment } from '../shared/types.ts'
import { canAccessCanvas } from './access.ts'
import * as actions from './actions.ts'
import { mentionableIds } from './canvasPeople.ts'
import { db } from './db/index.ts'
import { user } from './db/auth-schema.ts'
import { canvases, safetyReports, safetyTerms, userBlocks } from './db/schema.ts'
import { holdForResponse } from './middleware/canvasLoading.ts'
import { NO_PAGES, store } from './store.ts'

/**
 * Community safety: the rules an account accepts, the people it blocks and the content it
 * reports, at /api/safety, and the admins' queue of reports at /api/admin/safety-reports. The
 * Android app is the client of the first (the app stores ask it of an app that shows people's
 * content); what a block stops is in server/userBlocks.ts.
 */

/** the version of the community rules the clients show */
const TERMS_VERSION = '1'
const HOUR_MS = 3_600_000
const MAX_REPORTS_PER_HOUR = 30
const QUEUE_PAGE = 50

const id = z.string().trim().min(1).max(128)
const reportSchema = z.object({
  canvasId: id,
  kind: z.enum(REPORT_KINDS),
  targetId: id,
  reason: z.string().trim().min(1).max(100),
  details: z.string().trim().max(1000).default(''),
})
const blockSchema = z.object({ canvasId: id, userId: id })

async function termsAccepted(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ version: safetyTerms.version })
    .from(safetyTerms)
    .where(eq(safetyTerms.userId, userId))
  return row?.version === TERMS_VERSION
}

async function safetyState(userId: string) {
  const blockedUsers = await db
    .select({ id: user.id, name: user.name })
    .from(userBlocks)
    .innerJoin(user, eq(userBlocks.blockedId, user.id))
    .where(eq(userBlocks.userId, userId))
    .orderBy(asc(user.name))
  return { termsVersion: TERMS_VERSION, termsAccepted: await termsAccepted(userId), blockedUsers }
}

/** The Android app may not write to a canvas before its account accepts the community rules:
 *  checked here as well as in the app. Reads, deletions, reports and account recovery go
 *  through, and so does every client that does not say it is the Android app. */
export async function requireAndroidTerms(req: express.Request, res: express.Response, next: express.NextFunction) {
  const contributes = ['POST', 'PUT', 'PATCH'].includes(req.method)
  if (req.get('X-Doop-Client') !== 'android' || !contributes || (await termsAccepted(req.user!.id))) return next()
  res.status(403).json({ error: 'Accept the community rules before contributing.' })
}

/** The canvas, kept in memory until the response is done, when the person may open it. */
async function readableCanvas(res: express.Response, userId: string, canvasId: string): Promise<Canvas | undefined> {
  const canvas = await store.open(canvasId)
  if (!canvas) return undefined
  holdForResponse(res, canvasId, NO_PAGES)
  if (!(await canAccessCanvas(userId, canvas))) return undefined
  /* the canvas as it is now: it may have been deleted while access was read */
  return store.getCanvas(canvasId)
}

/** Who wrote a comment. An agent's reply carries the account that ran the agent, who did not
 *  write it; replies from before `authorKind` could be either, so they name nobody. */
function humanAuthor(comment: ElementComment): string | undefined {
  const human = comment.authorKind === 'user' || (!comment.authorKind && !comment.parentId)
  return human ? comment.fromUserId : undefined
}

/** `isPresent`: whether the person is visible in the canvas's room right now. */
export function createSafetyRouter(isPresent: (canvasId: string, userId: string) => boolean): express.Router {
  /** Someone met on this canvas: in its room, on it for good, or the author of a comment. */
  async function isParticipant(canvas: Canvas, userId: string): Promise<boolean> {
    const met =
      isPresent(canvas.id, userId) ||
      (await mentionableIds(canvas)).includes(userId) ||
      (await actions.comments(canvas.id)).some((comment) => humanAuthor(comment) === userId)
    if (!met) return false
    const [account] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId))
    return !!account
  }

  const router = express.Router()

  router.get('/', async (req, res) => {
    res.json(await safetyState(req.user!.id))
  })

  router.post('/terms', async (req, res) => {
    if (req.body?.version !== TERMS_VERSION)
      return res.status(409).json({ error: 'Read the latest community rules before accepting.' })
    const userId = req.user!.id
    const values = { userId, version: TERMS_VERSION, acceptedAt: Date.now() }
    await db.insert(safetyTerms).values(values).onConflictDoUpdate({ target: safetyTerms.userId, set: values })
    res.json(await safetyState(userId))
  })

  router.post('/blocks', async (req, res) => {
    const parsed = blockSchema.safeParse(req.body)
    const userId = req.user!.id
    if (!parsed.success || parsed.data.userId === userId)
      return res.status(400).json({ error: 'Choose another member.' })
    const { canvasId, userId: blockedId } = parsed.data
    const canvas = await readableCanvas(res, userId, canvasId)
    if (!canvas || !(await isParticipant(canvas, blockedId)))
      return res.status(404).json({ error: 'Member not found.' })
    await db.insert(userBlocks).values({ userId, blockedId }).onConflictDoNothing()
    res.json({ ok: true })
  })

  router.delete('/blocks/:id', async (req, res) => {
    await db.delete(userBlocks).where(and(eq(userBlocks.userId, req.user!.id), eq(userBlocks.blockedId, req.params.id)))
    res.json({ ok: true })
  })

  router.post('/reports', async (req, res) => {
    const parsed = reportSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: 'Check the report and try again.' })
    const reporterId = req.user!.id
    const { canvasId, kind, targetId } = parsed.data
    if (kind === 'user' && targetId === reporterId) return res.status(400).json({ error: 'Choose another member.' })
    const canvas = await readableCanvas(res, reporterId, canvasId)
    if (!canvas) return res.status(404).json({ error: 'Canvas not found.' })

    const comment =
      kind === 'comment' ? (await actions.comments(canvasId)).find((item) => item.id === targetId) : undefined
    const targetExists = {
      user: () => isParticipant(canvas, targetId),
      comment: () => !!comment,
      frame: () => canvas.frames.some((frame) => frame.id === targetId),
      task: async () => (await actions.tasks(canvasId)).some((task) => task.id === targetId),
    }
    if (!(await targetExists[kind]())) return res.status(404).json({ error: 'This item is no longer available.' })

    const createdAt = Date.now()
    const [recent] = await db
      .select({ n: count() })
      .from(safetyReports)
      .where(and(eq(safetyReports.reporterId, reporterId), gte(safetyReports.createdAt, createdAt - HOUR_MS)))
    if (recent && recent.n >= MAX_REPORTS_PER_HOUR)
      return res.status(429).json({ error: 'Too many reports. Try again later.' })

    /* a comment outlives its author's account: it can still be reported, naming nobody */
    const author = comment && humanAuthor(comment)
    const authorId = author && (await isParticipant(canvas, author)) ? author : null
    const reportId = nanoid()
    await db.insert(safetyReports).values({
      ...parsed.data,
      id: reportId,
      reporterId,
      subjectId: kind === 'user' ? targetId : authorId,
      /* a reported person is in `subjectId` alone, which is cleared with their account */
      targetId: kind === 'user' ? null : targetId,
      createdAt,
    })
    res.status(201).json({ id: reportId })
  })

  return router
}

/** The queue, mounted in adminRouter behind its role check. A report points at a canvas and
 *  gives no way into it: an admin opens one by viewing as someone who can. */
export const moderationRouter = express.Router()

moderationRouter.get('/', async (_req, res) => {
  const rows = await db
    .select({
      id: safetyReports.id,
      canvasId: safetyReports.canvasId,
      canvasOwnerId: canvases.ownerId,
      kind: safetyReports.kind,
      targetId: safetyReports.targetId,
      reason: safetyReports.reason,
      details: safetyReports.details,
      subjectId: safetyReports.subjectId,
      createdAt: safetyReports.createdAt,
    })
    .from(safetyReports)
    .leftJoin(canvases, eq(canvases.id, safetyReports.canvasId))
    .where(isNull(safetyReports.resolvedAt))
    .orderBy(asc(safetyReports.createdAt), asc(safetyReports.id))
    .limit(QUEUE_PAGE)
  const reports: SafetyReport[] = rows.map(({ canvasOwnerId, ...report }) => ({
    ...report,
    targetId: report.kind === 'user' ? report.subjectId : report.targetId,
    ...(canvasOwnerId ? { canvasOwnerId } : {}),
  }))
  res.json(reports)
})

moderationRouter.post('/:id/resolve', async (req, res) => {
  const [row] = await db
    .update(safetyReports)
    .set({ resolvedAt: Date.now(), resolvedBy: req.user!.id })
    .where(and(eq(safetyReports.id, req.params.id), isNull(safetyReports.resolvedAt)))
    .returning({ id: safetyReports.id })
  if (!row) return res.status(404).json({ error: 'Report is no longer pending.' })
  res.json({ ok: true })
})

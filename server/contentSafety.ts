import express from 'express'
import { and, asc, count, eq, gt, gte, isNull, or, sql } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import { REPORT_KINDS, SAFETY_PAGE_SIZE, type SafetyReport } from '../shared/contentSafety.ts'
import type { ActorKind, Canvas } from '../shared/types.ts'
import { canAccessCanvas } from './access.ts'
import * as actions from './actions.ts'
import { mentionableIds } from './canvasPeople.ts'
import { db } from './db/index.ts'
import { user } from './db/auth-schema.ts'
import { taskCanvasId } from './db/persist.ts'
import { canvases, comments, safetyReports, safetyTerms, userBlocks } from './db/schema.ts'
import { pendingRow } from './db/writes/rowQueue.ts'
import { holdForResponse } from './middleware/canvasLoading.ts'
import { NO_PAGES, store } from './store.ts'

// Installed Android builds can accept only the version they ship with.
const TERMS_VERSION = '1'
const HOUR_MS = 3_600_000
const MAX_REPORTS_PER_HOUR = 30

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

export async function requireAndroidTerms(req: express.Request, res: express.Response, next: express.NextFunction) {
  const contributes = ['POST', 'PUT', 'PATCH'].includes(req.method)
  if (req.get('X-Doop-Client') !== 'android' || !contributes || (await termsAccepted(req.user!.id))) return next()
  res.status(403).json({ error: 'Accept the community rules before contributing.' })
}

async function readableCanvas(res: express.Response, userId: string, canvasId: string): Promise<Canvas | undefined> {
  const canvas = await store.open(canvasId)
  if (!canvas) return undefined
  holdForResponse(res, canvasId, NO_PAGES)
  if (!(await canAccessCanvas(userId, canvas))) return undefined
  return store.getCanvas(canvasId)
}

// Agent replies carry the operator’s ID, and legacy replies may lack authorKind.
function humanAuthor(comment: {
  authorKind?: ActorKind | null
  parentId?: string | null
  fromUserId?: string | null
}): string | undefined {
  const human = comment.authorKind === 'user' || (!comment.authorKind && !comment.parentId)
  return human ? (comment.fromUserId ?? undefined) : undefined
}

// Android can still display comments outside the server’s 100-entry cache.
async function reportedComment(canvasId: string, id: string) {
  const live = (await actions.comments(canvasId)).find((item) => item.id === id)
  if (live) return live
  await pendingRow(comments, id)
  const [stored] = await db
    .select({ fromUserId: comments.fromUserId, authorKind: comments.authorKind, parentId: comments.parentId })
    .from(comments)
    .where(and(eq(comments.canvasId, canvasId), eq(comments.id, id)))
  return stored
}

async function wroteComment(canvasId: string, userId: string) {
  if ((await actions.comments(canvasId)).some((item) => humanAuthor(item) === userId)) return true
  const [stored] = await db
    .select({ id: comments.id })
    .from(comments)
    .where(
      and(
        eq(comments.canvasId, canvasId),
        eq(comments.fromUserId, userId),
        or(eq(comments.authorKind, 'user'), and(isNull(comments.authorKind), isNull(comments.parentId))),
      ),
    )
    .limit(1)
  return !!stored
}

async function accountExists(userId: string): Promise<boolean> {
  const [account] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId))
  return !!account
}

export function createSafetyRouter(isPresent: (canvasId: string, userId: string) => boolean): express.Router {
  async function isParticipant(canvas: Canvas, userId: string): Promise<boolean> {
    const met =
      isPresent(canvas.id, userId) ||
      (await mentionableIds(canvas)).includes(userId) ||
      (await wroteComment(canvas.id, userId))
    return met && accountExists(userId)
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

    const comment = kind === 'comment' ? await reportedComment(canvasId, targetId) : undefined
    const targetExists = {
      user: () => isParticipant(canvas, targetId),
      comment: () => !!comment,
      frame: () => canvas.frames.some((frame) => frame.id === targetId),
      task: async () => (await actions.task(canvasId, targetId)) != null || (await taskCanvasId(targetId)) === canvasId,
    }
    if (!(await targetExists[kind]())) return res.status(404).json({ error: 'This item is no longer available.' })

    const author = comment && humanAuthor(comment)
    const authorId = author && (await accountExists(author)) ? author : null
    const reportId = nanoid()
    const saved = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`safety-reports:${reporterId}`}))`)
      const createdAt = Date.now()
      const [recent] = await tx
        .select({ n: count() })
        .from(safetyReports)
        .where(and(eq(safetyReports.reporterId, reporterId), gte(safetyReports.createdAt, createdAt - HOUR_MS)))
      if (recent && recent.n >= MAX_REPORTS_PER_HOUR) return false
      await tx.insert(safetyReports).values({
        ...parsed.data,
        id: reportId,
        reporterId,
        subjectId: kind === 'user' ? targetId : authorId,
        // Account deletion clears subjectId but leaves targetId intact.
        targetId: kind === 'user' ? null : targetId,
        createdAt,
      })
      return true
    })
    if (!saved) return res.status(429).json({ error: 'Too many reports. Try again later.' })
    res.status(201).json({ id: reportId })
  })

  return router
}

export const moderationRouter = express.Router()

moderationRouter.get('/', async (req, res) => {
  let after
  if (req.query.after !== undefined) {
    const cursor = typeof req.query.after === 'string' && /^(\d{1,15})\.([A-Za-z0-9_-]{1,128})$/.exec(req.query.after)
    if (!cursor) return res.status(400).json({ error: 'Invalid report cursor.' })
    const at = Number(cursor[1])
    after = or(gt(safetyReports.createdAt, at), and(eq(safetyReports.createdAt, at), gt(safetyReports.id, cursor[2]!)))
  }
  const rows = await db
    .select({
      id: safetyReports.id,
      canvasId: safetyReports.canvasId,
      canvasOwnerId: canvases.ownerId,
      kind: safetyReports.kind,
      threadId: comments.parentId,
      targetId: safetyReports.targetId,
      reason: safetyReports.reason,
      details: safetyReports.details,
      subjectId: safetyReports.subjectId,
      createdAt: safetyReports.createdAt,
    })
    .from(safetyReports)
    .leftJoin(canvases, eq(canvases.id, safetyReports.canvasId))
    .leftJoin(
      comments,
      and(
        eq(safetyReports.kind, 'comment'),
        eq(comments.id, safetyReports.targetId),
        eq(comments.canvasId, safetyReports.canvasId),
      ),
    )
    .where(and(isNull(safetyReports.resolvedAt), after))
    .orderBy(asc(safetyReports.createdAt), asc(safetyReports.id))
    .limit(SAFETY_PAGE_SIZE)
  const reports: SafetyReport[] = rows.map(({ canvasOwnerId, threadId, ...report }) => ({
    ...report,
    ...(threadId ? { threadId } : {}),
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

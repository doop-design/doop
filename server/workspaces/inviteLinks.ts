import { createHash, randomBytes } from 'node:crypto'
import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { env } from '../env.ts'
import { db } from '../db/index.ts'
import * as t from '../db/schema.ts'
import * as authSchema from '../db/authSchema.ts'
import { holdWorkspaceRow } from '../db/writes/canvasRow.ts'
import { messageOf } from '../http/http.ts'
import { notifyUsers } from '../http/userEvents.ts'
import { mailerConfigured, sendMail } from '../ops/mailer.ts'
import { accessWrite } from './accessReads.ts'
import { insertMember, notifyMemberAdded } from './workspaceMembers.ts'
import type { GivenRole } from '../../shared/api/workspaces.ts'
import type { CreatedWorkspaceInviteLink, WorkspaceInviteLink } from '../../shared/api/invites.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const LIST_LIMIT = 100

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char)
}

function hashInviteToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function roleOf(role: string): GivenRole {
  return role === 'admin' ? 'admin' : 'member'
}

function inviteEmailContent(opts: {
  invitedByName: string
  workspaceName: string
  role: GivenRole
  expiresAt: number
  url: string
}): { subject: string; text: string; html: string } {
  const { invitedByName, workspaceName, role, expiresAt, url } = opts
  const roleLabel = role === 'admin' ? 'an admin' : 'a member'
  const expiresLabel = `${new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(expiresAt)} UTC`
  const subject = `${invitedByName} invited you to "${workspaceName}" on doop`
  const text = [
    `${invitedByName} invited you to join the "${workspaceName}" workspace on doop as ${roleLabel}.`,
    '',
    `Open this one-time link to accept your invitation (expires ${expiresLabel}):`,
    '',
    url,
    '',
    "If you weren't expecting this invitation, you can safely ignore this email.",
  ].join('\n')

  const safeInviter = escapeHtml(invitedByName)
  const safeWorkspace = escapeHtml(workspaceName)
  const safeUrl = escapeHtml(url)
  const safeExpires = escapeHtml(expiresLabel)
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:32px;">
          <h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;font-weight:600;color:#111827;">You're invited to ${safeWorkspace}</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#374151;">
            <strong>${safeInviter}</strong> invited you to join the <strong>${safeWorkspace}</strong> workspace on doop as ${escapeHtml(roleLabel)}.
          </p>
          <p style="margin:0 0 24px;font-size:14px;line-height:1.5;color:#4b5563;">
            This is a one-time invitation link and expires on ${safeExpires}.
          </p>
          <p style="margin:0 0 24px;">
            <a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#111827;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">Accept invitation</a>
          </p>
          <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#6b7280;">
            Or copy and paste this link into your browser:
          </p>
          <p style="margin:0 0 24px;font-size:13px;line-height:1.5;word-break:break-all;">
            <a href="${safeUrl}" style="color:#111827;">${safeUrl}</a>
          </p>
          <p style="margin:0;font-size:12px;line-height:1.5;color:#9ca3af;">
            If you weren't expecting this invitation, you can safely ignore this email.
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`
  return { subject, text, html }
}

export interface StoredInviteLink {
  id: string
  workspaceId: string
  workspaceName: string
  role: GivenRole
  email: string | null
  invitedBy: string | null
  invitedByName: string
  createdAt: number
  expiresAt: number
  usedAt: number | null
  usedBy: string | null
}

export async function createWorkspaceInviteLink(opts: {
  workspaceId: string
  workspaceName: string
  role: GivenRole
  email: string | null
  invitedBy: string
  invitedByName: string
  expiresInDays: number
}): Promise<CreatedWorkspaceInviteLink> {
  const rawToken = randomBytes(32).toString('base64url')
  const tokenHash = hashInviteToken(rawToken)
  const id = nanoid(12)
  const now = Date.now()
  const expiresAt = now + opts.expiresInDays * DAY_MS

  await accessWrite(
    db.insert(t.workspaceInviteLinks).values({
      id,
      workspaceId: opts.workspaceId,
      tokenHash,
      role: opts.role,
      email: opts.email,
      invitedBy: opts.invitedBy,
      createdAt: now,
      expiresAt,
      usedAt: null,
      usedBy: null,
    }),
  )

  const url = `${env.BETTER_AUTH_URL.replace(/\/$/, '')}/invite/${rawToken}`
  const invite: WorkspaceInviteLink = {
    id,
    role: opts.role,
    email: opts.email,
    invitedByName: opts.invitedByName,
    createdAt: now,
    expiresAt,
    usedAt: null,
    usedByName: null,
    status: 'active',
  }

  if (opts.email && mailerConfigured) {
    try {
      const content = inviteEmailContent({
        invitedByName: opts.invitedByName,
        workspaceName: opts.workspaceName,
        role: opts.role,
        expiresAt,
        url,
      })
      await sendMail({ to: opts.email, ...content })
      return { invite, url, emailSent: true }
    } catch (err) {
      return { invite, url, emailSent: false, emailError: messageOf(err, 'Failed to send invitation email') }
    }
  }

  return { invite, url, emailSent: false }
}

export async function listWorkspaceInviteLinks(workspaceId: string): Promise<WorkspaceInviteLink[]> {
  const rows = await db
    .select({
      id: t.workspaceInviteLinks.id,
      role: t.workspaceInviteLinks.role,
      email: t.workspaceInviteLinks.email,
      invitedBy: t.workspaceInviteLinks.invitedBy,
      createdAt: t.workspaceInviteLinks.createdAt,
      expiresAt: t.workspaceInviteLinks.expiresAt,
      usedAt: t.workspaceInviteLinks.usedAt,
      usedBy: t.workspaceInviteLinks.usedBy,
    })
    .from(t.workspaceInviteLinks)
    .where(eq(t.workspaceInviteLinks.workspaceId, workspaceId))
    .orderBy(desc(t.workspaceInviteLinks.createdAt))
    .limit(LIST_LIMIT)

  const userIds = [...new Set(rows.flatMap((row) => [row.invitedBy, row.usedBy]).filter((id): id is string => !!id))]
  const people = userIds.length
    ? await db
        .select({ id: authSchema.user.id, name: authSchema.user.name })
        .from(authSchema.user)
        .where(inArray(authSchema.user.id, userIds))
    : []
  const names = new Map(people.map((person) => [person.id, person.name]))
  const now = Date.now()

  return rows.map((row) => ({
    id: row.id,
    role: roleOf(row.role),
    email: row.email,
    invitedByName: (row.invitedBy && names.get(row.invitedBy)) || 'Workspace admin',
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    usedAt: row.usedAt,
    usedByName: row.usedBy ? (names.get(row.usedBy) ?? null) : null,
    status: row.usedAt != null ? 'used' : row.expiresAt <= now ? 'expired' : 'active',
  }))
}

export async function revokeWorkspaceInviteLink(workspaceId: string, inviteId: string): Promise<boolean> {
  const deleted = await accessWrite(
    db
      .delete(t.workspaceInviteLinks)
      .where(
        and(
          eq(t.workspaceInviteLinks.id, inviteId),
          eq(t.workspaceInviteLinks.workspaceId, workspaceId),
          isNull(t.workspaceInviteLinks.usedAt),
        ),
      )
      .returning({ id: t.workspaceInviteLinks.id }),
  )
  return deleted.length > 0
}

export async function findInviteLinkByToken(token: string): Promise<StoredInviteLink | null> {
  if (!token) return null
  const [row] = await db
    .select({
      id: t.workspaceInviteLinks.id,
      workspaceId: t.workspaceInviteLinks.workspaceId,
      workspaceName: t.workspaces.name,
      role: t.workspaceInviteLinks.role,
      email: t.workspaceInviteLinks.email,
      invitedBy: t.workspaceInviteLinks.invitedBy,
      invitedByName: authSchema.user.name,
      createdAt: t.workspaceInviteLinks.createdAt,
      expiresAt: t.workspaceInviteLinks.expiresAt,
      usedAt: t.workspaceInviteLinks.usedAt,
      usedBy: t.workspaceInviteLinks.usedBy,
    })
    .from(t.workspaceInviteLinks)
    .innerJoin(t.workspaces, eq(t.workspaces.id, t.workspaceInviteLinks.workspaceId))
    .leftJoin(authSchema.user, eq(authSchema.user.id, t.workspaceInviteLinks.invitedBy))
    .where(eq(t.workspaceInviteLinks.tokenHash, hashInviteToken(token)))
  if (!row) return null
  return {
    ...row,
    role: roleOf(row.role),
    invitedByName: row.invitedByName ?? 'Workspace admin',
  }
}

export async function claimInviteLinkForSignup(inviteId: string, now: number): Promise<boolean> {
  const claimed = await accessWrite(
    db
      .update(t.workspaceInviteLinks)
      .set({ usedAt: now })
      .where(
        and(
          eq(t.workspaceInviteLinks.id, inviteId),
          isNull(t.workspaceInviteLinks.usedAt),
          gt(t.workspaceInviteLinks.expiresAt, now),
        ),
      )
      .returning({ id: t.workspaceInviteLinks.id }),
  )
  return claimed.length > 0
}

export async function unclaimInviteLink(inviteId: string): Promise<void> {
  await accessWrite(
    db
      .update(t.workspaceInviteLinks)
      .set({ usedAt: null })
      .where(and(eq(t.workspaceInviteLinks.id, inviteId), isNull(t.workspaceInviteLinks.usedBy))),
  )
}

export async function completeInviteSignupMembership(opts: {
  inviteId: string
  workspaceId: string
  userId: string
  role: GivenRole
  addedBy: string
}): Promise<void> {
  const added = await accessWrite(
    db.transaction(async (tx) => {
      const inserted = await insertMember(tx, {
        workspaceId: opts.workspaceId,
        userId: opts.userId,
        role: opts.role,
        addedBy: opts.addedBy,
      })
      await tx
        .update(t.workspaceInviteLinks)
        .set({ usedBy: opts.userId })
        .where(eq(t.workspaceInviteLinks.id, opts.inviteId))
      return inserted
    }),
  )
  if (added) {
    notifyMemberAdded(opts.workspaceId)
    notifyUsers([opts.userId], { type: 'canvases' })
  }
}

export async function acceptInviteForSignedInUser(opts: {
  inviteId: string
  workspaceId: string
  userId: string
  role: GivenRole
  addedBy: string
  now: number
}): Promise<'joined' | 'already_member' | 'used' | 'missing'> {
  const result = await accessWrite(
    db.transaction(async (tx) => {
      if (!(await holdWorkspaceRow(tx, opts.workspaceId))) return 'missing'
      const [existing] = await tx
        .select({ userId: t.workspaceMembers.userId })
        .from(t.workspaceMembers)
        .where(and(eq(t.workspaceMembers.workspaceId, opts.workspaceId), eq(t.workspaceMembers.userId, opts.userId)))
      if (existing) return 'already_member'
      const [claimed] = await tx
        .update(t.workspaceInviteLinks)
        .set({ usedAt: opts.now, usedBy: opts.userId })
        .where(
          and(
            eq(t.workspaceInviteLinks.id, opts.inviteId),
            isNull(t.workspaceInviteLinks.usedAt),
            gt(t.workspaceInviteLinks.expiresAt, opts.now),
          ),
        )
        .returning({ id: t.workspaceInviteLinks.id })
      if (!claimed) return 'used'
      await insertMember(tx, {
        workspaceId: opts.workspaceId,
        userId: opts.userId,
        role: opts.role,
        addedBy: opts.addedBy,
      })
      return 'joined'
    }),
  )
  if (result === 'joined') {
    notifyMemberAdded(opts.workspaceId)
    notifyUsers([opts.userId], { type: 'canvases' })
  }
  return result
}

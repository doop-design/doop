import express from 'express'
import { APIError } from 'better-auth/api'
import { eq, sql } from 'drizzle-orm'
import { clientAddress, createAccountWithoutSignupGate, issueSessionCookie } from '../../accounts/auth.ts'
import { db } from '../../db/index.ts'
import * as authSchema from '../../db/authSchema.ts'
import { refuse, routesOn } from '../../http/apiRoute.ts'
import { optionalSession } from '../../http/middleware/session.ts'
import { rateLimiter } from '../../http/rateLimit.ts'
import { mailerConfigured } from '../../ops/mailer.ts'
import {
  acceptInviteForSignedInUser,
  claimInviteLinkForSignup,
  completeInviteSignupMembership,
  createWorkspaceInviteLink,
  findInviteLinkByToken,
  listWorkspaceInviteLinks,
  revokeWorkspaceInviteLink,
  unclaimInviteLink,
} from '../inviteLinks.ts'
import { workspaceActive } from '../workspaceBilling.ts'
import { isWorkspaceMember } from '../workspaceMembers.ts'
import { canGrow, getWorkspace, planRequired, workspace } from '../workspaces.ts'

export const workspaceInviteLinksRouter = express.Router()
const onWorkspace = routesOn(workspaceInviteLinksRouter, '/api/workspaces')

onWorkspace('GET /api/workspaces/:id/invite-links', workspace('admin'), async ({ workspace: ws }) => ({
  links: await listWorkspaceInviteLinks(ws.id),
  mailerConfigured,
}))

onWorkspace('POST /api/workspaces/:id/invite-links', canGrow, async ({ workspace: ws, user, body, res }) => {
  if (body.email) {
    const [existing] = await db
      .select({ id: authSchema.user.id })
      .from(authSchema.user)
      .where(eq(sql`lower(${authSchema.user.email})`, body.email))
    if (existing) {
      if (await isWorkspaceMember(ws.id, existing.id)) {
        return refuse(409, {
          error: 'This person is already a member of this workspace.',
          code: 'ALREADY_MEMBER',
        })
      }
      return refuse(409, {
        error: 'An account with this email already exists — add them directly in People above.',
        code: 'ACCOUNT_EXISTS',
      })
    }
  }
  res.setHeader('Cache-Control', 'no-store')
  return createWorkspaceInviteLink({
    workspaceId: ws.id,
    workspaceName: ws.name,
    role: body.role,
    email: body.email ?? null,
    invitedBy: user.id,
    invitedByName: user.name,
    expiresInDays: body.expiresInDays,
  })
})

onWorkspace(
  'DELETE /api/workspaces/:id/invite-links/:inviteId',
  workspace('admin'),
  async ({ workspace: ws, params }) => {
    const revoked = await revokeWorkspaceInviteLink(ws.id, params.inviteId)
    return revoked ? { ok: true } : refuse(404, 'invite link not found')
  },
)

const inviteReads = rateLimiter({ limit: 40, windowMs: 10 * 60_000 })
const inviteAccepts = rateLimiter({ limit: 15, windowMs: 10 * 60_000 })

export function mountPublicInviteRoutes(app: express.Express): void {
  const on = routesOn(app)
  const publicInvite = { load: optionalSession, admit: () => ({}) }

  on('GET /api/invites/:token', publicInvite, async ({ req, res, params }) => {
    res.setHeader('Cache-Control', 'no-store')
    const key = clientAddress(req) ?? 'unknown'
    if (!inviteReads.take(key)) return refuse(429, 'too many requests — try again later')

    const invite = await findInviteLinkByToken(params.token)
    if (!invite) return { status: 'invalid' }
    if (invite.usedAt != null) return { status: 'used', workspaceName: invite.workspaceName }
    if (invite.expiresAt <= Date.now()) return { status: 'expired', workspaceName: invite.workspaceName }

    const signedInUser = req.user ?? null
    const alreadyMember = signedInUser ? await isWorkspaceMember(invite.workspaceId, signedInUser.id) : false
    const emailMismatch =
      !!signedInUser && !!invite.email && signedInUser.email.toLowerCase() !== invite.email.toLowerCase()

    return {
      status: 'valid',
      workspaceName: invite.workspaceName,
      role: invite.role,
      email: invite.email,
      invitedByName: invite.invitedByName,
      expiresAt: invite.expiresAt,
      signedInAs: signedInUser ? { name: signedInUser.name, email: signedInUser.email } : null,
      alreadyMember,
      ...(alreadyMember ? { workspaceId: invite.workspaceId } : {}),
      emailMismatch,
    }
  })

  on('POST /api/invites/:token/accept', publicInvite, async ({ req, res, params, body }) => {
    res.setHeader('Cache-Control', 'no-store')
    const key = clientAddress(req) ?? 'unknown'
    if (!inviteAccepts.take(key)) return refuse(429, 'too many requests — try again later')
    if (req.impersonatedBy) return refuse(403, 'viewing as another user — read only')

    const invite = await findInviteLinkByToken(params.token)
    if (!invite) return refuse(404, { error: 'This invite link is invalid.', code: 'INVITE_INVALID' })
    const now = Date.now()
    if (invite.usedAt != null) {
      return refuse(410, { error: 'This invite link has already been used.', code: 'INVITE_USED' })
    }
    if (invite.expiresAt <= now) {
      return refuse(410, { error: 'This invite link has expired.', code: 'INVITE_EXPIRED' })
    }

    if (req.user) {
      if (invite.email && req.user.email.toLowerCase() !== invite.email.toLowerCase()) {
        return refuse(403, { error: 'This invite link is for a different email address.', code: 'EMAIL_MISMATCH' })
      }
      if (await isWorkspaceMember(invite.workspaceId, req.user.id)) {
        return { ok: true, workspaceId: invite.workspaceId, alreadyMember: true }
      }
      const ws = await getWorkspace(invite.workspaceId)
      if (!ws) return refuse(404, { error: 'This invite link is invalid.', code: 'INVITE_INVALID' })
      if (!(await workspaceActive(ws.id))) return planRequired(ws)

      const outcome = await acceptInviteForSignedInUser({
        inviteId: invite.id,
        workspaceId: invite.workspaceId,
        userId: req.user.id,
        role: invite.role,
        addedBy: invite.invitedBy ?? req.user.id,
        now,
      })
      if (outcome === 'missing') return refuse(404, { error: 'This invite link is invalid.', code: 'INVITE_INVALID' })
      if (outcome === 'used') {
        return refuse(410, { error: 'This invite link has already been used.', code: 'INVITE_USED' })
      }
      if (outcome === 'already_member') {
        return { ok: true, workspaceId: invite.workspaceId, alreadyMember: true }
      }
      return { ok: true, workspaceId: invite.workspaceId }
    }

    if (!body.name || !body.email || !body.password) {
      return refuse(400, 'name, email, and password are required')
    }
    if (invite.email && body.email !== invite.email.toLowerCase()) {
      return refuse(403, { error: 'This invite link is for a different email address.', code: 'EMAIL_MISMATCH' })
    }
    const [existing] = await db
      .select({ id: authSchema.user.id })
      .from(authSchema.user)
      .where(eq(sql`lower(${authSchema.user.email})`, body.email))
    if (existing) {
      return refuse(409, {
        error: 'An account with this email already exists. Sign in first to accept this invite.',
        code: 'ACCOUNT_EXISTS',
      })
    }
    const ws = await getWorkspace(invite.workspaceId)
    if (!ws) return refuse(404, { error: 'This invite link is invalid.', code: 'INVITE_INVALID' })
    if (!(await workspaceActive(ws.id))) return planRequired(ws)

    const claimed = await claimInviteLinkForSignup(invite.id, now)
    if (!claimed) {
      return refuse(410, { error: 'This invite link has already been used.', code: 'INVITE_USED' })
    }

    let created: Awaited<ReturnType<typeof createAccountWithoutSignupGate>> | undefined
    try {
      created = await createAccountWithoutSignupGate({
        name: body.name,
        email: body.email,
        password: body.password,
        role: 'user',
        emailVerified: !!invite.email,
      })
      await completeInviteSignupMembership({
        inviteId: invite.id,
        workspaceId: invite.workspaceId,
        userId: created.id,
        role: invite.role,
        addedBy: invite.invitedBy ?? created.id,
      })
      await issueSessionCookie(created.id, req, res)
      return { ok: true, workspaceId: invite.workspaceId }
    } catch (err) {
      if (!created) await unclaimInviteLink(invite.id).catch(() => {})
      if (err instanceof APIError) {
        const code = (err.body as { code?: string } | undefined)?.code
        if (code === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' || code === 'USER_ALREADY_EXISTS') {
          return refuse(409, {
            error: 'An account with this email already exists. Sign in first to accept this invite.',
            code: 'ACCOUNT_EXISTS',
          })
        }
        if (code === 'INVALID_EMAIL' || code === 'PASSWORD_TOO_LONG' || code === 'PASSWORD_TOO_SHORT') {
          return refuse(400, err.message || 'invalid account details')
        }
      }
      throw err
    }
  })
}

import { createHash, randomBytes } from 'node:crypto'
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm'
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
import { insertMember, notifyMemberAdded, upsertMemberRole } from './workspaceMembers.ts'
import type { GivenRole } from '../../shared/api/workspaces.ts'
import type { CreatedWorkspaceInviteLink, WorkspaceInviteLink } from '../../shared/api/invites.ts'
import type { Locale } from '../../shared/locales.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const HISTORY_LIMIT = 100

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

interface InviteEmailCopy {
  htmlLang: Locale
  dateLocale: string
  roleAdmin: string
  roleMember: string
  subject: (inviter: string, workspace: string) => string
  heading: (safeWorkspace: string) => string
  bodyText: (inviter: string, workspace: string, roleLabel: string) => string
  bodyHtml: (safeInviter: string, safeWorkspace: string, safeRole: string) => string
  expiresText: (expires: string) => string
  expiresHtml: (safeExpires: string) => string
  cta: string
  copyHint: string
  ignore: string
}

const INVITE_EMAIL_COPY: Record<Locale, InviteEmailCopy> = {
  en: {
    htmlLang: 'en',
    dateLocale: 'en-US',
    roleAdmin: 'an admin',
    roleMember: 'a member',
    subject: (inviter, workspace) => `${inviter} invited you to "${workspace}" on doop`,
    heading: (safeWorkspace) => `You're invited to ${safeWorkspace}`,
    bodyText: (inviter, workspace, roleLabel) =>
      `${inviter} invited you to join the "${workspace}" workspace on doop as ${roleLabel}.`,
    bodyHtml: (safeInviter, safeWorkspace, safeRole) =>
      `<strong>${safeInviter}</strong> invited you to join the <strong>${safeWorkspace}</strong> workspace on doop as ${safeRole}.`,
    expiresText: (expires) => `Open this one-time link to accept your invitation (expires ${expires}):`,
    expiresHtml: (safeExpires) => `This is a one-time invitation link and expires on ${safeExpires}.`,
    cta: 'Accept invitation',
    copyHint: 'Or copy and paste this link into your browser:',
    ignore: "If you weren't expecting this invitation, you can safely ignore this email.",
  },
  ru: {
    htmlLang: 'ru',
    dateLocale: 'ru-RU',
    roleAdmin: 'администратор',
    roleMember: 'участник',
    subject: (inviter, workspace) => `${inviter} приглашает вас в пространство «${workspace}»`,
    heading: (safeWorkspace) => `Приглашение в пространство «${safeWorkspace}»`,
    bodyText: (inviter, workspace, roleLabel) =>
      `${inviter} приглашает вас присоединиться к пространству «${workspace}» с ролью «${roleLabel}».`,
    bodyHtml: (safeInviter, safeWorkspace, safeRole) =>
      `<strong>${safeInviter}</strong> приглашает вас присоединиться к пространству <strong>«${safeWorkspace}»</strong> с ролью <strong>${safeRole}</strong>.`,
    expiresText: (expires) =>
      `Перейдите по этой одноразовой ссылке, чтобы принять приглашение (действует до ${expires}):`,
    expiresHtml: (safeExpires) => `Это одноразовая ссылка-приглашение. Она действует до ${safeExpires}.`,
    cta: 'Принять приглашение',
    copyHint: 'Или скопируйте и вставьте эту ссылку в адресную строку браузера:',
    ignore: 'Если вы не ожидали это приглашение, просто проигнорируйте это письмо.',
  },
  'pt-BR': {
    htmlLang: 'pt-BR',
    dateLocale: 'pt-BR',
    roleAdmin: 'administrador',
    roleMember: 'membro',
    subject: (inviter, workspace) => `${inviter} convidou você para "${workspace}" no doop`,
    heading: (safeWorkspace) => `Você foi convidado para ${safeWorkspace}`,
    bodyText: (inviter, workspace, roleLabel) =>
      `${inviter} convidou você para entrar no espaço "${workspace}" no doop como ${roleLabel}.`,
    bodyHtml: (safeInviter, safeWorkspace, safeRole) =>
      `<strong>${safeInviter}</strong> convidou você para entrar no espaço <strong>${safeWorkspace}</strong> no doop como <strong>${safeRole}</strong>.`,
    expiresText: (expires) => `Abra este link de uso único para aceitar seu convite (expira em ${expires}):`,
    expiresHtml: (safeExpires) => `Este é um link de convite de uso único e expira em ${safeExpires}.`,
    cta: 'Aceitar convite',
    copyHint: 'Ou copie e cole este link no seu navegador:',
    ignore: 'Se você não estava esperando este convite, pode ignorar este e-mail com segurança.',
  },
  'zh-CN': {
    htmlLang: 'zh-CN',
    dateLocale: 'zh-CN',
    roleAdmin: '管理员',
    roleMember: '成员',
    subject: (inviter, workspace) => `${inviter} 邀请你加入 doop 上的「${workspace}」`,
    heading: (safeWorkspace) => `你受邀加入「${safeWorkspace}」`,
    bodyText: (inviter, workspace, roleLabel) =>
      `${inviter} 邀请你以${roleLabel}身份加入 doop 上的「${workspace}」工作区。`,
    bodyHtml: (safeInviter, safeWorkspace, safeRole) =>
      `<strong>${safeInviter}</strong> 邀请你以<strong>${safeRole}</strong>身份加入 doop 上的<strong>「${safeWorkspace}」</strong>工作区。`,
    expiresText: (expires) => `打开此一次性链接以接受邀请（有效期至 ${expires}）：`,
    expiresHtml: (safeExpires) => `这是一次性邀请链接，有效期至 ${safeExpires}。`,
    cta: '接受邀请',
    copyHint: '或者将此链接复制并粘贴到浏览器中：',
    ignore: '如果你并未预期收到此邀请，可以安全地忽略这封邮件。',
  },
}

export function inviteEmailContent(opts: {
  invitedByName: string
  workspaceName: string
  role: GivenRole
  expiresAt: number
  url: string
  locale?: Locale
}): { subject: string; text: string; html: string } {
  const { invitedByName, workspaceName, role, expiresAt, url, locale = env.DEFAULT_LOCALE } = opts
  const copy = INVITE_EMAIL_COPY[locale]
  const roleLabel = role === 'admin' ? copy.roleAdmin : copy.roleMember
  const expiresLabel = `${new Intl.DateTimeFormat(copy.dateLocale, { dateStyle: 'long', timeZone: 'UTC' }).format(expiresAt)} UTC`
  const subject = copy.subject(invitedByName, workspaceName)
  const text = [
    copy.bodyText(invitedByName, workspaceName, roleLabel),
    '',
    copy.expiresText(expiresLabel),
    '',
    url,
    '',
    copy.ignore,
  ].join('\n')

  const safeInviter = escapeHtml(invitedByName)
  const safeWorkspace = escapeHtml(workspaceName)
  const safeRole = escapeHtml(roleLabel)
  const safeUrl = escapeHtml(url)
  const safeExpires = escapeHtml(expiresLabel)
  const html = `<!doctype html>
<html lang="${copy.htmlLang}">
  <body style="margin:0;padding:24px;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
      <tr>
        <td style="padding:32px;">
          <h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;font-weight:600;color:#111827;">${copy.heading(safeWorkspace)}</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#374151;">
            ${copy.bodyHtml(safeInviter, safeWorkspace, safeRole)}
          </p>
          <p style="margin:0 0 24px;font-size:14px;line-height:1.5;color:#4b5563;">
            ${copy.expiresHtml(safeExpires)}
          </p>
          <p style="margin:0 0 24px;">
            <a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#111827;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">${escapeHtml(copy.cta)}</a>
          </p>
          <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#6b7280;">
            ${escapeHtml(copy.copyHint)}
          </p>
          <p style="margin:0 0 24px;font-size:13px;line-height:1.5;word-break:break-all;">
            <a href="${safeUrl}" style="color:#111827;">${safeUrl}</a>
          </p>
          <p style="margin:0;font-size:12px;line-height:1.5;color:#9ca3af;">
            ${escapeHtml(copy.ignore)}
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
  const now = Date.now()
  const columns = {
    id: t.workspaceInviteLinks.id,
    role: t.workspaceInviteLinks.role,
    email: t.workspaceInviteLinks.email,
    invitedBy: t.workspaceInviteLinks.invitedBy,
    createdAt: t.workspaceInviteLinks.createdAt,
    expiresAt: t.workspaceInviteLinks.expiresAt,
    usedAt: t.workspaceInviteLinks.usedAt,
    usedBy: t.workspaceInviteLinks.usedBy,
  }
  const [activeRows, historyRows] = await Promise.all([
    db
      .select(columns)
      .from(t.workspaceInviteLinks)
      .where(
        and(
          eq(t.workspaceInviteLinks.workspaceId, workspaceId),
          isNull(t.workspaceInviteLinks.usedAt),
          gt(t.workspaceInviteLinks.expiresAt, now),
        ),
      )
      .orderBy(desc(t.workspaceInviteLinks.createdAt)),
    db
      .select(columns)
      .from(t.workspaceInviteLinks)
      .where(
        and(
          eq(t.workspaceInviteLinks.workspaceId, workspaceId),
          or(isNotNull(t.workspaceInviteLinks.usedAt), lte(t.workspaceInviteLinks.expiresAt, now)),
        ),
      )
      .orderBy(desc(t.workspaceInviteLinks.createdAt))
      .limit(HISTORY_LIMIT),
  ])
  const seen = new Set<string>()
  const rows = [...activeRows, ...historyRows].filter((row) => {
    if (seen.has(row.id)) return false
    seen.add(row.id)
    return true
  })

  const userIds = [...new Set(rows.flatMap((row) => [row.invitedBy, row.usedBy]).filter((id): id is string => !!id))]
  const people = userIds.length
    ? await db
        .select({ id: authSchema.user.id, name: authSchema.user.name })
        .from(authSchema.user)
        .where(inArray(authSchema.user.id, userIds))
    : []
  const names = new Map(people.map((person) => [person.id, person.name]))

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
      const changed = await upsertMemberRole(tx, {
        workspaceId: opts.workspaceId,
        userId: opts.userId,
        role: opts.role,
        addedBy: opts.addedBy,
      })
      await tx
        .update(t.workspaceInviteLinks)
        .set({ usedBy: opts.userId })
        .where(eq(t.workspaceInviteLinks.id, opts.inviteId))
      return changed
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

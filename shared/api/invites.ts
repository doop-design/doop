import { z } from 'zod'
import { json, type RouteTable } from './route.ts'
import type { GivenRole } from './workspaces.ts'

export type WorkspaceInviteLinkStatus = 'active' | 'used' | 'expired'

export interface WorkspaceInviteLink {
  id: string
  role: GivenRole
  email: string | null
  invitedByName: string
  createdAt: number
  expiresAt: number
  usedAt: number | null
  usedByName: string | null
  status: WorkspaceInviteLinkStatus
}

export interface CreatedWorkspaceInviteLink {
  invite: WorkspaceInviteLink
  url: string
  emailSent: boolean
  emailError?: string
}

export type PublicInviteView =
  | { status: 'invalid' }
  | { status: 'expired'; workspaceName: string }
  | { status: 'used'; workspaceName: string }
  | {
      status: 'valid'
      workspaceName: string
      role: GivenRole
      email: string | null
      invitedByName: string
      expiresAt: number
      signedInAs: { name: string; email: string } | null
      alreadyMember: boolean
      workspaceId?: string
      emailMismatch: boolean
    }

const EMAIL_RULE = 'a valid email is required'

export const inviteRoutes = {
  'GET /api/workspaces/:id/invite-links': {
    answer: json<{ links: WorkspaceInviteLink[]; mailerConfigured: boolean }>(),
  },
  'POST /api/workspaces/:id/invite-links': {
    body: z.object({
      role: z.enum(['member', 'admin'], 'role must be admin or member').default('member').catch('member'),
      email: z.string(EMAIL_RULE).trim().toLowerCase().includes('@', EMAIL_RULE).optional(),
      expiresInDays: z
        .number('expiresInDays must be a whole number from 1 to 90')
        .int()
        .min(1)
        .max(90)
        .default(7)
        .catch(7),
    }),
    answer: json<CreatedWorkspaceInviteLink>(),
  },
  'DELETE /api/workspaces/:id/invite-links/:inviteId': {
    answer: json<{ ok: true }>(),
  },
  'GET /api/invites/:token': {
    answer: json<PublicInviteView>(),
  },
  'POST /api/invites/:token/accept': {
    body: z.object({
      name: z.string().trim().min(1).max(120).optional(),
      email: z.string().trim().toLowerCase().includes('@').optional(),
      password: z
        .string()
        .min(8, 'password must be at least 8 characters')
        .max(128, 'password must be at most 128 characters')
        .optional(),
    }),
    answer: json<{ ok: true; workspaceId: string; alreadyMember?: boolean }>(),
  },
} satisfies RouteTable

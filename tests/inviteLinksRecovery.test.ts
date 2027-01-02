import type express from 'express'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  clientAddress: vi.fn(() => '127.0.0.1'),
  createAccountWithoutSignupGate: vi.fn(),
  issueSessionCookie: vi.fn(),
  findInviteLinkByToken: vi.fn(),
  claimInviteLinkForSignup: vi.fn(),
  completeInviteSignupMembership: vi.fn(),
  unclaimInviteLink: vi.fn(),
  getWorkspace: vi.fn(),
  workspaceActive: vi.fn(),
  dbSelect: vi.fn(),
}))

vi.mock('../server/accounts/auth.ts', () => ({
  clientAddress: mocks.clientAddress,
  createAccountWithoutSignupGate: mocks.createAccountWithoutSignupGate,
  issueSessionCookie: mocks.issueSessionCookie,
}))

vi.mock('../server/http/middleware/session.ts', () => ({
  optionalSession: (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
}))

vi.mock('../server/workspaces/inviteLinks.ts', () => ({
  acceptInviteForSignedInUser: vi.fn(),
  claimInviteLinkForSignup: mocks.claimInviteLinkForSignup,
  completeInviteSignupMembership: mocks.completeInviteSignupMembership,
  createWorkspaceInviteLink: vi.fn(),
  findInviteLinkByToken: mocks.findInviteLinkByToken,
  listWorkspaceInviteLinks: vi.fn(),
  revokeWorkspaceInviteLink: vi.fn(),
  unclaimInviteLink: mocks.unclaimInviteLink,
}))

vi.mock('../server/workspaces/workspaceBilling.ts', () => ({
  workspaceActive: mocks.workspaceActive,
}))

vi.mock('../server/workspaces/workspaceMembers.ts', () => ({
  isWorkspaceMember: vi.fn(),
}))

vi.mock('../server/workspaces/workspaces.ts', () => ({
  canGrow: { admit: () => ({}) },
  getWorkspace: mocks.getWorkspace,
  planRequired: vi.fn(),
  workspace: () => ({ admit: () => ({}) }),
}))

vi.mock('../server/db/index.ts', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: mocks.dbSelect,
      }),
    }),
  },
}))

const { mountPublicInviteRoutes } = await import('../server/workspaces/routes/inviteLinks.ts')

function captureAcceptHandler(): express.RequestHandler {
  let handlers: express.RequestHandler[] = []
  const app = {
    get: vi.fn(),
    post: vi.fn((path: string, ...fns: express.RequestHandler[]) => {
      if (path === '/api/invites/:token/accept') handlers = fns
    }),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  }
  mountPublicInviteRoutes(app as unknown as express.Express)
  if (!handlers.length) throw new Error('accept route not registered')
  return async (req, res, next) => {
    let idx = 0
    const step: express.NextFunction = (err?: unknown) => {
      if (err) {
        next(err)
        return
      }
      const fn = handlers[idx++]
      if (fn) {
        Promise.resolve(fn(req, res, step)).catch((err: unknown) => next(err))
      }
    }
    step()
  }
}

async function runAccept(handler: express.RequestHandler) {
  const req = {
    url: '/api/invites/sample-token/accept',
    params: { token: 'sample-token' },
    query: {},
    body: { name: 'Newcomer', email: 'new@example.test', password: 'password12345' },
    headers: {},
    user: undefined,
    impersonatedBy: undefined,
  } as unknown as express.Request

  let statusCode = 200
  let jsonBody: unknown
  let settled = false
  let done!: (err?: unknown) => void
  const finished = new Promise<unknown>((resolve) => {
    done = (err) => {
      if (settled) return
      settled = true
      resolve(err)
    }
  })
  const res = {
    locals: {},
    headersSent: false,
    setHeader: vi.fn(),
    set: vi.fn(() => res),
    append: vi.fn(),
    status(code: number) {
      statusCode = code
      return res
    },
    json(body: unknown) {
      jsonBody = body
      res.headersSent = true
      done(undefined)
      return res
    },
  }
  await handler(req, res as unknown as express.Response, (err) => done(err))
  const err = await finished
  return { statusCode, jsonBody, err }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.findInviteLinkByToken.mockResolvedValue({
    id: 'inv-1',
    workspaceId: 'ws-1',
    workspaceName: 'Studio',
    role: 'member',
    email: null,
    invitedBy: 'admin-1',
    invitedByName: 'Admin',
    createdAt: Date.now() - 1000,
    expiresAt: Date.now() + 60_000,
    usedAt: null,
    usedBy: null,
  })
  mocks.dbSelect.mockResolvedValue([])
  mocks.getWorkspace.mockResolvedValue({ id: 'ws-1', name: 'Studio' })
  mocks.workspaceActive.mockResolvedValue(true)
  mocks.claimInviteLinkForSignup.mockResolvedValue(true)
  mocks.unclaimInviteLink.mockResolvedValue(undefined)
  mocks.createAccountWithoutSignupGate.mockResolvedValue({
    id: 'user-1',
    name: 'Newcomer',
    email: 'new@example.test',
    role: 'user',
    banned: false,
    createdAt: Date.now(),
  })
})

describe('invite signup recovery', () => {
  it('unclaims the invite when membership completion fails after account creation', async () => {
    mocks.completeInviteSignupMembership.mockRejectedValueOnce(new Error('transient db failure'))
    const handler = captureAcceptHandler()

    const result = await runAccept(handler)

    expect(result.err).toBeInstanceOf(Error)
    expect((result.err as Error).message).toBe('transient db failure')
    expect(mocks.unclaimInviteLink).toHaveBeenCalledOnce()
    expect(mocks.unclaimInviteLink).toHaveBeenCalledWith('inv-1')
    expect(mocks.issueSessionCookie).not.toHaveBeenCalled()
  })

  it('keeps the invite claimed when membership already completed and session issuance fails', async () => {
    mocks.completeInviteSignupMembership.mockResolvedValueOnce(undefined)
    mocks.issueSessionCookie.mockRejectedValueOnce(new Error('session failure'))
    const handler = captureAcceptHandler()

    const result = await runAccept(handler)

    expect(result.err).toBeInstanceOf(Error)
    expect((result.err as Error).message).toBe('session failure')
    expect(mocks.unclaimInviteLink).not.toHaveBeenCalled()
  })
})

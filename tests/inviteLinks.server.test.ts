import { createHash } from 'node:crypto'
import type { RouteAnswer } from '../shared/api'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, startServer, type Server } from './harness.ts'

/**
 * Invite-only onboarding: one-time workspace invite links (with SMTP unset and
 * email/password signup disabled plus a domain restriction) and admin user creation.
 */

let server: Server
let boss: Client
let member: Client
let stranger: Client
let existing: Client
let workspaceId: string

function tokenFromUrl(url: string): string {
  const token = new URL(url).pathname.split('/invite/')[1]
  if (!token) throw new Error(`unexpected invite url: ${url}`)
  return token
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

async function createLink(
  client: Client,
  wsId: string,
  body: { role?: 'member' | 'admin'; email?: string; expiresInDays?: number } = {},
) {
  const res = await client.post(`/api/workspaces/${wsId}/invite-links`, body)
  const data = (await res.json()) as RouteAnswer<'POST /api/workspaces/:id/invite-links'>
  expect(res.status, JSON.stringify(data)).toBe(200)
  return { ...data, token: tokenFromUrl(data.url) }
}

beforeAll(async () => {
  /* Leave NODE_ENV unset so /test/sql can inspect DB state and expire links directly. */
  server = await startServer({
    ADMIN_EMAILS: 'boss@allowed.test,unclaimed-admin@allowed.test',
    SIGNUP_EMAIL_DOMAINS: 'allowed.test',
  })
  boss = new Client(server)
  member = new Client(server)
  stranger = new Client(server)
  existing = new Client(server)

  await boss.signUp('boss@allowed.test', 'Boss')
  await member.signUp('member@allowed.test', 'Member')
  await stranger.signUp('stranger@allowed.test', 'Stranger')
  await existing.signUp('existing@allowed.test', 'Existing')

  const wsRes = await boss.post('/api/workspaces', { name: 'Invite Studio' })
  const ws = (await wsRes.json()) as { id: string }
  expect(wsRes.status, JSON.stringify(ws)).toBe(200)
  workspaceId = ws.id

  const addRes = await boss.post(`/api/workspaces/${workspaceId}/members`, {
    email: 'member@allowed.test',
    role: 'member',
  })
  expect(addRes.status).toBe(200)

  const disableRes = await boss.patch('/api/admin/instance-settings', { emailPasswordSignup: false })
  expect(disableRes.status).toBe(200)
}, 70_000)

afterAll(() => server?.stop())

describe('invite-only workspace invite links and admin user creation', () => {
  it('still blocks open email/password signup with 403 SIGNUP_DISABLED', async () => {
    const anon = new Client(server)
    const res = await anon.post('/api/auth/sign-up/email', {
      email: 'blocked@allowed.test',
      password: 'password12345',
      name: 'Blocked',
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'SIGNUP_DISABLED' })
  })

  it('returns 404 NO_ACCOUNT_USE_INVITE_LINK when adding an unknown email directly', async () => {
    const res = await boss.post(`/api/workspaces/${workspaceId}/members`, {
      email: 'nobody@other.test',
      role: 'member',
    })
    expect(res.status).toBe(404)
    expect(await res.json()).toMatchObject({ code: 'NO_ACCOUNT_USE_INVITE_LINK' })
  })

  it('creates invite links without SMTP or open signup and enforces permissions and duplicates', async () => {
    const created = await createLink(boss, workspaceId, { role: 'member', expiresInDays: 7 })
    expect(created.emailSent).toBe(false)
    expect(created.invite.status).toBe('active')
    expect(created.invite.role).toBe('member')
    expect(created.url).toContain(`/invite/${created.token}`)

    /* Non-admin workspace member gets 403; non-member gets 404. */
    expect((await member.post(`/api/workspaces/${workspaceId}/invite-links`, { role: 'member' })).status).toBe(403)
    expect((await stranger.post(`/api/workspaces/${workspaceId}/invite-links`, { role: 'member' })).status).toBe(404)

    /* Existing account and existing member emails are rejected with 409. */
    const dupAccount = await boss.post(`/api/workspaces/${workspaceId}/invite-links`, {
      email: 'existing@allowed.test',
    })
    expect(dupAccount.status).toBe(409)
    expect(await dupAccount.json()).toMatchObject({ code: 'ACCOUNT_EXISTS' })

    const dupMember = await boss.post(`/api/workspaces/${workspaceId}/invite-links`, {
      email: 'member@allowed.test',
    })
    expect(dupMember.status).toBe(409)
    expect(await dupMember.json()).toMatchObject({ code: 'ALREADY_MEMBER' })

    /* Listing never leaks tokenHash or the raw token. */
    const listRes = await boss.get(`/api/workspaces/${workspaceId}/invite-links`)
    expect(listRes.status).toBe(200)
    const listBody = (await listRes.json()) as RouteAnswer<'GET /api/workspaces/:id/invite-links'>
    expect(listBody.mailerConfigured).toBe(false)
    const serialized = JSON.stringify(listBody)
    expect(serialized).not.toContain(created.token)
    expect(serialized).not.toContain(sha256(created.token))
    expect(serialized).not.toContain('tokenHash')
    expect(serialized).not.toContain('token_hash')
    for (const row of listBody.links) {
      expect(row).not.toHaveProperty('tokenHash')
      expect(row).not.toHaveProperty('token_hash')
      expect(row).not.toHaveProperty('token')
    }

    const [stored] = await server.sql(`select token_hash from workspace_invite_links where id = '${created.invite.id}'`)
    expect(stored?.token_hash).toBe(sha256(created.token))
  })

  it('lets a new user accept an invite link bypassing disabled signup and domain restriction, then burns it', async () => {
    const created = await createLink(boss, workspaceId, { role: 'admin', expiresInDays: 7 })
    const newcomer = new Client(server)
    const res = await newcomer.post(`/api/invites/${created.token}/accept`, {
      name: 'Newbie',
      email: 'newbie@other.test',
      password: 'password12345',
    })
    const body = await res.json()
    expect(res.status, JSON.stringify(body)).toBe(200)
    expect(body).toEqual({ ok: true, workspaceId })
    expect(res.headers.getSetCookie().length).toBeGreaterThan(0)

    const meRes = await newcomer.get('/api/me')
    expect(meRes.status).toBe(200)
    expect(await meRes.json()).toMatchObject({ email: 'newbie@other.test', name: 'Newbie' })

    const wsRes = await newcomer.get(`/api/workspaces/${workspaceId}`)
    expect(wsRes.status).toBe(200)
    expect(await wsRes.json()).toMatchObject({ id: workspaceId, role: 'admin' })

    const viewRes = await new Client(server).get(`/api/invites/${created.token}`)
    expect(viewRes.status).toBe(200)
    expect(await viewRes.json()).toEqual({ status: 'used', workspaceName: 'Invite Studio' })

    const retryRes = await new Client(server).post(`/api/invites/${created.token}/accept`, {
      name: 'Second',
      email: 'second@other.test',
      password: 'password12345',
    })
    expect(retryRes.status).toBe(410)
    expect(await retryRes.json()).toMatchObject({ code: 'INVITE_USED' })
  })

  it('allows only one winner when five parallel accepts race on the same one-time token', async () => {
    const created = await createLink(boss, workspaceId, { role: 'member', expiresInDays: 7 })
    const [beforeMembers] = await server.sql(
      `select count(*)::int as n from workspace_members where workspace_id = '${workspaceId}'`,
    )

    const attempts = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        new Client(server).post(`/api/invites/${created.token}/accept`, {
          name: `Racer ${i}`,
          email: `race${i}@other.test`,
          password: 'password12345',
        }),
      ),
    )

    const statuses = attempts.map((r) => r.status)
    expect(statuses.filter((status) => status === 200)).toHaveLength(1)
    expect(statuses.filter((status) => status === 410)).toHaveLength(4)

    const [newUsers] = await server.sql(`select count(*)::int as n from "user" where email like 'race%@other.test'`)
    expect(newUsers?.n).toBe(1)

    const [afterMembers] = await server.sql(
      `select count(*)::int as n from workspace_members where workspace_id = '${workspaceId}'`,
    )
    expect(afterMembers?.n).toBe(Number(beforeMembers?.n) + 1)
  })

  it('enforces email binding case-insensitively without burning on mismatch and leaves email unverified', async () => {
    const created = await createLink(boss, workspaceId, {
      role: 'member',
      email: 'bound@other.test',
      expiresInDays: 7,
    })

    const mismatch = await new Client(server).post(`/api/invites/${created.token}/accept`, {
      name: 'Wrong',
      email: 'wrong@other.test',
      password: 'password12345',
    })
    expect(mismatch.status).toBe(403)
    expect(await mismatch.json()).toMatchObject({ code: 'EMAIL_MISMATCH' })

    const [stillUnused] = await server.sql(
      `select used_at from workspace_invite_links where id = '${created.invite.id}'`,
    )
    expect(stillUnused?.used_at).toBeNull()

    const accepted = await new Client(server).post(`/api/invites/${created.token}/accept`, {
      name: 'Bound User',
      email: 'Bound@Other.Test',
      password: 'password12345',
    })
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual({ ok: true, workspaceId })

    const [userRow] = await server.sql(`select email_verified from "user" where lower(email) = 'bound@other.test'`)
    expect(userRow?.email_verified).toBe(false)
  })

  it('never verifies or auto-promotes an ADMIN_EMAILS address redeemed via invite link', async () => {
    const created = await createLink(boss, workspaceId, {
      role: 'member',
      email: 'unclaimed-admin@allowed.test',
      expiresInDays: 7,
    })
    const attacker = new Client(server)
    const accepted = await attacker.post(`/api/invites/${created.token}/accept`, {
      name: 'Claimed Admin',
      email: 'unclaimed-admin@allowed.test',
      password: 'password12345',
    })
    expect(accepted.status).toBe(200)

    const [userRow] = await server.sql(
      `select email_verified, role from "user" where lower(email) = 'unclaimed-admin@allowed.test'`,
    )
    expect(userRow?.email_verified).toBe(false)
    expect(userRow?.role).toBe('user')
    expect((await attacker.get('/api/admin/users')).status).toBe(404)
  })

  it('preserves admin workspace role when inviting or creating into the default workspace', async () => {
    const setDefault = await boss.patch('/api/admin/instance-settings', { defaultWorkspaceId: workspaceId })
    expect(setDefault.status).toBe(200)
    try {
      const adminLink = await createLink(boss, workspaceId, { role: 'admin', expiresInDays: 7 })
      const invitedAdmin = new Client(server)
      const acceptRes = await invitedAdmin.post(`/api/invites/${adminLink.token}/accept`, {
        name: 'Default Ws Admin',
        email: 'default-ws-admin@other.test',
        password: 'password12345',
      })
      expect(acceptRes.status).toBe(200)
      expect(await (await invitedAdmin.get(`/api/workspaces/${workspaceId}`)).json()).toMatchObject({
        id: workspaceId,
        role: 'admin',
      })

      const createdRes = await boss.post('/api/admin/users', {
        name: 'Admin Created Ws Admin',
        email: 'created-default-ws-admin@other.test',
        password: 'StrongPassword123!',
        role: 'user',
        workspaceId,
        workspaceRole: 'admin',
      })
      expect(createdRes.status).toBe(200)
      const createdClient = new Client(server)
      const signIn = await createdClient.post('/api/auth/sign-in/email', {
        email: 'created-default-ws-admin@other.test',
        password: 'StrongPassword123!',
      })
      expect(signIn.status).toBe(200)
      expect(await (await createdClient.get(`/api/workspaces/${workspaceId}`)).json()).toMatchObject({
        id: workspaceId,
        role: 'admin',
      })
    } finally {
      await boss.patch('/api/admin/instance-settings', { defaultWorkspaceId: null })
    }
  })

  it('keeps older active invite links listed and revocable past 100 history rows', async () => {
    const olderActive = await createLink(boss, workspaceId, { role: 'member', expiresInDays: 7 })
    const now = Date.now()
    const values = Array.from({ length: 105 }, (_, i) => {
      const id = `hist_${i.toString().padStart(3, '0')}`
      const hash = sha256(`history-token-${i}`)
      return `('${id}', '${workspaceId}', '${hash}', 'member', NULL, NULL, ${now + i + 10}, ${now + 86_400_000}, ${now + i + 10}, NULL)`
    }).join(', ')
    await server.sql(
      `insert into workspace_invite_links (id, workspace_id, token_hash, role, email, invited_by, created_at, expires_at, used_at, used_by) values ${values}`,
    )

    const listRes = await boss.get(`/api/workspaces/${workspaceId}/invite-links`)
    expect(listRes.status).toBe(200)
    const listBody = (await listRes.json()) as RouteAnswer<'GET /api/workspaces/:id/invite-links'>
    const found = listBody.links.find((row) => row.id === olderActive.invite.id)
    expect(found).toMatchObject({ id: olderActive.invite.id, status: 'active' })

    const delRes = await boss.delete(`/api/workspaces/${workspaceId}/invite-links/${olderActive.invite.id}`)
    expect(delRes.status).toBe(200)
  })

  it('handles revoked and expired invite links', async () => {
    const revoked = await createLink(boss, workspaceId, { role: 'member' })
    const delRes = await boss.delete(`/api/workspaces/${workspaceId}/invite-links/${revoked.invite.id}`)
    expect(delRes.status).toBe(200)

    const revokedView = await new Client(server).get(`/api/invites/${revoked.token}`)
    expect(revokedView.status).toBe(200)
    expect(await revokedView.json()).toEqual({ status: 'invalid' })

    const revokedAccept = await new Client(server).post(`/api/invites/${revoked.token}/accept`, {
      name: 'Too Late',
      email: 'toolate@other.test',
      password: 'password12345',
    })
    expect(revokedAccept.status).toBe(404)
    expect(await revokedAccept.json()).toMatchObject({ code: 'INVITE_INVALID' })

    const expired = await createLink(boss, workspaceId, { role: 'member' })
    await server.sql(
      `update workspace_invite_links set expires_at = ${Date.now() - 60_000} where id = '${expired.invite.id}'`,
    )

    const expiredView = await new Client(server).get(`/api/invites/${expired.token}`)
    expect(expiredView.status).toBe(200)
    expect(await expiredView.json()).toEqual({ status: 'expired', workspaceName: 'Invite Studio' })

    const expiredAccept = await new Client(server).post(`/api/invites/${expired.token}/accept`, {
      name: 'Expired',
      email: 'expired@other.test',
      password: 'password12345',
    })
    expect(expiredAccept.status).toBe(410)
    expect(await expiredAccept.json()).toMatchObject({ code: 'INVITE_EXPIRED' })
  })

  it('lets a signed-in user join with the invite role and avoids burning when already a member', async () => {
    const joinLink = await createLink(boss, workspaceId, { role: 'member' })
    const joined = await stranger.post(`/api/invites/${joinLink.token}/accept`, {})
    expect(joined.status).toBe(200)
    expect(await joined.json()).toEqual({ ok: true, workspaceId })

    const wsDetail = await stranger.get(`/api/workspaces/${workspaceId}`)
    expect(wsDetail.status).toBe(200)
    expect(await wsDetail.json()).toMatchObject({ id: workspaceId, role: 'member' })

    const spareLink = await createLink(boss, workspaceId, { role: 'admin' })
    const already = await stranger.post(`/api/invites/${spareLink.token}/accept`, {})
    expect(already.status).toBe(200)
    expect(await already.json()).toEqual({ ok: true, workspaceId, alreadyMember: true })

    const [spareRow] = await server.sql(
      `select used_at from workspace_invite_links where id = '${spareLink.invite.id}'`,
    )
    expect(spareRow?.used_at).toBeNull()
    const spareView = await new Client(server).get(`/api/invites/${spareLink.token}`)
    expect(await spareView.json()).toMatchObject({ status: 'valid', workspaceName: 'Invite Studio' })
  })

  it('lets admins create verified users while signup is disabled and blocks non-admins and duplicates', async () => {
    const denied = await existing.post('/api/admin/users', {
      name: 'Nope',
      email: 'nope@other.test',
      password: 'password12345',
      role: 'user',
    })
    expect(denied.status).toBe(404)

    const createRes = await boss.post('/api/admin/users', {
      name: 'Created User',
      email: 'created@other.test',
      password: 'StrongPassword123!',
      role: 'user',
      workspaceId,
      workspaceRole: 'admin',
    })
    const created = (await createRes.json()) as RouteAnswer<'POST /api/admin/users'>
    expect(createRes.status, JSON.stringify(created)).toBe(200)
    expect(created).toMatchObject({
      name: 'Created User',
      email: 'created@other.test',
      role: 'user',
      workspaceId,
    })

    const [userRow] = await server.sql(`select email_verified from "user" where lower(email) = 'created@other.test'`)
    expect(userRow?.email_verified).toBe(true)

    const createdClient = new Client(server)
    const signIn = await createdClient.post('/api/auth/sign-in/email', {
      email: 'created@other.test',
      password: 'StrongPassword123!',
    })
    expect(signIn.status).toBe(200)
    expect(await (await createdClient.get('/api/me')).json()).toMatchObject({ email: 'created@other.test' })
    expect(await (await createdClient.get(`/api/workspaces/${workspaceId}`)).json()).toMatchObject({
      id: workspaceId,
      role: 'admin',
    })

    const duplicate = await boss.post('/api/admin/users', {
      name: 'Duplicate',
      email: 'created@other.test',
      password: 'StrongPassword123!',
      role: 'user',
    })
    expect(duplicate.status).toBe(409)
    expect(await duplicate.json()).toMatchObject({ code: 'EMAIL_EXISTS' })
  })
})

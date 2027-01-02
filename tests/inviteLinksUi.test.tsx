// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PublicInviteView } from '../shared/api/invites'
import type { WorkspaceDetail } from '../shared/types'

const mocks = vi.hoisted(() => ({
  call: vi.fn<(key: string, ...args: unknown[]) => Promise<unknown>>(),
  navigate: vi.fn(),
  signOut: vi.fn(),
  api: {
    inviteToWorkspace: vi.fn(),
    removeWorkspaceMember: vi.fn(),
    setWorkspaceSeats: vi.fn(),
    syncWorkspaceBilling: vi.fn(),
    updateWorkspace: vi.fn(),
    createWorkspaceInviteLink: vi.fn(),
    revokeWorkspaceInviteLink: vi.fn(),
    getInviteLink: vi.fn(),
    acceptInviteLink: vi.fn(),
  },
  adminApi: {
    workspaces: vi.fn(),
    createUser: vi.fn(),
  },
}))
vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))
vi.mock('../src/lib/navigate', () => ({ navigate: mocks.navigate }))
vi.mock('../src/lib/auth', () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: 'ada' } } }),
    signOut: mocks.signOut,
  },
}))
vi.mock('../src/lib/api', async (original) => ({
  ...(await original<object>()),
  call: mocks.call,
  api: mocks.api,
  adminApi: mocks.adminApi,
}))
vi.mock('../src/components/AppRail', async (original) => ({ ...(await original<object>()), AppRail: () => null }))
vi.mock('../src/components/WorkspaceModals', () => ({
  NameWorkspaceModal: () => null,
  UpgradeModal: () => null,
}))

import { ApiError } from '../src/lib/api'
import { CreateUserModal } from '../src/components/CreateUserModal'
import { InvitePage } from '../src/pages/InvitePage'
import { Workspace } from '../src/pages/Workspace'
import { click, type } from './support/dialogs'
import { withQueries } from './support/queries'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root
const writeText = vi.fn<(text: string) => Promise<void>>()

const flush = () => act(async () => void (await Promise.resolve()))
const text = () => document.body.textContent ?? ''
const inputByLabel = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
const inputByAutoComplete = (value: string) =>
  document.querySelector<HTMLInputElement>(`input[autocomplete="${value}"]`)!

beforeEach(() => {
  mocks.call.mockReset()
  mocks.navigate.mockReset()
  mocks.signOut.mockReset()
  for (const fn of Object.values(mocks.api)) fn.mockReset()
  for (const fn of Object.values(mocks.adminApi)) fn.mockReset()
  writeText.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  localStorage.clear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

describe('InvitePage', () => {
  async function renderInvite(view: PublicInviteView, token = 'tok123') {
    mocks.api.getInviteLink.mockResolvedValue(view)
    await act(async () => root.render(<InvitePage token={token} session={null} />))
    await flush()
  }

  it('renders invalid, expired, and used states', async () => {
    await renderInvite({ status: 'invalid' })
    expect(text()).toContain('Invite link not found')

    await renderInvite({ status: 'expired', workspaceName: 'Acme' }, 'tok-expired')
    expect(text()).toContain('Invite link expired')
    expect(text()).toContain('Acme')

    await renderInvite({ status: 'used', workspaceName: 'Acme' }, 'tok-used')
    expect(text()).toContain('Invite link already used')
    expect(text()).toContain('Acme')
  })

  it('prefills a locked email for email-bound invites and submits signup via acceptInviteLink', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {})
    mocks.api.acceptInviteLink.mockResolvedValue({ ok: true, workspaceId: 'ws1' })

    await renderInvite(
      {
        status: 'valid',
        workspaceName: 'Acme',
        role: 'admin',
        email: 'bound@example.com',
        invitedByName: 'Ada',
        expiresAt: Date.now() + 86_400_000,
        signedInAs: null,
        alreadyMember: false,
        emailMismatch: false,
      },
      'tok-bound',
    )

    const nameInput = inputByAutoComplete('name')
    const emailInput = inputByAutoComplete('email')
    const passwordInput = inputByAutoComplete('new-password')
    expect(emailInput.value).toBe('bound@example.com')
    expect(emailInput.readOnly).toBe(true)

    await type(nameInput, 'Grace')
    await type(passwordInput, 'password12345')
    await click('Create account & join')

    expect(mocks.api.acceptInviteLink).toHaveBeenCalledWith('tok-bound', {
      name: 'Grace',
      email: 'bound@example.com',
      password: 'password12345',
    })
    expect(assign).toHaveBeenCalledWith('/w/ws1')
  })
})

describe('CreateUserModal', () => {
  it('generates a password, omits NO_WORKSPACE, and shows credentials with copy button', async () => {
    const onClose = vi.fn()
    const onCreated = vi.fn()
    mocks.adminApi.workspaces.mockResolvedValue([{ id: 'ws1', name: 'Acme', memberCount: 2 }])
    mocks.adminApi.createUser.mockResolvedValue({
      id: 'u-new',
      name: 'Grace',
      email: 'grace@example.com',
      role: 'user',
      banned: false,
      createdAt: 1,
      canvasCount: 0,
    })

    await act(async () => root.render(<CreateUserModal onClose={onClose} onCreated={onCreated} />))
    await flush()

    const passwordInput = inputByLabel('Password')
    const initialPassword = passwordInput.value
    expect(initialPassword.length).toBeGreaterThanOrEqual(8)

    await click('Generate')
    const generatedPassword = passwordInput.value
    expect(generatedPassword.length).toBeGreaterThanOrEqual(8)
    expect(generatedPassword).not.toBe(initialPassword)

    await type(inputByLabel('Name'), 'Grace')
    await type(inputByLabel('Email'), 'Grace@Example.com')
    await click('Create user')
    await flush()

    expect(mocks.adminApi.createUser).toHaveBeenCalledTimes(1)
    const sent = mocks.adminApi.createUser.mock.calls[0]![0]
    expect(sent).toEqual({
      name: 'Grace',
      email: 'grace@example.com',
      password: generatedPassword,
      role: 'user',
    })
    expect(sent).not.toHaveProperty('workspaceId')
    expect(sent).not.toHaveProperty('workspaceRole')
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'u-new', email: 'grace@example.com' }))

    expect(text()).toContain('User created')
    expect(text()).toContain('grace@example.com')
    expect(text()).toContain(generatedPassword)

    await click('Copy email & password')
    expect(writeText).toHaveBeenCalledWith(`Email: grace@example.com\nPassword: ${generatedPassword}`)
    expect(text()).toContain('Copied')
  })
})

describe('Workspace MembersPane invite-link CTA', () => {
  it('shows an inline Callout CTA on 404 NO_ACCOUNT_USE_INVITE_LINK and creates a 7-day email-bound link', async () => {
    const ws = {
      id: 'ws1',
      name: 'Acme',
      role: 'owner',
      active: true,
      plan: 'team',
      status: 'active',
      interval: 'month',
      seats: 2,
      seatsBought: 2,
      memberCount: 1,
      canvasCount: 0,
      createdAt: 1,
      libraryPublish: 'everyone',
      linkSharing: 'allowed',
      approvals: 'editors',
      personalCanvases: 'allowed',
      frameStatuses: [],
      members: [{ userId: 'ada', name: 'Ada', email: 'ada@example.com', role: 'owner', addedAt: 1 }],
      invites: [],
      billing: { enabled: false, portal: false },
    } as unknown as WorkspaceDetail

    mocks.call.mockImplementation(async (key: string) => {
      if (key === 'GET /api/workspaces') return { workspaces: [ws], billing: { enabled: false } }
      if (key === 'GET /api/workspaces/:id/invite-links') return { links: [], mailerConfigured: false }
      return structuredClone(ws)
    })
    mocks.api.inviteToWorkspace.mockRejectedValue(
      new ApiError(404, JSON.stringify({ error: 'no account', code: 'NO_ACCOUNT_USE_INVITE_LINK' })),
    )
    mocks.api.createWorkspaceInviteLink.mockResolvedValue({
      invite: {
        id: 'inv1',
        role: 'member',
        email: 'new@example.com',
        invitedByName: 'Ada',
        createdAt: Date.now(),
        expiresAt: Date.now() + 7 * 86_400_000,
        usedAt: null,
        usedByName: null,
        status: 'active',
      },
      url: 'https://doop.test/invite/abc123',
      emailSent: false,
    })

    history.replaceState(null, '', '/w/ws1')
    await act(async () => root.render(withQueries(<Workspace workspaceId="ws1" />)))
    await type(inputByLabel('Email to invite'), 'new@example.com')
    await click('Invite')

    expect(text()).toContain('No account exists for new@example.com yet.')
    await click('Create & copy invite link')
    await flush()

    expect(mocks.api.createWorkspaceInviteLink).toHaveBeenCalledWith('ws1', {
      email: 'new@example.com',
      role: 'member',
      expiresInDays: 7,
    })
    expect(writeText).toHaveBeenCalledWith('https://doop.test/invite/abc123')
    expect(text()).toContain('One-time invite link ready')
    expect(inputByLabel('One-time invite URL').value).toBe('https://doop.test/invite/abc123')
  })
})

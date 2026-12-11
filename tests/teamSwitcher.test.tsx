// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WorkspaceSummary } from '../shared/types'
const state = vi.hoisted(() => ({ me: null as unknown, upgrade: vi.fn() }))
vi.mock('../src/lib/auth', () => ({
  authClient: { useSession: () => ({ data: { user: { id: 'alice', name: 'Alice Doe' } } }), signOut: vi.fn() },
}))
vi.mock('../src/lib/me', () => ({ useMe: () => state.me, offersUpgrade: () => false }))
vi.mock('../src/lib/shell', () => ({ isDesktopShell: () => false }))
vi.mock('../src/lib/upgrade', () => ({ openUpgrade: state.upgrade }))
import { TeamSwitcher } from '../src/components/TeamSwitcher'
import { AccountMenu } from '../src/components/DashShell'
import { DashSidebarBrand } from '../src/components/ui/dash'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let container: HTMLDivElement
beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  state.me = null
  state.upgrade.mockReset()
  vi.restoreAllMocks()
})

const team = (id: string, name: string, extra: Partial<WorkspaceSummary> = {}) =>
  ({ id, name, role: 'owner', active: false, plan: null, ...extra }) as WorkspaceSummary
const acme = team('acme', 'Acme')
const studio = team('studio', 'Northwind Studio', { image: '/a/studio.png' })

async function openSwitcher(props: Partial<Parameters<typeof TeamSwitcher>[0]> = {}) {
  const onPick = vi.fn()
  const onCreate = vi.fn()
  await act(async () =>
    root.render(
      <TeamSwitcher current="personal" teams={[acme, studio]} onPick={onPick} onCreate={onCreate} {...props} />,
    ),
  )
  const trigger = container.querySelector<HTMLElement>('[aria-label^="Team: "]')!
  await act(async () => {
    trigger.focus()
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  return { onPick, onCreate }
}
const items = (role: string) =>
  [...document.querySelectorAll<HTMLElement>(`[role="${role}"]`)].map((row) => ({
    text: row.textContent?.trim() ?? '',
    checked: row.getAttribute('aria-checked') === 'true',
    row,
  }))
const pick = (row: HTMLElement) =>
  act(async () => {
    row.focus()
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })

it('switches between the person’s own space and their teams, the one in view checked', async () => {
  state.me = {}
  const { onPick, onCreate } = await openSwitcher({ current: 'acme' })
  /* the trigger is the team's picture alone: its name is for hover and screen readers */
  const trigger = container.querySelector('[aria-label="Team: Acme"]')!
  expect(trigger.getAttribute('title')).toBe('Acme')
  expect(trigger.textContent).not.toContain('Acme')
  /* each row is a face and a name: the name is its last part */
  expect(items('menuitemradio').map((r) => [r.row.querySelector('.truncate')?.textContent, r.checked])).toEqual([
    ['Personal', false],
    ['Acme', true],
    ['Northwind Studio', false],
  ])
  await pick(items('menuitemradio')[2]!.row)
  expect(onPick).toHaveBeenCalledWith('studio')
  await openSwitcher({ current: 'acme', onCreate })
  await pick(items('menuitem').find((r) => r.text === 'New team')!.row)
  expect(onCreate).toHaveBeenCalled()
})

it('shows a team’s plan beside its name where the server bills, and a free team’s badge opens the upgrade', async () => {
  state.me = { billing: true }
  await act(async () => root.render(<TeamSwitcher current="acme" teams={[acme]} onPick={vi.fn()} onCreate={vi.fn()} />))
  const badge = [...container.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === 'Free')!
  await act(async () => badge.click())
  expect(state.upgrade).toHaveBeenCalledWith({ source: 'team-switcher', workspaceId: 'acme' })
  await act(async () =>
    root.render(
      <TeamSwitcher
        current="acme"
        teams={[{ ...acme, active: true, plan: 'team' }]}
        onPick={vi.fn()}
        onCreate={vi.fn()}
      />,
    ),
  )
  expect(container.textContent).toContain('Pro')
  /* a server that does not bill has no plans to show */
  state.me = { billing: false }
  await act(async () => root.render(<TeamSwitcher current="acme" teams={[acme]} onPick={vi.fn()} onCreate={vi.fn()} />))
  expect(container.textContent).not.toContain('Free')
})

it('keeps the plan and upgrade out of the account menu', async () => {
  state.me = { billing: true, plan: null }
  await act(async () => root.render(<AccountMenu />))
  const trigger = container.querySelector('button')!
  await act(async () => {
    trigger.focus()
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(document.body.textContent).not.toContain('Upgrade to Pro')
})

it('takes the Doop logo’s place at the top of the rail', async () => {
  await act(async () => root.render(<DashSidebarBrand />))
  expect(container.querySelector('[aria-label="Doop home"]')).not.toBeNull()
  await act(async () =>
    root.render(
      <DashSidebarBrand lead={<TeamSwitcher current="acme" teams={[acme]} onPick={vi.fn()} onCreate={vi.fn()} />} />,
    ),
  )
  const row = container.querySelector('[data-slot="dash-sidebar-brand"]')!
  expect(row.querySelector('[aria-label="Doop home"]')).toBeNull()
  expect(row.querySelector('[aria-label="Team: Acme"]')).not.toBeNull()
})

it('opens a team’s settings from its menu, and offers none for Personal', async () => {
  const onSettings = vi.fn()
  await openSwitcher({ current: 'acme', onSettings })
  await pick(items('menuitem').find((r) => r.text === 'Team settings')!.row)
  expect(onSettings).toHaveBeenCalled()
  await openSwitcher({ current: 'personal' })
  expect(items('menuitem').map((r) => r.text)).not.toContain('Team settings')
})

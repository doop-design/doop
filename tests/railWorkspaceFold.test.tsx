// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WorkspaceSummary } from '../shared/types'
import type { FolderSummary } from '../shared/folders'

const navigate = vi.hoisted(() => vi.fn())
vi.mock('../src/lib/navigate', () => ({ navigate }))
vi.mock('../src/lib/auth', () => ({ authClient: { useSession: () => ({ data: null }) } }))
vi.mock('../src/lib/me', () => ({ useMe: () => null, offersUpgrade: () => false }))
vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))

import { AppRail } from '../src/components/AppRail'
import { useRailSections } from '../src/lib/railSections'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  localStorage.clear()
  useRailSections.setState({ folded: [] })
  navigate.mockClear()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const lumo = {
  id: 'w1',
  name: 'Lumo',
  ownerId: 'u1',
  role: 'owner',
  status: 'active',
  active: true,
  plan: null,
  interval: null,
  seats: 1,
} as unknown as WorkspaceSummary
const archive = { id: 'f1', workspaceId: 'w1', name: 'Archive', access: 'edit', role: 'edit' } as FolderSummary

const rowOf = (label: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as
    HTMLButtonElement | undefined

function render(onScope = vi.fn()) {
  act(() =>
    root.render(
      <AppRail
        active="ws:w1"
        canvases={[]}
        workspaces={[lumo]}
        folders={[archive]}
        onScope={onScope}
        searchShortcut={false}
      />,
    ),
  )
  return onScope
}

it('folds the workspace in view from its own row and opens it again', () => {
  const onScope = render()
  expect(rowOf('Lumo')?.getAttribute('aria-expanded')).toBe('true')
  expect(rowOf('Archive')).toBeDefined()

  act(() => rowOf('Lumo')!.click())
  expect(rowOf('Lumo')?.getAttribute('aria-expanded')).toBe('false')
  expect(rowOf('Archive')).toBeUndefined()
  expect(rowOf('Lumo')?.getAttribute('aria-current')).toBe('page')

  act(() => rowOf('Lumo')!.click())
  expect(rowOf('Lumo')?.getAttribute('aria-expanded')).toBe('true')
  expect(rowOf('Archive')).toBeDefined()
  /* folding is the rail's own business: the page in view stays put */
  expect(onScope).not.toHaveBeenCalled()
})

it('remembers a folded workspace across the rail being drawn again', () => {
  render()
  act(() => rowOf('Lumo')!.click())
  act(() => root.unmount())
  root = createRoot(container)
  render()
  expect(rowOf('Lumo')?.getAttribute('aria-expanded')).toBe('false')
  expect(rowOf('Archive')).toBeUndefined()
})

it('opens a folded workspace that is not in view and goes to it', () => {
  useRailSections.setState({ folded: ['workspace:w1'] })
  const onScope = vi.fn()
  act(() =>
    root.render(<AppRail active="all" canvases={[]} workspaces={[lumo]} onScope={onScope} searchShortcut={false} />),
  )
  act(() => rowOf('Lumo')!.click())
  expect(onScope).toHaveBeenCalledWith('ws:w1')
  expect(useRailSections.getState().folded).toEqual([])
})

it('in the narrow rail, keeps a way back to the workspace’s canvases and a lit button whichever way it folds', () => {
  localStorage.setItem('doop-rail', 'narrow')
  const onScope = vi.fn()
  act(() =>
    root.render(
      <AppRail
        active="ws:w1"
        workspacePane="members"
        canvases={[]}
        workspaces={[lumo]}
        onScope={onScope}
        onWorkspacePane={vi.fn()}
        searchShortcut={false}
      />,
    ),
  )
  const icon = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
  /* open on a pane: the pane is lit, and its canvases are one click away */
  expect(icon('Lumo: People')?.hasAttribute('data-on')).toBe(true)
  expect(icon('Lumo')?.hasAttribute('data-on')).toBe(false)
  act(() => icon('Lumo: All canvases')!.click())
  expect(onScope).toHaveBeenCalledWith('ws:w1')

  /* folded on that pane: the workspace's own button is lit instead */
  act(() => icon('Lumo')!.click())
  expect(icon('Lumo: People')).toBeNull()
  expect(icon('Lumo')?.hasAttribute('data-on')).toBe(true)
  expect(icon('Lumo')?.getAttribute('aria-expanded')).toBe('false')
})

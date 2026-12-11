// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { groupTabs, groupedOrder, showsTabGroups, tabGroupKey } from '../src/lib/tabGroups'

vi.mock('../src/App', () => ({ navigate: vi.fn() }))
vi.mock('../src/lib/auth', () => ({ authClient: { useSession: () => ({ data: { user: { id: 'u', name: 'Uma' } } }) } }))
vi.mock('../src/lib/shell', async (load) => ({ ...(await load<object>()), isDesktopShell: () => true }))
const listWorkspaces = vi.hoisted(() =>
  vi.fn(async () => ({
    workspaces: [
      { id: 'acme', name: 'Acme', image: '/a/acme.png' },
      { id: 'studio', name: 'Northwind Studio' },
    ],
  })),
)
vi.mock('../src/lib/api', () => ({ api: { createCanvas: () => new Promise(() => {}), listWorkspaces } }))
vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))

const { navigate } = await import('../src/App')
const { DesktopTabs } = await import('../src/components/DesktopTabs')
const { useTabs, ensureTab } = await import('../src/lib/desktop')
const { useTeams } = await import('../src/lib/teams')
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('keys a tab by its team: a workspace, the personal space, or not known yet', () => {
  expect(tabGroupKey({ team: 'acme' })).toBe('ws:acme')
  expect(tabGroupKey({ team: null })).toBe('personal')
  expect(tabGroupKey({})).toBe('unknown')
})

it('keeps every team’s tabs together, the teams in the order each was first opened', () => {
  const tabs = [
    { id: '1', name: 'Checkout', team: 'acme' },
    { id: '2', name: 'Moodboard', team: 'studio' },
    { id: '3', name: 'Sketches', team: null },
    { id: '4', name: 'Pricing', team: 'acme' },
  ]
  expect(groupedOrder(tabs).map((t) => t.id)).toEqual(['1', '4', '2', '3'])
  expect(groupTabs(tabs).map((g) => [g.key, g.tabs.length])).toEqual([
    ['ws:acme', 2],
    ['ws:studio', 1],
    ['personal', 1],
  ])
})

it('draws groups only once tabs of two teams are open, never on tabs whose team is not known yet', () => {
  expect(
    showsTabGroups([
      { id: '1', name: 'A', team: 'acme' },
      { id: '2', name: 'B', team: 'acme' },
    ]),
  ).toBe(false)
  expect(
    showsTabGroups([
      { id: '1', name: 'A', team: 'acme' },
      { id: '2', name: 'B' },
    ]),
  ).toBe(false)
  expect(
    showsTabGroups([
      { id: '1', name: 'A', team: 'acme' },
      { id: '2', name: 'B', team: null },
    ]),
  ).toBe(true)
})

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.mocked(navigate).mockClear()
  useTeams.setState({ teams: null })
  useTabs.setState({ tabs: [] })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  localStorage.removeItem('doop-tab-groups-collapsed')
})

it('opens a canvas into the end of its team’s group, and moves a tab whose canvas changed team', () => {
  ensureTab('1', 'Checkout', 'acme')
  ensureTab('2', 'Moodboard', 'studio')
  ensureTab('3', 'Pricing', 'acme')
  expect(useTabs.getState().tabs.map((t) => t.id)).toEqual(['1', '3', '2'])
  /* a later visit that names no team keeps the one the tab knew */
  ensureTab('3', 'Pricing v2')
  expect(useTabs.getState().tabs.find((t) => t.id === '3')).toEqual({ id: '3', name: 'Pricing v2', team: 'acme' })
  ensureTab('1', 'Checkout', 'studio')
  expect(useTabs.getState().tabs.map((t) => t.id)).toEqual(['3', '2', '1'])
})

it('leads each team’s run of tabs with a chip naming it, and folds a group to its chip', async () => {
  useTabs.setState({
    tabs: [
      { id: '1', name: 'Checkout', team: 'acme' },
      { id: '3', name: 'Pricing', team: 'acme' },
      { id: '2', name: 'Moodboard', team: 'studio' },
      { id: '4', name: 'Sketches', team: null },
    ],
  })
  await act(async () => root.render(<DesktopTabs path="/c/3" />))
  await act(async () => {})
  expect(listWorkspaces).toHaveBeenCalled()
  const chips = () => [...container.querySelectorAll<HTMLElement>('[data-tab-group]')]
  expect(chips().map((c) => c.querySelector('.truncate')?.textContent)).toEqual([
    'Acme',
    'Northwind Studio',
    'Personal',
  ])
  expect(chips()[0]!.querySelector('img')?.getAttribute('src')).toBe('/a/acme.png')
  const tabNames = () => [...container.querySelectorAll('[role="tab"]')].map((t) => t.textContent)
  expect(tabNames()).toEqual(['Checkout', 'Pricing', 'Moodboard', 'Sketches'])

  /* collapsing Acme, as Chrome does: every one of its tabs goes behind the chip, and since
     you were on one of them you move to the next tab still showing */
  vi.mocked(navigate).mockClear()
  await act(async () => chips()[0]!.click())
  expect(tabNames()).toEqual(['Moodboard', 'Sketches'])
  expect(chips()[0]!.textContent).toBe('Acme')
  expect(chips()[0]!.getAttribute('aria-expanded')).toBe('false')
  expect(navigate).toHaveBeenCalledWith('/c/2')
  await act(async () => chips()[0]!.click())
  expect(tabNames()).toEqual(['Checkout', 'Pricing', 'Moodboard', 'Sketches'])

  /* collapsing a group you are not in leaves you where you are */
  vi.mocked(navigate).mockClear()
  await act(async () => chips()[1]!.click())
  expect(tabNames()).toEqual(['Checkout', 'Pricing', 'Sketches'])
  expect(navigate).not.toHaveBeenCalled()
})

it('keeps groups collapsed across restarts, and expands one when a tab of it opens', async () => {
  localStorage.removeItem('doop-tab-groups-collapsed')
  useTabs.setState({
    tabs: [
      { id: '1', name: 'Checkout', team: 'acme' },
      { id: '2', name: 'Moodboard', team: 'studio' },
      { id: '4', name: 'Sketches', team: null },
    ],
  })
  await act(async () => root.render(<DesktopTabs path="/c/4" />))
  await act(async () => {})
  const tabNames = () => [...container.querySelectorAll('[role="tab"]')].map((t) => t.textContent)
  const chip = (key: string) => container.querySelector<HTMLElement>(`[data-tab-group="${key}"]`)!
  await act(async () => chip('ws:studio').click())
  expect(tabNames()).toEqual(['Checkout', 'Sketches'])

  /* a new window starts with Northwind Studio still collapsed */
  act(() => root.unmount())
  root = createRoot(container)
  await act(async () => root.render(<DesktopTabs path="/c/4" />))
  await act(async () => {})
  expect(tabNames()).toEqual(['Checkout', 'Sketches'])

  /* a window that opens on one of its canvases shows it expanded */
  act(() => root.unmount())
  root = createRoot(container)
  await act(async () => root.render(<DesktopTabs path="/c/2" />))
  expect(tabNames()).toEqual(['Checkout', 'Moodboard', 'Sketches'])
  await act(async () => root.render(<DesktopTabs path="/c/4" />))
  await act(async () => chip('ws:studio').click())

  /* going to one of its canvases (a link, ⌘2) expands it */
  await act(async () => root.render(<DesktopTabs path="/c/2" />))
  expect(tabNames()).toEqual(['Checkout', 'Moodboard', 'Sketches'])
  expect(chip('ws:studio').getAttribute('aria-expanded')).toBe('true')

  /* collapsing the last group that shows a tab you are on goes to the dashboard */
  await act(async () => chip('ws:acme').click())
  await act(async () => chip('personal').click())
  vi.mocked(navigate).mockClear()
  await act(async () => chip('ws:studio').click())
  expect(tabNames()).toEqual([])
  expect(navigate).toHaveBeenCalledWith('/')
})

it('draws no chips, and reads no team list, while every tab is of one team', async () => {
  listWorkspaces.mockClear()
  useTabs.setState({
    tabs: [
      { id: '1', name: 'Checkout', team: 'acme' },
      { id: '3', name: 'Pricing', team: 'acme' },
    ],
  })
  await act(async () => root.render(<DesktopTabs path="/c/3" />))
  expect(container.querySelectorAll('[data-tab-group]')).toHaveLength(0)
  expect(listWorkspaces).not.toHaveBeenCalled()
})

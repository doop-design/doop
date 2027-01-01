// @vitest-environment happy-dom
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CanvasMeta } from '../shared/types.ts'

const mocks = vi.hoisted(() => ({
  call: vi.fn<(key: string, ...args: unknown[]) => Promise<unknown>>(),
  clearAgentHistory: vi.fn<(name: string) => Promise<{ ok: boolean; removed: number }>>(),
}))

vi.mock('../src/lib/api', async (original) => ({
  ...(await original<object>()),
  call: mocks.call,
  api: { clearAgentHistory: mocks.clearAgentHistory },
}))
vi.mock('../src/lib/auth', () => ({
  authClient: { useSession: () => ({ data: { user: { id: 'u1', name: 'Alice' } } }) },
}))
vi.mock('../src/lib/me', () => ({ useMe: () => null, offersUpgrade: () => false }))
vi.mock('../src/lib/feedback', () => ({ offersFeedback: () => false, openFeedback: vi.fn() }))
vi.mock('../src/lib/upgrade', () => ({ openUpgrade: vi.fn() }))
vi.mock('../src/lib/navigate', () => ({ navigate: vi.fn() }))
vi.mock('../src/components/DashShell', () => ({ AccountMenu: () => null }))
vi.mock('../src/components/CanvasSearchModal', () => ({ CanvasSearchModal: () => null }))
vi.mock('../src/components/ConnectModal', () => ({ ConnectModal: () => null }))
vi.mock('../src/components/NativeAppPromo', () => ({ NativeAppCard: () => null }))

import { AppRail } from '../src/components/AppRail'
import { createQueryClient } from '../src/lib/queries'
import './support/queries'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let container: HTMLDivElement
let client: QueryClient

const oldTime = Date.now() - 3 * 60 * 60_000

const initialCanvases: CanvasMeta[] = [
  {
    id: 'c1',
    name: 'Editable',
    frameCount: 0,
    createdAt: oldTime,
    updatedAt: oldTime,
    agents: [{ name: 'Alpha', lastAt: oldTime }],
  },
  {
    id: 'c2',
    name: 'View only',
    frameCount: 0,
    createdAt: oldTime,
    updatedAt: oldTime,
    agents: [{ name: 'Beta', lastAt: oldTime }],
  },
]

let canvases: CanvasMeta[]

beforeEach(() => {
  vi.resetAllMocks()
  canvases = [...initialCanvases]
  localStorage.setItem('doop-rail', 'wide')
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })
  mocks.call.mockImplementation(async (key) => {
    if (key === 'GET /api/canvases') return canvases
    if (key === 'GET /api/workspaces') return { workspaces: [] }
    throw new Error(`Unexpected call: ${key}`)
  })
  mocks.clearAgentHistory.mockImplementation(async (name) => {
    if (name === 'Alpha') canvases = [initialCanvases[1]!]
    return { ok: true, removed: 1 }
  })
  client = createQueryClient()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  client.clear()
  container.remove()
})

it('keeps agent remove buttons tabbable and refetches canvases after clearing history', async () => {
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <AppRail active="automations" />
      </QueryClientProvider>,
    )
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })

  const removeAlpha = container.querySelector<HTMLButtonElement>('button[aria-label="Remove Alpha from history"]')!
  expect(removeAlpha).toBeTruthy()
  const removeClasses = removeAlpha.className.split(/\s+/)
  expect(removeClasses).not.toContain('hidden')
  expect(removeClasses).toContain('cursor-pointer')
  expect(removeClasses).toContain('relative')
  expect(removeClasses).toContain('z-10')
  expect(removeAlpha.tabIndex).toBeGreaterThanOrEqual(0)

  const timestamp = removeAlpha.parentElement?.querySelector('span')
  expect(timestamp).toBeTruthy()
  const timestampClasses = timestamp!.className.split(/\s+/)
  expect(timestampClasses).toContain('pointer-events-none')
  expect(timestampClasses).toContain('select-none')

  const canvasReadsBefore = mocks.call.mock.calls.filter(([key]) => key === 'GET /api/canvases').length

  await act(async () => {
    removeAlpha.click()
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })

  expect(mocks.clearAgentHistory).toHaveBeenCalledWith('Alpha')
  const canvasReadsAfter = mocks.call.mock.calls.filter(([key]) => key === 'GET /api/canvases').length
  expect(canvasReadsAfter).toBeGreaterThan(canvasReadsBefore)
  expect(container.querySelector('button[aria-label="Remove Alpha from history"]')).toBeNull()
  expect(container.querySelector('button[aria-label="Remove Beta from history"]')).toBeTruthy()
})

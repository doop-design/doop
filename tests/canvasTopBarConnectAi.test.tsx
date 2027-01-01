// @vitest-environment happy-dom
import { notifyManager, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentKeyInfo, Allowance } from '../shared/api/agentSettings'
import { createQueryClient, routeQuery } from '../src/lib/queries'
import { TooltipProvider } from '../src/components/ui/tooltip'
import type { CanvasDialogsState } from '../src/components/canvas/useCanvasDialogs'

const mocks = vi.hoisted(() => ({
  call: vi.fn<(key: string) => Promise<unknown>>(),
  useSession: vi.fn<() => { data: { user: { id: string; image?: string } } | null }>(),
}))

vi.mock('../src/lib/api', () => ({
  api: { renameCanvas: vi.fn(() => Promise.resolve()) },
  call: mocks.call,
}))
vi.mock('../src/lib/auth', () => ({
  authClient: { useSession: mocks.useSession },
}))

const { CanvasTopBar } = await import('../src/components/canvas/CanvasTopBar')
const { useStore } = await import('../src/lib/store')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
notifyManager.setScheduler((flush) => flush())

function allowanceOf(connected: boolean, byoModel = false): Allowance {
  return { used: 0, limit: 5, connected, byoModel, onOwnAccount: false }
}

const agentKey: AgentKeyInfo = {
  id: 'k1',
  name: 'CI agent',
  start: 'dpk_1234',
  createdAt: 1,
  lastUsedAt: null,
}

function makeDialogs(connect = false): CanvasDialogsState {
  return {
    open: {
      connect,
      share: false,
      rename: false,
      palette: false,
      shortcuts: false,
      link: false,
      import: false,
      installPass: null,
      installError: null,
      importSource: null,
      exporting: null,
      history: null,
      presenting: null,
    },
    show: vi.fn(),
    openConnect: vi.fn(),
    openExport: vi.fn(),
    present: vi.fn(),
  }
}

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  mocks.call.mockReset()
  mocks.useSession.mockReturnValue({ data: { user: { id: 'u1' } } })
  useStore.setState({ connected: true, presences: {}, canvas: null })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

function connectButton(): HTMLButtonElement | null {
  return (
    [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Connect AI') || b.textContent === 'AI') ??
    null
  )
}

async function renderBar({
  guest = false,
  readOnly = false,
  layout = 'wide',
  dialogs = makeDialogs(),
  queryClient = createQueryClient(),
}: {
  guest?: boolean
  readOnly?: boolean
  layout?: 'wide' | 'narrow' | 'phone'
  dialogs?: CanvasDialogsState
  queryClient?: ReturnType<typeof createQueryClient>
} = {}) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <CanvasTopBar
            canvasId="c1"
            guest={guest}
            readOnly={readOnly}
            layout={layout}
            docked={false}
            hidden={false}
            inset={0}
            dialogs={dialogs}
            onOpenLayers={vi.fn()}
            onCopied={vi.fn()}
          />
        </TooltipProvider>
      </QueryClientProvider>,
    ),
  )
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  return queryClient
}

describe('CanvasTopBar Connect AI visibility', () => {
  it('shows Connect AI when a signed-in editor has no MCP connection or agent key', async () => {
    mocks.call.mockImplementation((key) => {
      if (key === 'GET /api/agent-allowance') return Promise.resolve(allowanceOf(false))
      if (key === 'GET /api/agent-keys') return Promise.resolve([])
      return Promise.reject(new Error(`unexpected ${key}`))
    })
    const dialogs = makeDialogs()
    await renderBar({ dialogs })
    const btn = connectButton()
    expect(btn).not.toBeNull()
    expect(mocks.call).toHaveBeenCalledWith('GET /api/agent-allowance')
    expect(mocks.call).toHaveBeenCalledWith('GET /api/agent-keys')
    await act(async () => btn?.click())
    expect(dialogs.openConnect).toHaveBeenCalledTimes(1)
  })

  it('shows Connect AI in narrow layout when there are no AI connections', async () => {
    mocks.call.mockImplementation((key) => {
      if (key === 'GET /api/agent-allowance') return Promise.resolve(allowanceOf(false))
      if (key === 'GET /api/agent-keys') return Promise.resolve([])
      return Promise.reject(new Error(`unexpected ${key}`))
    })
    await renderBar({ layout: 'narrow' })
    expect(connectButton()).not.toBeNull()
  })

  it('hides Connect AI without fetching agent keys once an OAuth MCP connection exists', async () => {
    mocks.call.mockImplementation((key) => {
      if (key === 'GET /api/agent-allowance') return Promise.resolve(allowanceOf(true))
      return Promise.reject(new Error(`unexpected ${key}`))
    })
    await renderBar()
    expect(connectButton()).toBeNull()
    expect(mocks.call).toHaveBeenCalledWith('GET /api/agent-allowance')
    expect(mocks.call).not.toHaveBeenCalledWith('GET /api/agent-keys')
  })

  it('hides Connect AI when an agent key exists even without an OAuth connection', async () => {
    mocks.call.mockImplementation((key) => {
      if (key === 'GET /api/agent-allowance') return Promise.resolve(allowanceOf(false))
      if (key === 'GET /api/agent-keys') return Promise.resolve([agentKey])
      return Promise.reject(new Error(`unexpected ${key}`))
    })
    await renderBar()
    expect(connectButton()).toBeNull()
  })

  it('hides Connect AI and makes no requests for readOnly users', async () => {
    await renderBar({ readOnly: true })
    expect(connectButton()).toBeNull()
    expect(mocks.call).not.toHaveBeenCalled()
  })

  it('hides Connect AI without fetching agent keys once a BYO model connection exists', async () => {
    mocks.call.mockImplementation((key) => {
      if (key === 'GET /api/agent-allowance') return Promise.resolve(allowanceOf(false, true))
      return Promise.reject(new Error(`unexpected ${key}`))
    })
    await renderBar()
    expect(connectButton()).toBeNull()
    expect(mocks.call).toHaveBeenCalledWith('GET /api/agent-allowance')
    expect(mocks.call).not.toHaveBeenCalledWith('GET /api/agent-keys')
  })

  it('hides Connect AI when an external agent joins the canvas', async () => {
    mocks.call.mockImplementation((key) => {
      if (key === 'GET /api/agent-allowance') return Promise.resolve(allowanceOf(false))
      if (key === 'GET /api/agent-keys') return Promise.resolve([])
      return Promise.reject(new Error(`unexpected ${key}`))
    })
    await renderBar()
    expect(connectButton()).not.toBeNull()

    await act(async () =>
      useStore.setState({
        presences: {
          a1: {
            clientId: 'a1',
            name: 'Claude Code',
            kind: 'agent',
            color: '#000',
          },
        },
      }),
    )
    expect(connectButton()).toBeNull()
  })

  it('hides Connect AI and makes no requests for guests or signed-out sessions', async () => {
    await renderBar({ guest: true, readOnly: false })
    expect(connectButton()).toBeNull()
    expect(mocks.call).not.toHaveBeenCalled()

    mocks.useSession.mockReturnValue({ data: null })
    await renderBar({ guest: false, readOnly: false })
    expect(connectButton()).toBeNull()
    expect(mocks.call).not.toHaveBeenCalled()
  })

  it('keeps Connect AI hidden while loading and on query failure without flashing errors', async () => {
    let resolveAllowance: (value: Allowance) => void = () => {}
    mocks.call.mockReturnValueOnce(new Promise((resolve) => (resolveAllowance = resolve)))
    await renderBar()
    expect(connectButton()).toBeNull()

    await act(async () => resolveAllowance(allowanceOf(true)))
    expect(connectButton()).toBeNull()

    mocks.call.mockReset()
    mocks.call.mockReturnValueOnce(Promise.resolve(allowanceOf(false)))
    let resolveKeys: (value: AgentKeyInfo[]) => void = () => {}
    mocks.call.mockReturnValueOnce(new Promise((resolve) => (resolveKeys = resolve)))
    await renderBar({ queryClient: createQueryClient() })
    expect(connectButton()).toBeNull()
    await act(async () => resolveKeys([agentKey]))
    expect(connectButton()).toBeNull()

    mocks.call.mockReset()
    mocks.call.mockRejectedValue(new Error('network down'))
    await renderBar({ queryClient: createQueryClient() })
    expect(connectButton()).toBeNull()
    expect(host.textContent).not.toContain('network down')
  })

  it('re-checks connection state after closing the Connect AI dialog', async () => {
    let keys: AgentKeyInfo[] = []
    mocks.call.mockImplementation((key) => {
      if (key === 'GET /api/agent-allowance') return Promise.resolve(allowanceOf(false))
      if (key === 'GET /api/agent-keys') return Promise.resolve(keys)
      return Promise.reject(new Error(`unexpected ${key}`))
    })
    const queryClient = await renderBar({ dialogs: makeDialogs(false) })
    expect(connectButton()).not.toBeNull()

    await renderBar({ dialogs: makeDialogs(true), queryClient })
    keys = [agentKey]
    await renderBar({ dialogs: makeDialogs(false), queryClient })
    expect(connectButton()).toBeNull()
  })

  it('re-checks connection state when returning to the tab', async () => {
    let connected = false
    mocks.call.mockImplementation((key) => {
      if (key === 'GET /api/agent-allowance') return Promise.resolve(allowanceOf(connected))
      if (key === 'GET /api/agent-keys') return Promise.resolve([])
      return Promise.reject(new Error(`unexpected ${key}`))
    })
    const queryClient = await renderBar({ dialogs: makeDialogs(false) })
    expect(connectButton()).not.toBeNull()

    connected = true
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(queryClient.getQueryData(routeQuery('GET /api/agent-allowance').queryKey)).toEqual(allowanceOf(true))
    expect(connectButton()).toBeNull()

    connected = false
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(connectButton()).not.toBeNull()
  })
})

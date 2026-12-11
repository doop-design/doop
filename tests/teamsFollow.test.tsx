// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ listWorkspaces: vi.fn() }))
vi.mock('../src/lib/api', () => ({ api }))
import type { WorkspaceSummary } from '../shared/types'
const { useUserEvents } = await import('../src/hooks/use-user-events')
const { isPersonalCanvas, setTeams, useTeams, useTeamsLoaded } = await import('../src/lib/teams')
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/* a stand-in for the browser's EventSource, one per stream the page opens */
class FakeSource {
  static OPEN = 1
  static opened: FakeSource[] = []
  readyState = 0
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  url: string
  constructor(url: string) {
    this.url = url
    FakeSource.opened.push(this)
  }
  open() {
    this.readyState = FakeSource.OPEN
    this.onopen?.()
  }
  send(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) })
  }
  close() {
    this.closed = true
  }
}

let root: Root
beforeEach(() => {
  FakeSource.opened = []
  vi.stubGlobal('EventSource', FakeSource)
  root = createRoot(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
  api.listWorkspaces.mockReset()
})

function Listen({ onEvent, enabled = true }: { onEvent: (e: unknown) => void; enabled?: boolean }) {
  useUserEvents(onEvent, enabled)
  return null
}

it('shares one stream among every listener on the page, and closes it with the last', () => {
  const a = vi.fn()
  const b = vi.fn()
  act(() => root.render(<Listen onEvent={a} />))
  expect(FakeSource.opened).toHaveLength(1)
  act(() => FakeSource.opened[0]!.open())
  expect(a).toHaveBeenCalledWith({ type: 'canvases' })
  /* a second listener joins the open stream, and catches up at once */
  act(() =>
    root.render(
      <>
        <Listen onEvent={a} />
        <Listen onEvent={b} />
      </>,
    ),
  )
  expect(FakeSource.opened).toHaveLength(1)
  expect(b).toHaveBeenCalledWith({ type: 'canvases' })
  act(() => FakeSource.opened[0]!.send({ type: 'canvases' }))
  expect(a).toHaveBeenCalledTimes(2)
  expect(b).toHaveBeenCalledTimes(2)
  act(() => root.render(<Listen onEvent={a} enabled={false} />))
  expect(FakeSource.opened[0]!.closed).toBe(true)
})

function Tabs({ enabled }: { enabled: boolean }) {
  useTeamsLoaded([], enabled)
  return null
}

it("keeps the team list current while the tab strip shows it, so a team's new picture shows up", async () => {
  setTeams([{ id: 'acme', name: 'Acme', role: 'member', active: false, plan: null } as unknown as WorkspaceSummary])
  api.listWorkspaces.mockResolvedValue({
    workspaces: [{ id: 'acme', name: 'Acme', role: 'member', active: false, plan: null, image: '/a/acme.png' }],
  })
  act(() => root.render(<Tabs enabled />))
  /* the server pings when a team changes */
  await act(async () => FakeSource.opened[0]!.send({ type: 'canvases' }))
  expect(api.listWorkspaces).toHaveBeenCalled()
  expect(useTeams.getState().teams?.[0]?.image).toBe('/a/acme.png')
})

it('files a canvas under Personal unless one of the person’s teams holds it', () => {
  const teams = new Set(['acme'])
  expect(isPersonalCanvas({}, teams)).toBe(true)
  expect(isPersonalCanvas({ workspaceId: 'acme' }, teams)).toBe(false)
  /* invited to a canvas of a workspace they are not in */
  expect(isPersonalCanvas({ workspaceId: 'elsewhere' }, teams)).toBe(true)
})

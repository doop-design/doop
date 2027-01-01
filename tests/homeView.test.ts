// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import type { CanvasMeta } from '../shared/types'

vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))

import { canvasesInView } from '../src/components/home/homeView'

const item = (overrides: Partial<CanvasMeta> & Pick<CanvasMeta, 'id' | 'name'>): CanvasMeta => ({
  ownerId: 'ada',
  createdAt: 1,
  updatedAt: 1,
  frameCount: 0,
  ...overrides,
})

const SAMPLE: CanvasMeta[] = [
  item({ id: 'personal', name: 'Personal', createdAt: 10 }),
  item({ id: 'shared', name: 'Shared', shared: true, createdAt: 20 }),
  item({ id: 'ws-top', name: 'Charlie', workspaceId: 'ws1', createdAt: 30 }),
  item({ id: 'ws-f1', name: 'Alpha', workspaceId: 'ws1', folderId: 'f1', createdAt: 40 }),
  item({ id: 'ws-f2', name: 'Bravo', workspaceId: 'ws1', folderId: 'f2', createdAt: 50 }),
  item({ id: 'ws-hidden-folder', name: 'Invited', workspaceId: 'ws1', folderId: 'secret', createdAt: 60 }),
  item({ id: 'other-ws', name: 'Other', workspaceId: 'ws2', folderId: 'f1', createdAt: 70 }),
]

describe('canvasesInView', () => {
  it('shows every accessible canvas in the workspace on the workspace root scope', () => {
    expect(canvasesInView(SAMPLE, 'ws:ws1', 'updated').map((c) => c.id)).toEqual([
      'ws-top',
      'ws-f1',
      'ws-f2',
      'ws-hidden-folder',
    ])
  })

  it('shows only direct canvases of the selected folder inside its workspace', () => {
    expect(canvasesInView(SAMPLE, 'ws:ws1/f1', 'updated').map((c) => c.id)).toEqual(['ws-f1'])
  })

  it('filters global scopes by ownership and sorts results', () => {
    expect(canvasesInView(SAMPLE, 'all', 'updated')).toHaveLength(SAMPLE.length)
    expect(canvasesInView(SAMPLE, 'mine', 'updated').map((c) => c.id)).not.toContain('shared')
    expect(canvasesInView(SAMPLE, 'shared', 'updated').map((c) => c.id)).toEqual(['shared'])
    expect(canvasesInView(SAMPLE, 'ws:ws1', 'name').map((c) => c.name)).toEqual([
      'Alpha',
      'Bravo',
      'Charlie',
      'Invited',
    ])
    expect(canvasesInView(SAMPLE, 'ws:ws1', 'created').map((c) => c.id)).toEqual([
      'ws-hidden-folder',
      'ws-f2',
      'ws-f1',
      'ws-top',
    ])
  })
})

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/* access reads from the server's memory: there is no database here */
vi.mock('../server/accessReads.ts', () => import('./memoryAccess.ts'))
vi.mock('../server/db/persist.ts', () => ({
  canvasesWithOpenTasks: async () => [],
  canvasesWithWaitingCards: async () => [],
  canvasesWithWaitingComments: async () => [],
  canvasesWithWaitingFeedback: async () => [],
  claimCanvasRow: () => {},
  commentWritePending: () => false,
  componentWritePending: () => false,
  deleteCanvas: () => {},
  deleteCanvasRow: () => {},
  deleteCanvasRowOnlyFor: () => {},
  deleteComponent: () => {},
  deleteFrame: () => {},
  deleteGuideline: () => {},
  deleteLibraryComponent: () => {},
  deleteMember: () => {},
  deleteMemberships: () => {},
  deleteReference: () => {},
  deleteToken: () => {},
  feedbackCanvasId: async () => undefined,
  flush: async () => {},
  frameWritePending: () => false,
  getFrameVersion: async () => undefined,
  hasOpenAgentComments: async () => false,
  hydrate: async () => ({}),
  importLegacyJson: () => {},
  insertCanvas: () => {},
  listFrameVersions: async () => [],
  listGuidelineVersions: async () => [],
  loadFrameHtml: async () => undefined,
  loadLibraryComponents: async () => [],
  loadOneFrameHtml: async () => undefined,
  lostTaskWrites: () => [],
  pendingComponentWrites: () => {},
  pendingWrites: () => [],
  readActivity: async () => [],
  readCanvasesOnlyFor: async () => [],
  readCommentCanvas: async () => undefined,
  readComments: async () => [],
  readComponentRevisions: async () => [],
  readRecentActivity: async () => [],
  readTaskSummaries: async () => [],
  readTasks: async () => ({ tasks: [], feedback: [] }),
  refreshAssetRefs: () => {},
  restFramesThrough: async () => [],
  retryFrameWrite: () => {},
  saveActivity: () => {},
  saveCanvas: () => {},
  saveCanvasCopy: () => {},
  saveComment: () => {},
  saveCommentNow: () => {},
  saveComponent: () => {},
  saveDecision: () => {},
  saveFeedback: () => {},
  saveFrame: () => {},
  saveFrameNow: () => {},
  saveFramePage: () => {},
  saveFrameVersion: () => {},
  saveGuideline: () => {},
  saveGuidelineVersion: () => {},
  saveLibraryComponent: () => {},
  saveMember: () => {},
  saveMemberRole: () => {},
  savePageCopy: () => {},
  saveProposal: () => {},
  saveReference: () => {},
  saveTask: () => {},
  saveToken: () => {},
  settleInterruptedWork: async () => {},
  settleWrites: async () => {},
  taskCanvasId: async () => undefined,
  taskWritesPending: () => false,
  viewAssetsThrough: () => {},
  writeCanvasAccess: () => {},
  writeCanvasListing: () => {},
  writeFailureCounts: () => ({}),
}))

import { buildMcpServer } from '../server/mcp.ts'
import { store } from '../server/store.ts'
import * as propagation from '../server/propagation.ts'

const OWNER = 'owner-1'
/** what a compact list keeps, however many names there are */
const COMPACT_CAP = 200

let client: Client

type ToolResponse = { content: { type: string; text?: string }[]; isError?: boolean }

/** The JSON block of a result, and its length as the client would receive it. */
type ResultData = {
  components?: { id: string; name: string; instances: number; signature?: string; usage?: string }[]
  component_total?: number
  note?: string
  libraries?: { canvas_id: string; canvas_name: string; components: string[] }[]
  workspace_library_total?: number
  importable_total?: number
}

async function callJson(name: string, args: Record<string, unknown>): Promise<ResultData> {
  const response = (await client.callTool({ name, arguments: { agent_name: 'Tester', ...args } })) as ToolResponse
  await propagation.whenIdle()
  expect(response.isError).toBeFalsy()
  const first = response.content.find((block) => block.type === 'text')?.text ?? ''
  return JSON.parse(first) as ResultData
}

/** One page with a modest screen on it, so the components dominate the answer. */
async function canvasWithLibrary(count: number) {
  const canvas = store.createCanvas('Library', OWNER)
  await callJson('create_frame', {
    canvas_id: canvas.id,
    name: 'Home',
    html: '<!doctype html><html><body><h1>Home</h1></body></html>',
  })
  for (let at = 0; at < count; at += 12) {
    const components = Array.from({ length: Math.min(12, count - at) }, (_, i) => ({
      name: `Widget ${at + i + 1}`,
      description:
        'A row that shows one record with its title, its owner and the date it was last touched, used on every list screen where one item of a collection is shown and the person scanning needs the three fields without opening it.',
      html: `<div class="w"><span class="title">Title</span><span class="owner">Owner</span><span class="date">Date</span></div>`,
      css: '.w { display: flex; gap: 12px; align-items: baseline; padding: 8px 0; border-bottom: 1px solid #eee }',
    }))
    await callJson('create_components', { canvas_id: canvas.id, components })
  }
  return canvas
}

beforeEach(async () => {
  for (const c of [...store.canvases.values()]) store.canvases.delete(c.id)
  const server = buildMcpServer('Owner', OWNER)
  client = new Client({ name: 'list-size-test', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  await client.connect(a)
})

/* A 131-component library answered list_components with ~210k characters and a
   page-scoped get_canvas with ~245k, which clients spill to a file (#616). */
describe('reading a large library', () => {
  it('answers a compact list with names, ids and counts', async () => {
    const COUNT = 131
    const canvas = await canvasWithLibrary(COUNT)

    const full = await callJson('list_components', { canvas_id: canvas.id })
    const compact = await callJson('list_components', { canvas_id: canvas.id, compact: true })

    expect(full.components).toHaveLength(COUNT)
    expect(compact.components).toHaveLength(COUNT)
    expect(Object.keys(compact.components![0]!).sort()).toEqual(['id', 'instances', 'name'])

    /* the point of the change: an order of magnitude less to read */
    expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(full).length / 8)
  })

  it('leaves the component details out of a one-page canvas read, and says where they are', async () => {
    const canvas = await canvasWithLibrary(40)
    const pageId = (store.getCanvas(canvas.id)?.pages?.[0]?.id ?? '') as string
    const scoped = await callJson('get_canvas', { canvas_id: canvas.id, page_id: pageId })
    const whole = await callJson('get_canvas', { canvas_id: canvas.id })

    expect(scoped.components).toHaveLength(40)
    expect(scoped.components![0]!.signature).toBeUndefined()
    expect(scoped.note).toMatch(/list_components for each one’s props/)
    expect(JSON.stringify(scoped).length).toBeLessThan(JSON.stringify(whole).length / 4)
  })

  it('stops a compact list at the cap and says how many there are', async () => {
    /* 252 names is four times what a person reads; the cap is 200 and the answer says the total */
    const canvas = await canvasWithLibrary(252)
    const compact = await callJson('list_components', { canvas_id: canvas.id, compact: true })
    expect(compact.components).toHaveLength(200)
    expect(compact.component_total).toBe(252)
    expect(compact.note).toMatch(/Showing 200 of 252 components/)
  })

  it('caps what it offers to import from other canvases too', async () => {
    /* every canvas the account can read spills the same way: a second library must not
       answer with 240 long names just because they live on another canvas */
    const canvas = await canvasWithLibrary(1)
    const other = await canvasWithLibrary(240)
    const listed = await callJson('list_components', { canvas_id: canvas.id, libraries: true, compact: true })

    const shown = listed.libraries?.reduce((sum, entry) => sum + entry.components.length, 0) ?? 0
    expect(other.id).toBeTruthy()
    expect(shown).toBe(COMPACT_CAP)
    expect(listed.importable_total).toBe(240)
    expect(JSON.stringify(listed).length).toBeLessThan(20_000)
  })
})

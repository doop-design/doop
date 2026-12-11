import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
const REVIEW_NUDGE = 'You have not seen this design yet.'
const TEXT_EDIT_NOTE = 'Text-only edit: nothing visible changed'

let client: Client

type ToolResponse = { content: { type: string; text?: string }[]; isError?: boolean }

/** Every text block of a result: the JSON one, and a nudge after it. */
async function call(name: string, args: Record<string, unknown>): Promise<string[]> {
  const response = (await client.callTool({ name, arguments: { agent_name: 'Tester', ...args } })) as ToolResponse
  await propagation.whenIdle()
  expect(response.isError).toBeFalsy()
  return response.content.flatMap((block) => (block.type === 'text' ? [block.text ?? ''] : []))
}

async function callText(name: string, args: Record<string, unknown>): Promise<string> {
  return (await call(name, args)).join('\n')
}

/** A frame whose price is styled in a `<style>` block, so `#111` is a colour there. */
async function framedPrice(): Promise<string> {
  const [first] = await call('create_frame', {
    canvas_id: store.createCanvas('Canvas', OWNER).id,
    name: 'Screen',
    html: '<!doctype html><html><head><style>.price{color:#111}</style></head><body><p class="price">Jane Doe</p></body></html>',
  })
  return (JSON.parse(first ?? '') as { frame: { id: string } }).frame.id
}

beforeEach(async () => {
  for (const c of [...store.canvases.values()]) store.canvases.delete(c.id)
  const server = buildMcpServer('Owner', OWNER)
  client = new Client({ name: 'edit-nudge-test', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  await client.connect(a)
})

afterEach(async () => {
  await client.close()
  vi.restoreAllMocks()
})

describe('the post-edit screenshot nudge', () => {
  it('is left out of a text-only edit', async () => {
    const frameId = await framedPrice()
    const text = await callText('edit_frame_html', { frame_id: frameId, old_str: 'Jane Doe', new_str: 'Alex Rivera' })
    expect(text).toContain(TEXT_EDIT_NOTE)
    expect(text).not.toContain(REVIEW_NUDGE)
  })

  it.each([
    { label: 'a style declaration', oldStr: 'color:#111', newStr: 'color:#c00' },
    { label: 'a bare value inside CSS', oldStr: '#111', newStr: '#c00' },
    { label: 'markup grown around the text', oldStr: 'Jane Doe', newStr: '<strong>Jane Doe</strong>' },
  ])('stays for $label, because the frame may now look wrong', async ({ oldStr, newStr }) => {
    const frameId = await framedPrice()
    const text = await callText('edit_frame_html', { frame_id: frameId, old_str: oldStr, new_str: newStr })
    expect(text).toContain(REVIEW_NUDGE)
    expect(text).not.toContain(TEXT_EDIT_NOTE)
  })
})

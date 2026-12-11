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
import { searchHtml } from '../shared/canvasSearch.ts'
import { edgeNote, searchCanvas, SEARCH_BUDGET_MS } from '../server/canvasSearch.ts'
import type { CanvasSearchResult } from '../server/canvasSearch.ts'
import type { Canvas } from '../shared/types.ts'

const OWNER = 'owner-1'

let client: Client
let c: Canvas

type ToolResponse = { content: { type: string; text?: string }[]; isError?: boolean }
type SearchData = CanvasSearchResult & { note?: string }

async function callJson(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = (await client.callTool({ name, arguments: { agent_name: 'Tester', ...args } })) as ToolResponse
  await propagation.whenIdle()
  expect(response.isError).toBeFalsy()
  const first = response.content.find((block) => block.type === 'text')?.text ?? ''
  return JSON.parse(first) as Record<string, unknown>
}

async function search(canvasId: string, args: Record<string, unknown>): Promise<SearchData> {
  return (await callJson('search_canvas', { canvas_id: canvasId, ...args })) as unknown as SearchData
}

const PAGE = (body: string) => `<!doctype html><html><head></head><body>${body}</body></html>`
const frame = (c: Canvas, name: string, html: string, extra: Record<string, unknown> = {}) =>
  callJson('create_frame', { canvas_id: c.id, name, html, ...extra })
const component = (c: Canvas, name: string, html: string, props: unknown[] = []) =>
  callJson('create_component', { canvas_id: c.id, name, html, props })

const ADA = PAGE('<p>Ada</p>')
const base = { pageId: 'p', x: 0, y: 0, width: 1, height: 1 }
const bareFrame = (id: string, html = ADA) => ({ ...base, id, name: id, html })
const bareComponent = (id: string) => ({ id, name: id, status: 'active', template: ADA, props: [], mainFrameId: null })
const bareCanvas = (frames: unknown[], components: unknown[]) =>
  ({ id: 'c1', name: 'Big', pages: [{ id: 'p', name: 'Page 1' }], frames, components }) as unknown as Canvas

beforeEach(async () => {
  for (const old of [...store.canvases.values()]) store.canvases.delete(old.id)
  c = store.createCanvas('Canvas', OWNER)
  const server = buildMcpServer('Owner', OWNER)
  client = new Client({ name: 'canvas-search-test', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(b)
  await client.connect(a)
})

describe('search_canvas', () => {
  it('finds text, an attribute value and a component default in one answer', async () => {
    const profile = PAGE(
      '<p>Signed in as Jane Doe</p><input placeholder="Jane Doe" /><img alt="Jane Doe at the desk" src="x.png" />',
    )
    await frame(c, 'Profile', profile)
    await frame(c, 'Settings', PAGE('<p>Nobody here</p>'))
    await component(c, 'Card', '<div class="card"><span class="name">Jane Doe</span></div>')
    const found = await search(c.id, { query: 'Jane Doe' })
    /* two frames the test wrote, plus the component's own main frame */
    expect(found.searched).toMatchObject({ frames: 3, components: 1 })
    const kinds = found.matches.map((match) => match.kind)
    expect(kinds).toEqual(expect.arrayContaining(['text', 'attribute', 'component_default']))
    /* the frames that do not hold it are not in the answer */
    expect(found.matches.some((match) => match.frame_name === 'Settings')).toBe(false)
    expect(found.matches.find((match) => match.frame_name === 'Profile')?.page_name).toBeDefined()
    expect(found.matches.find((match) => match.component_name === 'Card')?.instances).toBe(0)
  })

  it('decodes an instance override, so the value is found as it reads not as JSON', async () => {
    const props = [{ name: 'initials', type: 'text' }]
    const made = await component(c, 'Person', '<div class="person"><span class="name">Nobody</span></div>', props)
    const id = (made.component as { id: string }).id
    const use = `<doop-use component="${id}" data-doop-overrides='{"parts":{"name":{"value":"Ada Lovelace"}}}'></doop-use>`
    await frame(c, 'Team', PAGE(use))
    const override = (await search(c.id, { query: 'Ada Lovelace' })).matches.find((match) => match.kind === 'override')
    expect(override).toMatchObject({ field: expect.stringContaining('name'), element: expect.anything() })
  })

  it('matches case only when asked, and counts every match even past the limit', async () => {
    await frame(c, 'Team', PAGE(Array.from({ length: 8 }, (_, i) => `<p>Ada ${i}</p>`).join('')))
    expect((await search(c.id, { query: 'ada' })).total).toBe(8)
    expect((await search(c.id, { query: 'ada', match_case: true })).total).toBe(0)
    const capped = await search(c.id, { query: 'Ada', limit: 3 })
    expect(capped.matches).toHaveLength(3)
    expect(capped.total).toBe(8)
  })

  it('skips styling and script content, which shows nowhere on the page', async () => {
    const html = `<!doctype html><html><head><style>.a{color:red}</style></head><body><script>const name = "Jane"</script><p>Hello</p></body></html>`
    await frame(c, 'Scripted', html)
    expect((await search(c.id, { query: 'Jane' })).total).toBe(0)
    expect((await search(c.id, { query: 'color' })).total).toBe(0)
  })

  it('names the page it only searched when a page_id narrows it', async () => {
    await callJson('create_canvas_page', { canvas_id: c.id, name: 'Second' })
    const pages = (await callJson('get_canvas', { canvas_id: c.id })).pages as { id: string; name: string }[]
    expect(pages).toHaveLength(2)
    const second = pages[1]!
    await frame(c, 'One', PAGE('<p>Ada here</p>'))
    await frame(c, 'Two', PAGE('<p>Ada there</p>'), { pageId: second.id })
    expect((await search(c.id, { query: 'Ada' })).total).toBe(2)
    const narrowed = await search(c.id, { query: 'Ada', page_id: second.id })
    expect(narrowed).toMatchObject({ total: 1, searched: { frames: 1 } })
    expect(narrowed.matches[0]?.page_name).toBe('Second')
  })

  it('says what it looked at when nothing matches, instead of an empty answer', async () => {
    await frame(c, 'Empty', PAGE('<p>Nothing</p>'))
    const found = await search(c.id, { query: 'Jane Doe' })
    expect(found.total).toBe(0)
    expect(found.note).toMatch(/Nothing on this canvas holds that text/)
  })
})

describe('the review findings on #809', () => {
  it('finds an encoded or literal space, and never skips a document that only holds the query encoded', async () => {
    await frame(c, 'Entity', PAGE('<p>Ada&nbsp;Lovelace</p><p>Ada\u00a0Lovelace</p>'))
    /* a query with none of the escape characters must still reach both forms */
    expect((await search(c.id, { query: 'Ada Lovelace' })).total).toBe(2)
    const one = (html: string) => searchHtml(`<body>${html}</body>`, 'Ada Lovelace').count
    for (const form of ['Ada&nbsp;Lovelace', 'Ada&#160;Lovelace', 'Ada&#xA0;Lovelace', 'Ada\u00a0Lovelace'])
      expect(one(form)).toBe(1)
    expect(one('AdaLovelace')).toBe(0)
    /* a tab in the query may be stored as an entity: parsed, not scanned */
    for (const form of ['<body><p>a\tb</p></body>', '<body><p>a&#9;b</p></body>'])
      expect(searchHtml(form, 'a\tb').count).toBe(1)
  })

  it('still searches the rest of a frame that hosts a component main', async () => {
    const made = await component(c, 'Badge', '<div class="badge">New</div>')
    const mainFrameId = made.main_frame_id as string | undefined
    expect(mainFrameId).toBeDefined()
    /* other content lands in the same frame after the main was made */
    const hosted = store.getFrame(mainFrameId!)!
    const body = '<p>Ada elsewhere</p></body>'
    await callJson('edit_frame_html', { frame_id: hosted.id, old_str: '</body>', new_str: body })
    expect(await search(c.id, { query: 'Ada' })).toMatchObject({ total: 1, matches: [{ frame_id: hosted.id }] })
    /* and the main's own text is reported once, as the template */
    const templates = (await search(c.id, { query: 'New' })).matches.filter((m) => m.kind === 'component_default')
    expect(templates).toHaveLength(1)
  })

  it('names the field a prop lives under instead of dropping it', async () => {
    const html =
      '<div class="a" data-doop-part="card"><span data-doop-part="s" data-doop-prop="status">x</span><span data-doop-part="p" data-doop-prop="avatar">y</span></div>'
    const props = [
      { name: 'status', type: 'text' },
      { name: 'avatar', type: 'text' },
    ]
    const made = await component(c, 'Avatar', html, props)
    const id = (made.component as { id: string }).id
    await frame(c, 'Header', PAGE(`<doop-use component="${id}" status="Away" avatar="calm"></doop-use>`))
    /* `status` and `avatar` are six letters: dropping segments by shape erases them */
    expect((await search(c.id, { query: 'Away' })).matches[0]?.field).toBe('status')
    expect((await search(c.id, { query: 'calm' })).matches[0]?.field).toBe('avatar')
  })

  it('reads a nested override as the attribute it sets, not its part key', () => {
    const html = `<div data-doop-instance="abc" data-doop-overrides='{"kypo":{"attrs":{"data-doop-props":"{\\"status\\":\\"Away\\"}"}}}'></div>`
    expect(searchHtml(html, 'Away').matches).toMatchObject([{ field: 'status' }])
    const part = `<div data-doop-instance="abc" data-doop-overrides='{"hero":{"attrs":{"title":"Away"}}}'></div>`
    expect(searchHtml(part, 'Away').matches[0]?.field).toBe('title')
  })

  it('says how many component templates it read when it stops early', () => {
    const canvas = bareCanvas([bareFrame('f1', PAGE('<p>Nothing</p>'))], ['d1', 'd2', 'd3'].map(bareComponent))
    /* the frame reads, then the budget is spent inside the second template */
    let calls = 0
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => (calls++ < 3 ? 0 : SEARCH_BUDGET_MS + 1))
    try {
      const found = searchCanvas(canvas, { query: 'Ada' })
      expect(found).toMatchObject({ complete: false, searched: { frames: 1 } })
      expect(found.components_skipped).toBeGreaterThan(0)
      expect(found.searched.components + found.components_skipped).toBe(3)
      expect(edgeNote(found)).toMatch(/component templates were searched/)
    } finally {
      spy.mockRestore()
    }
  })

  it('stops at its budget and says so, instead of holding the call open', () => {
    const canvas = bareCanvas([bareFrame('f1'), bareFrame('f2'), bareFrame('f3')], [])
    /* the first frame reads, then the budget is spent */
    let calls = 0
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => (calls++ < 2 ? 0 : SEARCH_BUDGET_MS + 1))
    try {
      const found = searchCanvas(canvas, { query: 'Ada' })
      expect(found).toMatchObject({ complete: false, skipped: 2, searched: { frames: 1 }, total: 1 })
    } finally {
      spy.mockRestore()
    }
  })

  it('reads a value inside a style or class attribute as neither', () => {
    expect(searchHtml('<div class="hero Jane">x</div>', 'hero').matches).toHaveLength(0)
  })

  it('does not report Doop bookkeeping attributes a person cannot see', () => {
    expect(searchHtml('<div data-doop-id="abc123" data-doop-rev="4">x</div>', 'abc123').matches).toHaveLength(0)
  })

  it('searches a textarea, which holds text a person reads', () => {
    const html = '<label>Note</label><textarea placeholder="Add a note">Draft copy</textarea>'
    expect(searchHtml(html, 'Add a note').matches).toMatchObject([{ field: 'placeholder' }])
    expect(searchHtml(html, 'Draft copy').matches).toMatchObject([{ kind: 'text' }])
  })

  it('searches a frame with far more children than an argument list allows', () => {
    /* `push(...children)` throws past ~125k arguments and would fail the whole call */
    const wide = `<body><div>${'<span>x</span>'.repeat(150_000)}</div><p>Ada</p></body>`
    expect(searchHtml(wide, 'Ada').count).toBe(1)
  })
})

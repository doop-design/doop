import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkFrameMetaPatch,
  frameRowFields,
  isFrameSizeMode,
  normalizeFrameFields,
  normalizeSizeMode,
} from '../shared/frameFields.ts'
import { writeNewMain } from '../shared/componentCommands.ts'
import { fitAxesForModes, mergeFitAxes } from '../server/agents/frameFit.ts'

vi.mock('../server/workspaces/accessReads.ts', () => import('./memoryAccess.ts'))
vi.mock('../server/db/persist.ts', async () => (await import('./support/persistStandIn.ts')).persistStandIn())

const { store } = await import('../server/canvas/store.ts')
const actions = await import('../server/canvas/actions.ts')
const { autoFitFramesThrough, runCanvasWrite, settleIdleStreams } = await import('../server/canvas/canvasWrites.ts')
const { buildMcpServer } = await import('../server/agents/mcp.ts')
const { execTool, newRunState } = await import('../server/agents/resident.ts')
const { DEFAULT_ROLE_ID, roleName } = await import('../shared/agents.ts')
const { expectText } = await import('./support/expectText.ts')

const OWNER = 'sizing-owner'
const actor = () => actions.resolveActor({ name: roleName(DEFAULT_ROLE_ID), kind: 'agent' })

describe('frame sizing field helpers', () => {
  it('validates and normalizes sizing modes with fixed omitted at rest', () => {
    expect(isFrameSizeMode('fixed')).toBe(true)
    expect(isFrameSizeMode('hug')).toBe(true)
    expect(isFrameSizeMode('fill')).toBe(false)
    expect(normalizeSizeMode('hug')).toBe('hug')
    expect(normalizeSizeMode('fixed')).toBeUndefined()
    expect(normalizeSizeMode(null)).toBeUndefined()
    expect(normalizeSizeMode('bogus')).toBeUndefined()

    const norm = normalizeFrameFields({
      id: 'f1',
      canvasId: 'c1',
      name: 'Card',
      x: 0,
      y: 0,
      width: 320,
      height: 200,
      widthMode: 'fixed',
      heightMode: 'hug',
      createdAt: 1,
      updatedAt: 1,
      updatedBy: 'Me',
    })
    expect('widthMode' in norm).toBe(false)
    expect(norm.heightMode).toBe('hug')

    const row = frameRowFields(norm)
    expect(row.widthMode).toBeNull()
    expect(row.heightMode).toBe('hug')
  })

  it('validates and normalizes metadata patches', () => {
    expect(checkFrameMetaPatch({ widthMode: 'invalid' as never }, ['p1'])).toEqual({
      refusal: { kind: 'bad_size_mode', axis: 'width', value: 'invalid' },
    })
    expect(checkFrameMetaPatch({ widthMode: null, heightMode: 'hug' }, ['p1'])).toEqual({
      patch: { widthMode: 'fixed', heightMode: 'hug' },
    })
    expect(fitAxesForModes(undefined, undefined)).toBeUndefined()
    expect(fitAxesForModes('hug', undefined)).toBe('width')
    expect(fitAxesForModes(undefined, 'hug')).toBe('height')
    expect(fitAxesForModes('hug', 'hug')).toBe('both')
    expect(mergeFitAxes('width', 'height')).toBe('both')
    expect(mergeFitAxes('height', undefined)).toBe('height')
  })

  it('sets Hug defaults on writeNewMain only for omitted dimensions', () => {
    const created: Record<string, unknown>[] = []
    const stubStore = {
      componentsPage: () => 'components',
      frameIdTaken: () => false,
      ids: { frame: () => 'mf1', component: () => 'mc1', page: undefined, seed: undefined },
      unit: <T>(fn: () => T) => fn(),
      createFrame: (_id: string, input: Record<string, unknown>) => {
        created.push(input)
        return { id: 'mf1', ...input } as never
      },
      writeFrame: () => undefined,
    }
    const def = { id: 'cmp1', name: 'Btn', head: [], rawCss: '', css: '', template: '', props: [], slots: [] } as never
    writeNewMain(stubStore as never, def, '<button>Hi</button>', '')
    writeNewMain(stubStore as never, def, '<button>Hi</button>', '', 120, 40)
    expect(created[0]).toMatchObject({ width: 480, height: 240, widthMode: 'hug', heightMode: 'hug' })
    expect(created[1]).toMatchObject({ width: 168, height: 88 })
    expect(created[1]?.widthMode).toBeUndefined()
    expect(created[1]?.heightMode).toBeUndefined()
  })
})

describe('frame sizing modes across MCP and resident tools', () => {
  let canvasId: string
  let client: Client
  let close: () => Promise<void>

  beforeEach(async () => {
    actions.wire(
      () => {},
      () => {},
    )
    canvasId = store.createCanvas('Sizing', OWNER).id
    const server = buildMcpServer('Owner', OWNER)
    client = new Client({ name: 'sizing-test', version: '1.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(b)
    await client.connect(a)
    close = async () => {
      await client.close()
      await server.close()
    }
  })

  afterEach(async () => {
    autoFitFramesThrough(undefined)
    store.canvases.delete(canvasId)
    await close()
  })

  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: { agent_name: 'Tester', ...args } })) as {
      content: { type: string; text?: string }[]
      isError?: boolean
    }

  it('allows empty create_frame with height_mode "hug" while keeping fit_to_content refusal', async () => {
    const refused = await call('create_frame', { canvas_id: canvasId, name: 'Bad', html: '', fit_to_content: 'height' })
    expect(refused.isError).toBe(true)
    expect(refused.content[0]?.text).toContain('fit_to_content needs the design')

    const created = await call('create_frame', {
      canvas_id: canvasId,
      name: 'Streamed',
      width: 400,
      height_mode: 'hug',
      html: '',
    })
    expect(created.isError).toBeFalsy()
    const payload = JSON.parse(created.content[0]!.text!) as { frame: { id: string; heightMode?: string } }
    expect(payload.frame.heightMode).toBe('hug')
    expect(store.getFrame(payload.frame.id)?.heightMode).toBe('hug')

    const midFit = await call('append_frame_html', {
      frame_id: payload.frame.id,
      html_chunk: '<!doctype html><html><body>',
      start: true,
      fit_to_content: 'height',
    })
    expect(midFit.isError).toBe(true)
    expect(midFit.content[0]?.text).toContain('requires done: true')
  })

  it('rejects width + width_mode "hug" clash and exits hug when explicit width is updated', async () => {
    const clash = await call('create_frame', {
      canvas_id: canvasId,
      name: 'Clash',
      width: 400,
      width_mode: 'hug',
      html: '',
    })
    expect(clash.isError).toBe(true)
    expect(clash.content[0]?.text).toContain('either width or width_mode "hug"')

    const created = await call('create_frame', {
      canvas_id: canvasId,
      name: 'Hugged',
      width_mode: 'hug',
      html: '',
    })
    const frameId = (JSON.parse(created.content[0]!.text!) as { frame: { id: string } }).frame.id
    expect(store.getFrame(frameId)?.widthMode).toBe('hug')

    const updated = await call('update_frame', { frame_id: frameId, width: 500 })
    expect(updated.isError).toBeFalsy()
    expect(store.getFrame(frameId)?.width).toBe(500)
    expect(store.getFrame(frameId)?.widthMode).toBeUndefined()

    const residentClash = await execTool(
      {
        type: 'tool_use',
        id: 't1',
        name: 'create_frame',
        input: {
          name: 'ResidentClash',
          width: 400,
          height: 300,
          height_mode: 'hug',
          html: '<!doctype html><html><body><p>Hi</p></body></html>',
        },
      },
      canvasId,
      actor(),
      newRunState(),
    )
    expect(residentClash.is_error).toBe(true)
    expect(expectText(residentClash.content)).toContain('either height or height_mode "hug"')
  })

  it('queues background auto-fit through runCanvasWrite for component writes and finished streams', async () => {
    const queued: string[][] = []
    autoFitFramesThrough((_canvasId, frameIds) => queued.push([...frameIds]))

    const created = await runCanvasWrite(canvasId, {
      type: 'create-component',
      from: { kind: 'html', name: 'Chip', html: '<div style="width:120px;height:40px">Chip</div>' },
      actor: actor(),
    })
    const mainId = created.component.mainFrameId!
    expect(queued).toEqual([[mainId]])

    await runCanvasWrite(canvasId, {
      type: 'update-component',
      component: created.component.id,
      input: { name: 'RenamedChip' },
      actor: actor(),
    })
    expect(queued).toHaveLength(1)

    await runCanvasWrite(canvasId, {
      type: 'update-component',
      component: created.component.id,
      input: { css: 'div { padding: 8px; }' },
      actor: actor(),
    })
    expect(queued).toEqual([[mainId], [mainId]])

    const frame = await runCanvasWrite(canvasId, {
      type: 'create-frame',
      input: { name: 'Streamed', width: 400, height: 200, heightMode: 'hug', html: '' },
      actor: actor(),
    })
    const fid = frame!.id
    await runCanvasWrite(canvasId, {
      type: 'append-frame-html',
      frameId: fid,
      chunk: '<!doctype html><html><body><div>Hi</div></body></html>',
      start: true,
      done: true,
      skipAutoFit: true,
      actor: actor(),
    })
    expect(queued).toHaveLength(2)

    await runCanvasWrite(canvasId, {
      type: 'append-frame-html',
      frameId: fid,
      chunk: '<!doctype html><html><body><div>Hi</div></body></html>',
      start: true,
      done: true,
      actor: actor(),
    })
    expect(queued).toEqual([[mainId], [mainId], [fid]])

    await runCanvasWrite(canvasId, {
      type: 'append-frame-html',
      frameId: fid,
      chunk: '<!doctype html><html><body><div>Idle',
      start: true,
      actor: actor(),
    })
    await settleIdleStreams(Date.now() + 300_000)
    expect(queued).toEqual([[mainId], [mainId], [fid], [fid]])
  })
})

import { describe, expect, it } from 'vitest'
import { extractResidentThought, isReadActivity, normalizeThought, shortModelLabel } from '../shared/agentPresence'
import { toolActivity } from '../server/agents/agentActivityMap'
import {
  ACTIVE_MS,
  EDIT_SETTLE_MS,
  FADE_MS,
  QUIET_MS,
  SETTLE_FLASH_MS,
  clampRectToFrame,
  decayAgentTargets,
  noteAgentActivity,
  noteFrameMutation,
  noteRemoteFrameActor,
  recomputeFrameWork,
  resetAgentMotion,
  syncTargetsToCanvas,
  useAgentMotion,
  type AgentTarget,
} from '../src/lib/agentMotion'
import { useStore } from '../src/lib/store'
import type { Canvas, Frame, Presence } from '../shared/types'

describe('shortModelLabel', () => {
  it('extracts and formats runner labels', () => {
    expect(shortModelLabel('Antigravity (gemini-3-pro, high)')).toBe('Gemini 3 Pro')
    expect(shortModelLabel('Claude CLI (opus, medium effort)')).toBe('Opus')
    expect(shortModelLabel('ChatGPT (gpt-5, medium effort)')).toBe('GPT 5')
    expect(shortModelLabel('Doop (claude-opus-4-6)')).toBe('Opus 4.6')
    expect(shortModelLabel('anthropic/claude-sonnet-4-5')).toBe('Sonnet 4.5')
    expect(shortModelLabel('   ')).toBeNull()
    expect(shortModelLabel(undefined)).toBeNull()
  })

  it('caps overly long model names', () => {
    const label = shortModelLabel('very-long-custom-provider-model-name-v99')
    expect(label).not.toBeNull()
    expect(label!.length).toBeLessThanOrEqual(22)
    expect(label!.endsWith('…')).toBe(true)
  })
})

describe('isReadActivity', () => {
  it('distinguishes read actions from mutations', () => {
    expect(isReadActivity('reading')).toBe(true)
    expect(isReadActivity('inspecting')).toBe(true)
    expect(isReadActivity('screenshotting')).toBe(true)
    expect(isReadActivity('editing')).toBe(false)
    expect(isReadActivity('streaming')).toBe(false)
  })
})

describe('toolActivity', () => {
  it('maps read, inspect, screenshot, edit, stream and comment tools', () => {
    expect(toolActivity('get_frame', { frame_id: 'f1' })).toMatchObject({ kind: 'reading', frameId: 'f1' })
    expect(toolActivity('inspect_frame', { frame_id: 'f1', selectors: ['#hero'] })).toMatchObject({
      kind: 'inspecting',
      frameId: 'f1',
      selector: '#hero',
    })
    expect(toolActivity('get_frame_screenshot', { frame_id: 'f2' })).toMatchObject({
      kind: 'screenshotting',
      frameId: 'f2',
    })
    expect(toolActivity('edit_frame_html', { frame_id: 'f3' })).toMatchObject({ kind: 'editing', frameId: 'f3' })
    expect(toolActivity('append_frame_html', { frame_id: 'f3' })).toMatchObject({ kind: 'streaming', frameId: 'f3' })
    expect(
      toolActivity('update_instances', { frame_id: 'f3', instances: [{ instance_id: 'inst_abc12' }] }),
    ).toMatchObject({ kind: 'editing', frameId: 'f3', selector: '[data-doop-id="inst_abc12"]' })
    expect(toolActivity('export_layer', { frame_id: 'f3', element_id: 'abc123' })).toMatchObject({
      kind: 'inspecting',
      frameId: 'f3',
      selector: '[data-doop-id="abc123"]',
    })
    expect(toolActivity('reply_to_comment', { canvas_id: 'c1' })).toMatchObject({ kind: 'commenting', frameId: null })
    expect(toolActivity('set_status', { status: 'hi' })).toBeNull()
    expect(toolActivity('edit_frame_html', { frame_id: 'f3', thought: '  Tightening CTA  ' })).toMatchObject({
      kind: 'editing',
      frameId: 'f3',
      thought: 'Tightening CTA',
    })
    expect(toolActivity('edit_frame_html', { frame_id: 'f3' }, undefined, 'Fallback intent')).toMatchObject({
      kind: 'editing',
      frameId: 'f3',
      thought: 'Fallback intent',
    })
  })
})

describe('thought normalization', () => {
  it('cleans markdown noise and caps length', () => {
    expect(normalizeThought('  > **Adding** `CTA` card\n\nnow  ')).toBe('Adding CTA card now')
    expect(normalizeThought('   ')).toBeUndefined()
    expect(normalizeThought(42)).toBeUndefined()
    const long = normalizeThought('a'.repeat(120))
    expect(long).toBeDefined()
    expect(long!.length).toBeLessThanOrEqual(72)
    expect(long!.endsWith('…')).toBe(true)
  })

  it('extracts the last concise sentence from resident text without code fences', () => {
    expect(extractResidentThought(['Checking layout.\n```html\n<div>skip</div>\n```\nTightening hero contrast.'])).toBe(
      'Tightening hero contrast.',
    )
    expect(extractResidentThought(['```css\n.a{}\n```'])).toBeUndefined()
  })
})

describe('agentMotion lifecycle', () => {
  const presence: Presence = { clientId: 'agent:A', name: 'A', color: '#C77800', kind: 'agent' }
  const baseTarget = (updatedAt: number): AgentTarget => ({
    clientId: 'agent:A',
    frameId: 'f1',
    pageId: 'p1',
    rect: { x: 10, y: 20, width: 100, height: 60 },
    localPoint: null,
    worldPoint: { x: 80, y: 50 },
    kind: 'editing',
    thought: null,
    thoughtAt: 0,
    phase: 'active',
    updatedAt,
    settledAt: null,
    pulseSeq: 1,
    glideSeq: 1,
  })

  it('transitions active -> quieting -> fading -> removed', () => {
    const start = 10_000
    const initial = { 'agent:A': baseTarget(start) }
    const none = new Set<string>()

    const atSettle = decayAgentTargets(initial, none, start + EDIT_SETTLE_MS)
    expect(atSettle.targets['agent:A']?.phase).toBe('active')
    expect(atSettle.targets['agent:A']?.settledAt).toBe(start + EDIT_SETTLE_MS)

    const atQuiet = decayAgentTargets(atSettle.targets, none, start + ACTIVE_MS)
    expect(atQuiet.targets['agent:A']?.phase).toBe('quieting')

    const atFade = decayAgentTargets(atQuiet.targets, none, start + QUIET_MS)
    expect(atFade.targets['agent:A']?.phase).toBe('fading')

    const atDone = decayAgentTargets(atFade.targets, none, start + FADE_MS)
    expect(atDone.targets['agent:A']).toBeUndefined()
  })

  it('keeps streaming frames active', () => {
    const start = 10_000
    const initial = { 'agent:A': { ...baseTarget(start), phase: 'quieting' as const, settledAt: start + 1000 } }
    const res = decayAgentTargets(initial, new Set(['f1']), start + FADE_MS + 5000)
    expect(res.targets['agent:A']?.phase).toBe('active')
    expect(res.targets['agent:A']?.settledAt).toBeNull()
  })

  it('preserves byFrame array references when entries are unchanged', () => {
    const start = 10_000
    const targets = { 'agent:A': baseTarget(start) }
    const presences = { 'agent:A': presence }
    const first = recomputeFrameWork(targets, presences, {}, start)
    const second = recomputeFrameWork(targets, presences, first, start + 100)
    expect(second).toBe(first)
    expect(second.f1).toBe(first.f1)

    const expired = recomputeFrameWork(
      { 'agent:A': { ...baseTarget(start), settledAt: start } },
      presences,
      first,
      start + SETTLE_FLASH_MS + 1,
    )
    expect(expired.f1).toBeUndefined()
  })

  it('never settles read, inspect, or screenshot targets as completed edits', () => {
    const start = 10_000
    for (const kind of ['reading', 'inspecting', 'screenshotting'] as const) {
      const res = decayAgentTargets({ 'agent:A': { ...baseTarget(start), kind } }, new Set(), start + EDIT_SETTLE_MS)
      expect(res.targets['agent:A']?.settledAt).toBeNull()
    }
  })

  it('clears the cached agent when a non-agent updates the frame', () => {
    resetAgentMotion()
    const frame: Frame = {
      id: 'f1',
      canvasId: 'c1',
      name: 'Hero',
      html: '<h1>Hi</h1>',
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'A',
    }
    const agent = { name: 'A', kind: 'agent' as const, color: '#C77800', agentKey: 'k1' }
    const user = { name: 'Ada', kind: 'user' as const, color: '#123' }
    const clientId = 'agent:k1'
    useStore.setState({
      canvas: { id: 'c1', name: 'c1', frames: [frame] } as unknown as Canvas,
      streams: {},
      presences: { [clientId]: { clientId, name: 'A', color: '#C77800', kind: 'agent' } },
    })

    try {
      noteRemoteFrameActor('f1', agent)
      noteRemoteFrameActor('f1', user)
      noteFrameMutation('f1', { x: 10, y: 20, width: 100, height: 40 })
      expect(useAgentMotion.getState().targets[clientId]).toBeUndefined()

      noteRemoteFrameActor('f1', agent)
      noteFrameMutation('f1', { x: 10, y: 20, width: 100, height: 40 })
      expect(useAgentMotion.getState().targets[clientId]?.frameId).toBe('f1')
    } finally {
      resetAgentMotion()
    }
  })

  it('moves targets with frames without bumping glideSeq or pulseSeq, and drops deleted frames', () => {
    const start = 10_000
    const initial = { 'agent:A': baseTarget(start) }
    const movedCanvas = {
      id: 'c1',
      name: 'c1',
      pages: [
        { id: 'p1', name: 'Page 1' },
        { id: 'p2', name: 'Page 2' },
      ],
      frames: [
        {
          id: 'f1',
          canvasId: 'c1',
          pageId: 'p2',
          name: 'Hero',
          html: '',
          x: 200,
          y: 100,
          width: 400,
          height: 300,
          createdAt: 0,
          updatedAt: 0,
          updatedBy: 'A',
        },
      ],
    } as unknown as Canvas

    const moved = syncTargetsToCanvas(initial, movedCanvas)
    expect(moved.changed).toBe(true)
    expect(moved.targets['agent:A']?.pageId).toBe('p2')
    expect(moved.targets['agent:A']?.worldPoint).toEqual({ x: 282, y: 147 })
    expect(moved.targets['agent:A']?.pulseSeq).toBe(1)
    expect(moved.targets['agent:A']?.glideSeq).toBe(1)

    const unchanged = syncTargetsToCanvas(moved.targets, movedCanvas)
    expect(unchanged.changed).toBe(false)
    expect(unchanged.targets['agent:A']).toBe(moved.targets['agent:A'])

    const deleted = syncTargetsToCanvas(moved.targets, { ...movedCanvas, frames: [] })
    expect(deleted.changed).toBe(true)
    expect(deleted.targets['agent:A']).toBeUndefined()
  })

  it('clamps overflowed rects and preserves a recent thought only on the same frame', () => {
    expect(clampRectToFrame({ x: 20, y: 1200, width: 300, height: 180 }, { width: 400, height: 800 })).toEqual({
      x: 20,
      y: 792,
      width: 300,
      height: 8,
    })

    resetAgentMotion()
    const f1: Frame = {
      id: 'f1',
      canvasId: 'c1',
      name: 'Hero',
      html: '',
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'A',
    }
    const f2: Frame = { ...f1, id: 'f2', x: 500 }
    const clientId = 'agent:k1'
    useStore.setState({
      canvas: { id: 'c1', name: 'c1', frames: [f1, f2] } as unknown as Canvas,
      streams: {},
      presences: { [clientId]: { clientId, name: 'A', color: '#C77800', kind: 'agent' } },
    })

    try {
      noteAgentActivity(clientId, { kind: 'creating', frameId: 'f1', thought: 'Building hero card', at: Date.now() })
      expect(useAgentMotion.getState().targets[clientId]?.thought).toBe('Building hero card')
      expect(useAgentMotion.getState().targets[clientId]?.worldPoint.x).toBeCloseTo(112)
      expect(useAgentMotion.getState().targets[clientId]?.worldPoint.y).toBeCloseTo(54)

      noteAgentActivity(clientId, { kind: 'streaming', frameId: 'f1', at: Date.now() })
      expect(useAgentMotion.getState().targets[clientId]?.thought).toBe('Building hero card')

      noteAgentActivity(clientId, { kind: 'editing', frameId: 'f2', at: Date.now() })
      expect(useAgentMotion.getState().targets[clientId]?.thought).toBeNull()
    } finally {
      resetAgentMotion()
    }
  })
})

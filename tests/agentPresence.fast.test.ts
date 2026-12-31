import { describe, expect, it } from 'vitest'
import { shortModelLabel, isReadActivity } from '../shared/agentPresence'
import { toolActivity } from '../server/agents/agentActivityMap'
import {
  ACTIVE_MS,
  EDIT_SETTLE_MS,
  FADE_MS,
  QUIET_MS,
  SETTLE_FLASH_MS,
  decayAgentTargets,
  recomputeFrameWork,
  type AgentTarget,
} from '../src/lib/agentMotion'
import type { Presence } from '../shared/types'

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
  })
})

describe('agentMotion lifecycle', () => {
  const presence: Presence = { clientId: 'agent:A', name: 'A', color: '#C77800', kind: 'agent' }
  const baseTarget = (updatedAt: number): AgentTarget => ({
    clientId: 'agent:A',
    frameId: 'f1',
    pageId: 'p1',
    rect: { x: 10, y: 20, width: 100, height: 60 },
    worldPoint: { x: 80, y: 50 },
    kind: 'editing',
    phase: 'active',
    updatedAt,
    settledAt: null,
    pulseSeq: 1,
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
})

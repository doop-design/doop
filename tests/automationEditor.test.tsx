// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentStep, Automation } from '../shared/automations'
import { ApiError, api } from '../src/lib/api'
import { navigate } from '../src/lib/navigate'
import { TooltipProvider } from '../src/components/ui/tooltip'
import { AutomationEditor } from '../src/pages/AutomationEditor'

vi.mock('../src/lib/navigate', () => ({ navigate: vi.fn() }))
vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const review: AgentStep = {
  id: 's1',
  type: 'agent',
  title: 'Review',
  prompt: 'Review it',
  roles: ['doop'],
  canvasId: 'c2',
}

function automation(over: Partial<Automation> = {}): Automation {
  return {
    id: 'a1',
    name: 'Weekly check',
    enabled: true,
    trigger: { type: 'schedule' },
    schedule: { kind: 'daily', weekday: 1, hour: 9, minute: 0, tz: 'Europe/Berlin' },
    steps: [review],
    nextRunAt: null,
    lastRun: null,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  }
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  localStorage.clear()
  Element.prototype.scrollIntoView ??= () => {}
  vi.spyOn(api, 'listCanvases').mockResolvedValue([
    { id: 'c1', name: 'Watched' },
    { id: 'c2', name: 'Other' },
  ] as never)
  vi.spyOn(api, 'integrations').mockResolvedValue({ meta: { connected: false, accounts: [] } } as never)
  vi.spyOn(api, 'listRuns').mockResolvedValue([])
  vi.spyOn(api, 'canvasTeam').mockResolvedValue([])
  vi.spyOn(api, 'canvasFrameStatuses').mockResolvedValue({ statuses: [] })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

async function open(saved: Automation) {
  vi.spyOn(api, 'getAutomation').mockResolvedValue(saved)
  const update = vi.spyOn(api, 'updateAutomation').mockImplementation(async (_id, patch) => ({ ...saved, ...patch }))
  await show()
  return update
}

async function show() {
  await act(async () =>
    root.render(
      <TooltipProvider>
        <AutomationEditor automationId="a1" />
      </TooltipProvider>,
    ),
  )
}

function button(text: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text))
  if (!found) throw new Error(`no button ${text}`)
  return found
}

const click = (el: HTMLElement) => act(async () => el.click())
const press = (el: Element, key: string) =>
  act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))

async function choose(trigger: Element, option: string) {
  await press(trigger, 'Enter')
  const found = [...document.querySelectorAll('[role=option], [role=menuitem]')].find((o) => o.textContent === option)
  if (!found) throw new Error(`no option ${option}`)
  await press(found, 'Enter')
}

async function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('puts a new step on the canvas of the step before it', async () => {
  const update = await open(automation())
  await click(button('+ Add step'))
  await click(button('Meta Ads'))
  await click(button('Save'))
  expect(update).toHaveBeenCalledWith(
    'a1',
    expect.objectContaining({
      steps: [review, { id: 's2', type: 'pull', provider: 'meta', accountId: '', filter: 'active', canvasId: 'c2' }],
    }),
  )
})

it('gives a new step an id no other step has', async () => {
  const update = await open(automation({ steps: [{ ...review, id: 's2' }] }))
  await click(button('+ Add step'))
  await click(button('Agent task'))
  await click(button('Save'))
  expect(update.mock.calls[0]![1].steps!.map((s) => s.id)).toEqual(['s2', 's3'])
})

it('moves every step to the canvas an approval is watched on', async () => {
  const update = await open(automation())
  await choose(document.querySelector('[aria-label="Automation trigger"]')!, 'A frame’s status changes')
  await choose(document.querySelector('button[aria-haspopup=menu]')!, 'Watched')
  await click(button('Save'))
  const saved = update.mock.calls[0]![1]
  expect(saved.trigger).toEqual({ type: 'approval', canvasId: 'c1' })
  expect(saved.steps!.map((s) => s.canvasId)).toEqual(['c1'])
})

it.each([
  ['Untitled automation', false],
  ['Weekly check', true],
])('starts "%s" from an example, in the time zone it had', async (name, keepsName) => {
  const update = await open(automation({ name, steps: [] }))
  await click(document.querySelector<HTMLButtonElement>('aside button')!)
  await click(button('Save'))
  const saved = update.mock.calls[0]![1]
  expect(saved.name === name).toBe(keepsName)
  expect(saved.schedule!.tz).toBe('Europe/Berlin')
  expect(saved.steps!.length).toBeGreaterThan(0)
  expect(saved.steps!.every((s) => s.canvasId === '')).toBe(true)
})

it('saves the name alone and keeps the unsaved draft', async () => {
  const update = await open(automation())
  const prompt = document.querySelector('textarea')!
  await type(prompt, 'Something new')
  const field = [...document.querySelectorAll('input')].find((i) => i.value === 'Weekly check')!
  await act(async () => field.focus())
  await type(field, 'Monthly check')
  await press(field, 'Enter')
  expect(update.mock.calls).toEqual([['a1', { name: 'Monthly check' }]])
  expect(document.querySelector('textarea')!.value).toBe('Something new')
  expect(button('Save').disabled).toBe(false)
})

it("shows the server's reason when a save is refused, and keeps the draft", async () => {
  const update = await open(automation())
  update.mockRejectedValue(new ApiError(400, JSON.stringify({ error: 'Pick a canvas first' })))
  await type(document.querySelector('textarea')!, 'Something new')
  await click(button('Save'))
  expect(container.textContent).toContain('Pick a canvas first')
  expect(document.querySelector('textarea')!.value).toBe('Something new')
  expect(button('Save').disabled).toBe(false)
})

it('switches back when turning it off fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const update = await open(automation())
  update.mockRejectedValue(new Error('offline'))
  const toggle = document.querySelector<HTMLButtonElement>('[role=switch]')!
  await click(toggle)
  expect(update).toHaveBeenCalledWith('a1', { enabled: false })
  expect(toggle.getAttribute('aria-checked')).toBe('true')
})

it('offers to connect a source that is not connected', async () => {
  await open(
    automation({
      steps: [{ id: 's1', type: 'pull', provider: 'meta', accountId: '', filter: 'active', canvasId: 'c2' }],
    }),
  )
  await click(button('Connect'))
  expect(navigate).toHaveBeenCalledWith('/integrations')
})

it('leads back to the list from an automation that is gone', async () => {
  vi.spyOn(api, 'getAutomation').mockRejectedValue(new ApiError(404, '{}'))
  await show()
  await click(container.querySelector<HTMLButtonElement>('p + button')!)
  expect(navigate).toHaveBeenCalledWith('/automations')
})

it('remembers that the runs panel was closed', async () => {
  await open(automation())
  await click(document.querySelector<HTMLButtonElement>('[aria-label="Collapse panel"]')!)
  expect(container.textContent).not.toContain('No runs yet')
  await act(async () => root.unmount())
  root = createRoot(container)
  await show()
  expect(container.textContent).not.toContain('No runs yet')
})

// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { draftsCardTitle, DEFAULT_DRAFTS } from '../src/lib/homePrompt'
import { HomeHero } from '../src/components/HomeHero'
import { GeneralSettings } from '../src/components/GeneralSettings'
import { PROMPT_BOX_STORAGE_KEY, setPromptBoxHidden } from '../src/lib/homePreferences'

vi.mock('../src/components/ModelPicker', () => ({ ModelPicker: () => null }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
const actions = {
  onPrompt: vi.fn(),
  onImport: vi.fn(),
  onConnectAgents: vi.fn(),
  onAutomations: vi.fn(),
  onIntegrations: vi.fn(),
  onCommunity: vi.fn(),
}

beforeEach(() => {
  setPromptBoxHidden(false)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

async function render(busy = false) {
  await act(async () =>
    root.render(<HomeHero busy={busy} actions={actions} focusAt={0} skillScope={{ personal: true }} />),
  )
}

async function click(selector: string, scope: ParentNode = document) {
  const button = scope.querySelector<HTMLButtonElement>(selector)
  expect(button).not.toBeNull()
  await act(async () => button!.click())
}

it('checks the prompt including draft instructions before starting a canvas', async () => {
  await render()
  const field = container.querySelector('textarea')!
  const send = container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!
  const prompt = 'Export PDF [END]'.padStart(4000 - draftsCardTitle('', DEFAULT_DRAFTS).length, 'x')
  async function edit(value: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  await edit(`x${prompt}`)
  expect(send.disabled).toBe(true)
  expect(container.textContent).toMatch(/draft instructions.*4001.*4000/)
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  expect(actions.onPrompt).not.toHaveBeenCalled()
  expect(field.value).toBe(`x${prompt}`)
  await edit(prompt)
  expect(send.disabled).toBe(false)
  await act(async () => send.click())
  expect(actions.onPrompt).toHaveBeenCalledExactlyOnceWith(prompt, DEFAULT_DRAFTS)
})

it('requires confirmation and keeps the prompt visible when cancelled or dismissed', async () => {
  await render()
  await click('[aria-label="Hide Prompt Box"]')
  const dialog = document.querySelector('[role="dialog"]')!
  expect(dialog.textContent).toContain('Hide Prompt Box?')
  expect(dialog.textContent).toContain('Settings → General')
  expect(document.activeElement?.textContent).toBe('Cancel')
  await act(async () => (document.activeElement as HTMLButtonElement).click())
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(container.querySelector('textarea')).not.toBeNull()
  expect(localStorage.getItem(PROMPT_BOX_STORAGE_KEY)).toBe('false')

  await click('[aria-label="Hide Prompt Box"]')
  await click('[aria-label="Close"]', document.querySelector('[role="dialog"]')!)
  expect(container.querySelector('textarea')).not.toBeNull()
  expect(localStorage.getItem(PROMPT_BOX_STORAGE_KEY)).toBe('false')
})

it('persists hiding and lets settings restore the prompt box', async () => {
  await render()
  await click('[aria-label="Hide Prompt Box"]')
  const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(
    (button) => button.textContent === 'Hide Prompt Box',
  )!
  await act(async () => confirm.click())
  expect(container.querySelector('[data-slot="home-hero"]')).toBeNull()
  expect(localStorage.getItem(PROMPT_BOX_STORAGE_KEY)).toBe('true')

  // A fresh module reads the persisted choice, as a page reload would.
  vi.resetModules()
  const fresh = await import('../src/lib/homePreferences')
  function ReloadedHome() {
    return fresh.usePromptBoxHidden() ? null : <p>Prompt box</p>
  }
  await act(async () => root.render(<ReloadedHome />))
  expect(container.textContent).toBe('')

  await act(async () => root.render(<GeneralSettings />))
  expect(container.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false')
  await click('[role="switch"]', container)
  expect(localStorage.getItem(PROMPT_BOX_STORAGE_KEY)).toBe('false')
  await render()
  expect(container.querySelector('textarea')).not.toBeNull()
})

it('cannot hide a prompt while it is being submitted', async () => {
  await render(true)
  await click('[aria-label="Hide Prompt Box"]')
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(container.querySelector('textarea')).not.toBeNull()
})

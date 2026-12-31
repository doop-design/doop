// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ add: vi.fn(), update: vi.fn(), discover: vi.fn(), test: vi.fn() }))
vi.mock('../src/lib/api', () => ({
  api: {
    addCustomProvider: mocks.add,
    updateCustomProvider: mocks.update,
    discoverCustomModels: mocks.discover,
    testCustomProvider: mocks.test,
  },
}))
import { CustomProviderForm } from '../src/components/CustomProviderForm'
import type { ModelAccountStatus } from '../shared/api/modelAccounts'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/* The custom provider form sends what the server validates, and on an edit
   leaves the stored key and headers alone unless the person replaces them. */

let root: Root
let container: HTMLDivElement
const view = { accounts: [], chatgptEnabled: true, menus: {} }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.add.mockResolvedValue(view)
  mocks.update.mockResolvedValue(view)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ''
})

const button = (label: string) =>
  Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)

/* React tracks an input's value itself, so set it the way a keystroke would */
function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
const field = (selector: string) => document.querySelector<HTMLInputElement>(selector)!

const checkboxFor = (id: string) =>
  Array.from(document.querySelectorAll('label'))
    .find((label) => label.textContent?.trim() === id)!
    .querySelector<HTMLInputElement>('input[type="checkbox"]')!

const switchFor = (label: string) => document.querySelector<HTMLElement>(`[role="switch"][aria-label="${label}"]`)!

async function click(label: string) {
  await act(async () => {
    button(label)!.click()
  })
}

it('adds a provider with what the form says, the key blank meaning none', async () => {
  const onSaved = vi.fn()
  act(() => root.render(<CustomProviderForm onSaved={onSaved} onClose={() => {}} />))
  act(() => {
    type(field('input[placeholder="My provider"]'), 'Local vLLM')
    type(field('input[placeholder="https://api.example.com/v1"]'), 'https://llm.example.com/v1/')
    type(field('input[placeholder="my-model-id"]'), 'qwen3-coder')
    type(field('input[placeholder="Max output tokens"]'), '8k000')
  })
  await click('Add provider')
  expect(mocks.add).toHaveBeenCalledWith({
    name: 'Local vLLM',
    apiType: 'openai-chat',
    baseUrl: 'https://llm.example.com/v1',
    models: [{ id: 'qwen3-coder', vision: false, maxOutputTokens: 8000 }],
    apiKey: '',
  })
  expect(onSaved).toHaveBeenCalledWith(view, expect.objectContaining({ name: 'Local vLLM' }))
})

it('shows what is wrong instead of sending a provider with no model', async () => {
  act(() => root.render(<CustomProviderForm onSaved={() => {}} onClose={() => {}} />))
  act(() => {
    type(field('input[placeholder="My provider"]'), 'Acme')
    type(field('input[placeholder="https://api.example.com/v1"]'), 'https://llm.example.com/v1')
  })
  await click('Add provider')
  expect(mocks.add).not.toHaveBeenCalled()
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('at least one model')
})

it('edits without resending the stored key or headers, and ticks fetched models on and off', async () => {
  const provider: ModelAccountStatus = {
    kind: 'custom:0123456789abcdef01',
    enabled: true,
    model: 'glm-5',
    connectedAt: 1,
    custom: {
      name: 'Acme',
      apiType: 'openai-chat',
      baseUrl: 'https://llm.example.com/v1',
      models: [{ id: 'glm-5', vision: true }],
      headerNames: ['X-Tenant'],
      hasKey: true,
    },
  }
  mocks.discover.mockResolvedValue({ models: ['glm-5', 'kimi-k3'] })
  act(() => root.render(<CustomProviderForm provider={provider} onSaved={() => {}} onClose={() => {}} />))
  expect(document.body.textContent).toContain('Saved: X-Tenant')

  await click('Fetch models')
  /* the probe names the provider, so the server can use its stored key */
  expect(mocks.discover).toHaveBeenCalledWith({
    apiType: 'openai-chat',
    baseUrl: 'https://llm.example.com/v1',
    kind: provider.kind,
  })
  expect(document.body.textContent).toContain('1 of 2 selected')
  expect(checkboxFor('glm-5').checked).toBe(true)
  expect(checkboxFor('kimi-k3').checked).toBe(false)

  /* a tick adds the model with its own settings; unticking removes it */
  act(() => checkboxFor('kimi-k3').click())
  expect(document.body.textContent).toContain('2 of 2 selected')
  act(() => switchFor('Sees images for kimi-k3').click())
  act(() => type(field('input[aria-label="Max output tokens for kimi-k3"]'), '16000'))

  await click('Save')
  expect(mocks.update).toHaveBeenCalledWith(provider.kind, {
    name: 'Acme',
    apiType: 'openai-chat',
    baseUrl: 'https://llm.example.com/v1',
    models: [
      { id: 'glm-5', vision: true },
      { id: 'kimi-k3', vision: true, maxOutputTokens: 16000 },
    ],
  })

  await click('Remove key')
  await click('Remove saved headers')
  /* a probe after removing them must not fall back to the stored ones */
  await click('Fetch models')
  expect(mocks.discover).toHaveBeenLastCalledWith(expect.objectContaining({ apiKey: '', headers: {} }))
  await click('Save')
  expect(mocks.update).toHaveBeenLastCalledWith(provider.kind, expect.objectContaining({ apiKey: '', headers: {} }))
})

it('keeps a hand-typed row in place while its id passes through a listed one, and filters a long list', async () => {
  const ids = ['gpt', ...Array.from({ length: 11 }, (_, i) => 'model-' + i)]
  mocks.discover.mockResolvedValue({ models: ids })
  act(() => root.render(<CustomProviderForm onSaved={() => {}} onClose={() => {}} />))
  act(() => type(field('input[placeholder="https://api.example.com/v1"]'), 'https://llm.example.com/v1'))
  await click('Fetch models')

  act(() => type(field('input[aria-label="Model 1 id"]'), 'gpt'))
  expect(field('input[aria-label="Model 1 id"]').value).toBe('gpt')

  act(() => type(field('input[aria-label="Filter models"]'), 'MODEL-1'))
  const rows = document.querySelectorAll('[aria-label="Models from the endpoint"] input[type="checkbox"]')
  expect(rows).toHaveLength(2)
})

it('selects and clears fetched models while keeping models added by hand', async () => {
  const provider: ModelAccountStatus = {
    kind: 'custom:0123456789abcdef03',
    enabled: true,
    model: 'glm-5',
    connectedAt: 1,
    custom: {
      name: 'Acme',
      apiType: 'openai-chat',
      baseUrl: 'https://llm.example.com/v1',
      models: [
        { id: 'glm-5', vision: true },
        { id: 'hand-added', vision: false, maxOutputTokens: 8000 },
      ],
      headerNames: [],
      hasKey: true,
    },
  }
  mocks.discover.mockResolvedValue({ models: ['glm-5', 'kimi-k3', 'qwen3-coder'] })
  act(() => root.render(<CustomProviderForm provider={provider} onSaved={() => {}} onClose={() => {}} />))
  await click('Fetch models')

  expect(document.body.textContent).toContain('1 of 3 selected')
  expect(document.body.textContent).toContain('Added by hand')
  expect(field('input[aria-label="Model 2 id"]').value).toBe('hand-added')

  await click('Clear')
  expect(document.body.textContent).toContain('0 of 3 selected')
  expect(checkboxFor('glm-5').checked).toBe(false)
  expect(field('input[aria-label="Model 1 id"]').value).toBe('hand-added')

  await click('Select all')
  expect(document.body.textContent).toContain('3 of 3 selected')
  /* the first tick fills the blank row a new form starts with; the rest append */
  await click('Save')
  expect(mocks.update).toHaveBeenLastCalledWith(
    provider.kind,
    expect.objectContaining({
      models: [
        { id: 'hand-added', vision: false, maxOutputTokens: 8000 },
        { id: 'glm-5', vision: false },
        { id: 'kimi-k3', vision: false },
        { id: 'qwen3-coder', vision: false },
      ],
    }),
  )
})

it('sends the catalogue image models ticked, each under the id typed for it', async () => {
  const provider: ModelAccountStatus = {
    kind: 'custom:0123456789abcdef02',
    enabled: true,
    model: 'glm-5',
    connectedAt: 1,
    custom: {
      name: 'Gateway',
      apiType: 'openai-chat',
      baseUrl: 'https://gw.example.com/v1',
      models: [{ id: 'glm-5', vision: true }],
      imageModels: [{ catalog: 'gpt-image-1.5' }],
      headerNames: [],
      hasKey: true,
    },
  }
  act(() => root.render(<CustomProviderForm provider={provider} onSaved={() => {}} onClose={() => {}} />))
  const box = (name: string) =>
    Array.from(document.querySelectorAll('label'))
      .find((l) => l.textContent === name)!
      .querySelector('input')!
  expect(box('GPT Image 1.5').checked).toBe(true)
  act(() => box('Nano Banana 2').click())
  act(() => type(field('input[placeholder="gemini-3.1-flash-image"]'), 'google/nano-banana-2'))

  await click('Save')
  expect(mocks.update).toHaveBeenCalledWith(
    provider.kind,
    expect.objectContaining({
      imageModels: [{ catalog: 'gpt-image-1.5' }, { catalog: 'gemini-3.1-flash-image', id: 'google/nano-banana-2' }],
    }),
  )
})

it('adds an image provider from Image model with no chat model at all', async () => {
  const onSaved = vi.fn()
  act(() => root.render(<CustomProviderForm focus="images" onSaved={onSaved} onClose={() => {}} />))
  expect(document.body.textContent).toContain('Image provider')
  /* image-first: no API type to pick, no chat model row, no agent test */
  expect(document.querySelector('[aria-label="API type"]')).toBeNull()
  expect(document.querySelector('input[placeholder="my-model-id"]')).toBeNull()
  expect(button('Test')).toBeUndefined()
  act(() => {
    type(field('input[placeholder="My provider"]'), 'Acme Images')
    type(field('input[placeholder="https://api.example.com/v1"]'), 'https://gw.example.com/v1')
  })
  const box = Array.from(document.querySelectorAll('label'))
    .find((l) => l.textContent === 'Seedream 5 Pro')!
    .querySelector('input')!
  act(() => box.click())
  await click('Add provider')
  const sent = {
    name: 'Acme Images',
    apiType: 'openai-chat',
    baseUrl: 'https://gw.example.com/v1',
    models: [],
    imageModels: [{ catalog: 'seedream-5-0-pro' }],
    apiKey: '',
  }
  expect(mocks.add).toHaveBeenCalledWith(sent)
  expect(onSaved).toHaveBeenCalledWith(view, sent)
})

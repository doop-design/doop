// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Frame } from '../shared/types'
import { ShaderSection } from '../src/components/ShaderSection'
import { setLayerShader } from '../src/lib/layerEdits'

vi.mock('../src/lib/layerEdits', () => ({ setLayerShader: vi.fn(() => true) }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const page = (hero: string) => `<!doctype html><html><head></head><body>${hero}<p class="note">text</p></body></html>`
const frameWith = (html: string): Frame => ({
  id: 'shader-frame',
  canvasId: 'canvas',
  name: 'Hero',
  x: 0,
  y: 0,
  width: 800,
  height: 600,
  html,
  createdAt: 0,
  updatedAt: 0,
  updatedBy: 'me',
})
const HERO = 'body > header:nth-of-type(1)'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.clearAllMocks()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const render = async (html: string, selector = HERO, tag = 'header') => {
  await act(async () => root.render(<ShaderSection frame={frameWith(html)} selector={selector} tag={tag} />))
  /* the catalog loads on first show: wait until the shader menu is there (or nothing is to come) */
  for (let tries = 0; tries < 100 && html.includes('data-doop-shader') && !container.querySelector('select'); tries++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
  }
}
const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)

it('shows nothing on an element that cannot hold a shader', async () => {
  await render(page('<header></header>'), 'body > p:nth-of-type(1)', 'p')
  expect(container.textContent).toBe('')
})

it('offers to add a shader to a box without one', async () => {
  await render(page('<header></header>'))
  expect(container.textContent).toContain('Shader')
  act(() => button('Add shader')!.click())
  expect(setLayerShader).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'shader-frame' }),
    HERO,
    'mesh-gradient',
    null,
  )
})

it("shows the element's shader, its parameters, and takes it off", async () => {
  await render(page(`<header data-doop-shader="mesh-gradient" data-doop-shader-params='{"speed":0.5}'></header>`))
  const kinds = [...container.querySelectorAll('select')].map((select) => select.value)
  expect(kinds).toContain('mesh-gradient')
  expect(container.textContent).toContain('Distortion')
  expect(container.textContent).toContain('Copy React code')
  act(() => button('Remove shader')!.click())
  expect(setLayerShader).toHaveBeenCalledWith(expect.anything(), HERO, null, null)
})

it('a preset replaces the parameters', async () => {
  await render(page(`<header data-doop-shader="mesh-gradient"></header>`))
  const preset = [...container.querySelectorAll('select')].find((select) =>
    [...select.options].some((option) => option.value === 'Purple'),
  )!
  act(() => {
    preset.value = 'Purple'
    preset.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const [, , shader, params] = vi.mocked(setLayerShader).mock.calls.at(-1)!
  expect(shader).toBe('mesh-gradient')
  expect(JSON.parse(params!)).toHaveProperty('colors')
})

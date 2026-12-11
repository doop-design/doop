import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildMcpServer } from '../server/mcp.ts'
import { editShader, listShaders } from '../server/shaderTools.ts'
import { store } from '../server/store.ts'
import { SHADER_SCRIPT_URL } from '../shared/shaderMarkup.ts'
import { SHADER_CATALOG, parseShaderParams } from '../shared/shaders.ts'
import type { Canvas, Frame } from '../shared/types.ts'

/* persistence is mocked: the tool's effect on the in-memory canvas is the contract */
vi.mock('../server/accessReads.ts', () => import('./memoryAccess.ts'))
vi.mock('../server/db/persist.ts', () => ({
  readTasks: async () => ({ tasks: [], feedback: [] }),
  saveCanvas: () => {},
  refreshAssetRefs: () => {},
  saveFrame: () => {},
  saveFrameVersion: () => {},
  saveActivity: () => {},
}))

const HERO = `<!doctype html><html><head><title>t</title></head><body>
<header data-doop-id="hero1" class="hero" style="background:#dbe4ff"><h1 data-doop-id="title1">Hello</h1></header>
<main><p>Body</p></main>
</body></html>`

describe('editShader', () => {
  it('writes the two attributes into the start tag and leaves every other byte alone', () => {
    const edit = editShader(
      HERO,
      { elementId: 'hero1' },
      { shader: 'mesh-gradient', params: { colors: ['#e0eaff', 'var(--brand)'], speed: 0.3 } },
    )
    if (!edit.ok) throw new Error(edit.error)
    expect(edit.html).toContain(
      `<header data-doop-id="hero1" class="hero" style="background:#dbe4ff" data-doop-shader="mesh-gradient" data-doop-shader-params='{"colors":["#e0eaff","var(--brand)"],"speed":0.3}'>`,
    )
    expect(edit.html.replace(/ data-doop-shader="[^"]*" data-doop-shader-params='[^']*'/, '')).toBe(HERO)
  })

  it('merges over the parameters the element has, a preset starts over, replace drops them', () => {
    const first = editShader(HERO, { selector: 'header.hero' }, { shader: 'mesh-gradient', params: { speed: 0.3 } })
    if (!first.ok) throw new Error(first.error)
    const merged = editShader(
      first.html,
      { elementId: 'hero1' },
      { shader: 'mesh-gradient', params: { distortion: 0.5 } },
    )
    if (!merged.ok) throw new Error(merged.error)
    expect(merged.params).toEqual({ speed: 0.3, distortion: 0.5 })
    const replaced = editShader(
      merged.html,
      { elementId: 'hero1' },
      { shader: 'mesh-gradient', params: { distortion: 0.2 }, replace: true },
    )
    if (!replaced.ok) throw new Error(replaced.error)
    expect(replaced.params).toEqual({ distortion: 0.2 })
    /* the attributes are rewritten in place, never doubled */
    expect(replaced.html.match(/data-doop-shader=/g)).toHaveLength(1)
    expect(parseShaderParams(/data-doop-shader-params='([^']*)'/.exec(replaced.html)?.[1])).toEqual({ distortion: 0.2 })
  })

  it('keeps only what differs from the default', () => {
    const edit = editShader(HERO, { elementId: 'hero1' }, { shader: 'dithering', params: {} })
    if (!edit.ok) throw new Error(edit.error)
    expect(edit.params).toEqual({})
    expect(edit.html).toContain('data-doop-shader="dithering">')
    expect(edit.html).not.toContain('data-doop-shader-params')
  })

  it('takes the shader off', () => {
    const set = editShader(HERO, { elementId: 'hero1' }, { shader: 'mesh-gradient', params: { speed: 0.3 } })
    if (!set.ok) throw new Error(set.error)
    const off = editShader(set.html, { elementId: 'hero1' }, { shader: null })
    if (!off.ok) throw new Error(off.error)
    expect(off.html).toBe(HERO)
    expect(off.shader).toBeNull()
  })

  it('refuses what it cannot draw before writing anything', () => {
    const refusal = (target: Parameters<typeof editShader>[1], change: Parameters<typeof editShader>[2]) => {
      const edit = editShader(HERO, target, change)
      return edit.ok ? undefined : edit.error
    }
    expect(refusal({ elementId: 'title1' }, { shader: 'mesh-gradient' })).toMatch(/not <h1>/)
    expect(refusal({ elementId: 'nope' }, { shader: 'mesh-gradient' })).toMatch(/no element/)
    expect(refusal({ elementId: 'hero1' }, { shader: 'sparkles' })).toMatch(/no shader "sparkles"/)
    expect(refusal({ elementId: 'hero1' }, { shader: 'mesh-gradient', params: { colour: 'red' } })).toMatch(
      /no parameter "colour"/,
    )
    expect(refusal({ elementId: 'hero1' }, { shader: 'mesh-gradient', params: { speed: 'fast' } })).toMatch(/speed/)
    expect(refusal({ elementId: 'hero1' }, { shader: 'mesh-gradient', preset: 'Nope' })).toMatch(/no preset/)
    expect(refusal({ elementId: 'hero1' }, { shader: 'fluted-glass' })).toMatch(/picture/)
    expect(
      refusal({ elementId: 'hero1' }, { shader: 'fluted-glass', params: { image: 'https://evil.example/x.png' } }),
    ).toMatch(/image/)
  })

  it('checks what the element already holds, and wants a picture that is there', () => {
    const stored = `<div data-doop-id="d1" data-doop-shader="mesh-gradient" data-doop-shader-params='{"speed":"fast"}'></div>`
    const merged = editShader(stored, { elementId: 'd1' }, { shader: 'mesh-gradient', params: { distortion: 0.5 } })
    expect(merged.ok ? undefined : merged.error).toMatch(/speed.*replace: true/)
    expect(
      editShader(stored, { elementId: 'd1' }, { shader: 'mesh-gradient', params: { distortion: 0.5 }, replace: true })
        .ok,
    ).toBe(true)
    const empty = editShader(HERO, { elementId: 'hero1' }, { shader: 'fluted-glass', params: { image: '' } })
    expect(empty.ok).toBe(false)
  })

  it("keeps an unquoted value's last slash, and writes before a self-closing one", () => {
    const unquoted = `<div data-doop-id="d1" data-x=/images/>x</div>`
    const edit = editShader(unquoted, { elementId: 'd1' }, { shader: 'dithering' })
    if (!edit.ok) throw new Error(edit.error)
    expect(edit.html).toBe(`<div data-doop-id="d1" data-x=/images/ data-doop-shader="dithering">x</div>`)
    const selfClosing = `<div data-doop-id="d1" class="a"/>x</div>`
    const closed = editShader(selfClosing, { elementId: 'd1' }, { shader: 'dithering' })
    if (!closed.ok) throw new Error(closed.error)
    expect(closed.html).toBe(`<div data-doop-id="d1" class="a" data-doop-shader="dithering"/>x</div>`)
  })

  it('sets every preset of every shader', () => {
    const refused: string[] = []
    for (const shader of SHADER_CATALOG) {
      for (const preset of shader.presets) {
        const params = shader.image === 'required' ? { image: '/photos/pexels/1.jpeg' } : undefined
        const edit = editShader(HERO, { elementId: 'hero1' }, { shader: shader.id, preset: preset.name, params })
        if (!edit.ok) refused.push(`${shader.id} ${preset.name}: ${edit.error}`)
      }
    }
    expect(refused).toEqual([])
  })

  it('refuses a snapshot whose content policy runs no scripts', () => {
    const snapshot = HERO.replace(
      '<title>t</title>',
      `<title>t</title><meta http-equiv="Content-Security-Policy" content="script-src 'none'">`,
    )
    const edit = editShader(snapshot, { elementId: 'hero1' }, { shader: 'mesh-gradient' })
    expect(edit.ok ? undefined : edit.error).toMatch(/runs no scripts/)
    /* a policy that leaves scripts alone, or one in a comment, is no snapshot's */
    for (const head of [
      `<meta http-equiv="Content-Security-Policy" content="img-src https:">`,
      `<!-- <meta http-equiv="Content-Security-Policy" content="script-src 'none'"> -->`,
    ]) {
      expect(
        editShader(HERO.replace('<title>t</title>', head), { elementId: 'hero1' }, { shader: 'mesh-gradient' }).ok,
      ).toBe(true)
    }
  })

  it('refuses an element inside a component instance, but not inside a main', () => {
    const instance = `<div data-doop-instance="c1"><section data-doop-id="s1">x</section></div>`
    const inInstance = editShader(instance, { elementId: 's1' }, { shader: 'grain-gradient' })
    expect(inInstance.ok).toBe(false)
    const main = `<div data-doop-component="c1"><section data-doop-id="s1">x</section></div>`
    expect(editShader(main, { elementId: 's1' }, { shader: 'grain-gradient' }).ok).toBe(true)
  })

  it('escapes an ampersand inside a parameter', () => {
    const edit = editShader(
      HERO,
      { elementId: 'hero1' },
      { shader: 'mesh-gradient', params: { colors: ['var(--a, #fff)'] } },
    )
    if (!edit.ok) throw new Error(edit.error)
    const tricky = editShader(
      HERO,
      { elementId: 'hero1' },
      { shader: 'paper-texture', params: { image: '/a/x.png?w=1&h=2' } },
    )
    if (!tricky.ok) throw new Error(tricky.error)
    expect(tricky.html).toContain('/a/x.png?w=1&amp;h=2')
    expect(edit.html).toContain('var(--a, #fff)')
  })
})

describe('listShaders', () => {
  it('lists every shader in short, and one in full', () => {
    const all = listShaders()
    if (!all.ok) throw new Error(all.error)
    expect((all.data.shaders as unknown[]).length).toBe(30)
    const one = listShaders('mesh-gradient')
    if (!one.ok) throw new Error(one.error)
    expect(one.data.component).toBe('MeshGradient')
    expect(one.data.code).toContain("from '@paper-design/shaders-react'")
    expect(listShaders('nope').ok).toBe(false)
  })
})

describe('over MCP', () => {
  const frame: Frame = {
    id: 'shader-frame',
    canvasId: 'mcp-shaders',
    pageId: 'one',
    name: 'Hero',
    x: 0,
    y: 0,
    width: 800,
    height: 600,
    html: HERO,
    createdAt: 0,
    updatedAt: 1,
    updatedBy: 'Test',
  }
  let canvas: Canvas
  let client: Client
  let close: () => Promise<void>

  beforeEach(async () => {
    canvas = {
      id: 'mcp-shaders',
      ownerId: 'test-owner-id',
      name: 'Shaders',
      pages: [{ id: 'one', name: 'One' }],
      frames: [{ ...frame }],
      createdAt: 0,
      updatedAt: 0,
    }
    store.init([canvas])
    const server = buildMcpServer('Test Owner', 'test-owner-id')
    client = new Client({ name: 'shader-test', version: '1.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(b)
    await client.connect(a)
    close = async () => {
      await client.close()
      await server.close()
    }
  })

  afterEach(async () => {
    store.canvases.delete(canvas.id)
    await close()
  })

  const call = (name: string, args: Record<string, unknown>) =>
    client.callTool({ name, arguments: { canvas_id: canvas.id, agent_name: 'A', ...args } })
  const json = (result: Awaited<ReturnType<Client['callTool']>>) =>
    JSON.parse((result.content as { text: string }[])[0]!.text) as Record<string, unknown>

  it('lists shaders and sets one on an element, with its script and code', async () => {
    const listed = json(await call('list_shaders', {}))
    expect((listed.shaders as { id: string }[]).map((s) => s.id)).toContain('mesh-gradient')

    const set = await call('set_shader', {
      frame_id: frame.id,
      element_id: 'hero1',
      shader: 'mesh-gradient',
      preset: 'Purple',
      params: { speed: 0.2 },
    })
    expect(set.isError).toBeFalsy()
    const answer = json(set)
    expect(answer.shader).toBe('mesh-gradient')
    expect((answer.params as Record<string, unknown>).speed).toBe(0.2)
    expect(answer.code).toContain('<MeshGradient')

    const stored = store.getFrame(frame.id)!.html
    expect(stored).toContain('data-doop-shader="mesh-gradient"')
    expect(stored).toContain(SHADER_SCRIPT_URL)

    const off = await call('set_shader', { frame_id: frame.id, element_id: 'hero1', shader: null })
    expect(off.isError).toBeFalsy()
    const cleared = store.getFrame(frame.id)!.html
    expect(cleared).not.toContain('data-doop-shader')
    expect(cleared).not.toContain(SHADER_SCRIPT_URL)
  })

  it('refuses a bad call without touching the frame', async () => {
    const before = store.getFrame(frame.id)!.html
    const both = await call('set_shader', {
      frame_id: frame.id,
      element_id: 'hero1',
      selector: 'header',
      shader: 'dithering',
    })
    expect(both.isError).toBe(true)
    const bad = await call('set_shader', { frame_id: frame.id, element_id: 'hero1', shader: 'nope' })
    expect(bad.isError).toBe(true)
    const elsewhere = await call('set_shader', { frame_id: 'missing', element_id: 'hero1', shader: 'dithering' })
    expect(elsewhere.isError).toBe(true)
    expect(store.getFrame(frame.id)!.html).toBe(before)
  })

  it('reports a shader a frame write cannot draw', async () => {
    const result = await call('edit_frame_html', {
      frame_id: frame.id,
      old_str: '<main>',
      new_str: `<main data-doop-shader="sparkles">`,
    })
    const text = (result.content as { text: string }[]).map((c) => c.text).join('\n')
    expect(text).toContain('SHADERS:')
    expect(text).toContain('sparkles')
  })
})

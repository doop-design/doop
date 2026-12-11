import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildMcpServer } from '../server/mcp.ts'
import { checkShaderDef, editShader, listShaders, canvasShaders } from '../server/shaderTools.ts'
import { store } from '../server/store.ts'
import { customUniforms, parseShaderMeta } from '../shared/customShaders.ts'
import { shaderDefTags, withShaderDef, withoutShaderScript } from '../shared/shaderMarkup.ts'
import { findShader, frameShaders, shaderCode, shaderNotes } from '../shared/shaders.ts'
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
/* the compile check is the browser test's (customShaders.browser.test.ts): here it answers what it is told */
const check = vi.hoisted(() => ({ result: { ok: true, checked: true, notes: [] as string[] } as unknown }))
vi.mock('../server/shaderCheck.ts', () => ({ checkShaderInChrome: async () => check.result }))

const GLSL = `#version 300 es
precision mediump float;
uniform float u_time;
uniform vec4 u_tint;
uniform float u_bands;
in vec2 v_objectUV;
out vec4 fragColor;
void main() {
  float b = floor((v_objectUV.y + 0.5) * u_bands) / u_bands;
  fragColor = vec4(u_tint.rgb * b, 1.0);
}`

const INPUT = {
  id: 'aurora-bands',
  name: 'Aurora bands',
  glsl: GLSL,
  params: [
    { name: 'tint', type: 'color', default: '#3366ff' },
    { name: 'bands', type: 'number', default: 6, min: 1, max: 40 },
  ],
}

const HERO = `<!doctype html><html><head><title>t</title></head><body>
<header data-doop-id="hero1" class="hero" style="background:#dbe4ff"><h1>Hello</h1></header>
</body></html>`

const defined = () => {
  const def = checkShaderDef(INPUT)
  if (!def.ok) throw new Error(def.error)
  return def
}

describe('checkShaderDef', () => {
  it('reads a definition, infers motion from u_time and writes a tag that reads back', () => {
    const def = defined()
    expect(def.meta).toMatchObject({ name: 'Aurora bands', moves: true })
    expect(def.meta.params.map((p) => p.name)).toEqual(['tint', 'bands'])
    const [tag] = shaderDefTags(`<head>${def.tag}</head>`)
    expect(tag?.id).toBe('aurora-bands')
    expect(tag?.source.trim()).toBe(GLSL)
    expect(parseShaderMeta(tag?.meta)?.params).toEqual(def.meta.params)
  })

  it('refuses what a frame could not carry or draw, saying each thing', () => {
    const bad = checkShaderDef({
      id: 'mesh-gradient',
      name: ' ',
      glsl: 'void main() {} </script>',
      params: [
        { name: 'speed', type: 'number', default: 1 },
        { name: 'c', type: 'colors', default: [] },
      ],
    })
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.error).toContain('catalog')
    expect(bad.error).toContain('name must not be empty')
    expect(bad.error).toContain('#version 300 es')
    expect(bad.error).toContain('</script')
    expect(bad.error).toContain('speed: every shader takes it already')
    expect(bad.error).toContain('c: a colors parameter needs max')
  })

  it('checks each default as set_shader checks a value', () => {
    const bad = checkShaderDef({ ...INPUT, params: [{ name: 'bands', type: 'number', default: 90, min: 1, max: 40 }] })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error).toMatch(/^defaults: /)
  })

  it('keeps a still shader still', () => {
    const def = checkShaderDef({ ...INPUT, glsl: GLSL.replace('uniform float u_time;\n', '') })
    if (!def.ok) throw new Error(def.error)
    expect(def.meta.moves).toBe(false)
    expect(
      findShader('aurora-bands', withShaderDef(HERO, def.id, def.tag))?.params.find((p) => p.name === 'speed'),
    ).toMatchObject({ default: 0 })
  })
})

describe('definitions in a frame', () => {
  it('goes at the end of the head, replaces itself in place, and is not counted as a script of the design', () => {
    const def = defined()
    const once = withShaderDef(HERO, def.id, def.tag)
    expect(once).toContain(`${def.tag}</head>`)
    expect(once.replace(def.tag, '')).toBe(HERO)
    const other = checkShaderDef({ ...INPUT, name: 'Renamed' })
    if (!other.ok) throw new Error(other.error)
    const twice = withShaderDef(once, other.id, other.tag)
    expect(shaderDefTags(twice)).toHaveLength(1)
    expect(frameShaders(twice)[0]?.name).toBe('Renamed')
    expect(withoutShaderScript(once)).toBe(HERO)
  })

  it('ignores a definition in a comment or of a type a browser would run', () => {
    const html = `<head><!-- <script type="x-shader/x-fragment" data-doop-shader-def="a">x</script> -->
<script data-doop-shader-def="b">alert(1)</script></head>`
    expect(shaderDefTags(html)).toEqual([])
  })

  it('finds the frame’s own shader before the catalog, and notes one that is in neither', () => {
    const def = defined()
    const html = withShaderDef(HERO.replace('class="hero"', 'data-doop-shader="aurora-bands"'), def.id, def.tag)
    expect(findShader('aurora-bands', html)?.fragment).toBe(def.source)
    expect(findShader('aurora-bands')).toBeUndefined()
    expect(shaderNotes(html)).toEqual([])
    expect(shaderNotes(html.replace(def.tag, ''))[0]).toContain('there is no shader "aurora-bands"')
  })
})

describe('uniforms and code', () => {
  it('turns each parameter into the uniform the GLSL declares', () => {
    const info = customShaderInfoOf()
    const rgb = () => [0.2, 0.4, 1, 1]
    const { uniforms, speed, frame } = customUniforms(info, { bands: 9, fit: 'cover', speed: 0.5 }, rgb)
    expect(uniforms).toMatchObject({ u_tint: [0.2, 0.4, 1, 1], u_bands: 9, u_fit: 2, u_scale: 1 })
    expect(speed).toBe(0.5)
    expect(frame).toBe(0)
  })

  it('answers ShaderMount code with the GLSL in it', () => {
    const code = shaderCode(customShaderInfoOf(), { tint: 'var(--brand)' })
    expect(code).toContain('<ShaderMount')
    expect(code).toContain('u_tint: getShaderColorFromString("var(--brand)")')
    expect(code).toContain('u_bands: 6')
    expect(code).toContain("canvas's tokens")
  })
})

function customShaderInfoOf() {
  const def = defined()
  return frameShaders(withShaderDef(HERO, def.id, def.tag))[0]!
}

describe('set_shader with a definition from another frame', () => {
  it('copies the definition in, once', () => {
    const def = defined()
    const edit = editShader(
      HERO,
      { elementId: 'hero1' },
      { shader: 'aurora-bands', params: { bands: 3 }, borrowed: def.tag },
    )
    if (!edit.ok) throw new Error(edit.error)
    expect(edit.html).toContain(def.tag)
    expect(edit.html).toContain('data-doop-shader="aurora-bands"')
    const again = editShader(
      edit.html,
      { elementId: 'hero1' },
      { shader: 'aurora-bands', params: { bands: 4 }, borrowed: def.tag },
    )
    if (!again.ok) throw new Error(again.error)
    expect(shaderDefTags(again.html)).toHaveLength(1)
  })

  it('lists the canvas’s shaders beside the catalog', () => {
    const def = defined()
    const custom = canvasShaders([{ id: 'f1', html: withShaderDef(HERO, def.id, def.tag) }])
    const one = listShaders('aurora-bands', custom)
    if (!one.ok) throw new Error(one.error)
    expect(one.data).toMatchObject({ custom: true, frames: ['f1'] })
  })
})

describe('create_shader over MCP', () => {
  const frame: Frame = {
    id: 'shader-frame',
    canvasId: 'mcp-custom-shaders',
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
    check.result = { ok: true, checked: true, notes: [] }
    canvas = {
      id: 'mcp-custom-shaders',
      ownerId: 'test-owner-id',
      name: 'Shaders',
      pages: [{ id: 'one', name: 'One' }],
      frames: [{ ...frame }, { ...frame, id: 'other-frame', name: 'Other' }],
      createdAt: 0,
      updatedAt: 0,
    }
    store.init([canvas])
    const server = buildMcpServer('Test Owner', 'test-owner-id')
    client = new Client({ name: 'custom-shader-test', version: '1.0.0' })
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
  const text = (result: Awaited<ReturnType<Client['callTool']>>) => (result.content as { text: string }[])[0]!.text

  it('writes the definition, then set_shader draws it on another frame, which takes a copy', async () => {
    const made = await call('create_shader', { frame_id: frame.id, ...INPUT })
    expect(made.isError).toBeFalsy()
    expect(JSON.parse(text(made))).toMatchObject({ shader: 'aurora-bands', checked: true, frames: [frame.id] })
    expect(store.getFrame(frame.id)!.html).toContain('data-doop-shader-def="aurora-bands"')

    const listed = JSON.parse(text(await call('list_shaders', {}))) as { custom?: { id: string }[] }
    expect(JSON.stringify(listed)).toContain('aurora-bands')

    const set = await call('set_shader', { frame_id: 'other-frame', element_id: 'hero1', shader: 'aurora-bands' })
    expect(set.isError).toBeFalsy()
    const other = store.getFrame('other-frame')!.html
    expect(other).toContain('data-doop-shader-def="aurora-bands"')
    expect(other).toContain('data-doop-shader="aurora-bands"')
  })

  it('refuses another shader under a taken id unless asked to replace it everywhere', async () => {
    await call('create_shader', { frame_id: frame.id, ...INPUT })
    await call('set_shader', { frame_id: 'other-frame', element_id: 'hero1', shader: 'aurora-bands' })
    const clash = await call('create_shader', { frame_id: frame.id, ...INPUT, name: 'Other bands' })
    expect(clash.isError).toBe(true)
    expect(text(clash)).toContain('replace: true')
    const replaced = await call('create_shader', { frame_id: frame.id, ...INPUT, name: 'Other bands', replace: true })
    expect(replaced.isError).toBeFalsy()
    expect(JSON.parse(text(replaced)).frames.sort()).toEqual(['other-frame', 'shader-frame'])
    for (const id of [frame.id, 'other-frame'])
      expect(frameShaders(store.getFrame(id)!.html)[0]?.name).toBe('Other bands')
  })

  it('takes the same definition again as a no-op, and get_frame shows it to agents', async () => {
    await call('create_shader', { frame_id: frame.id, ...INPUT })
    /* a browser save spells the tag differently: still the same shader */
    const saved = store.getFrame(frame.id)!
    saved.html = saved.html.replace(
      /data-doop-shader-meta='([^']*)'/,
      (_, json: string) => `data-doop-shader-meta="${json.replace(/"/g, '&quot;')}"`,
    )
    const again = await call('create_shader', { frame_id: frame.id, ...INPUT })
    expect(again.isError).toBeFalsy()
    const read = text(await call('get_frame', { frame_id: frame.id }))
    expect(read).toContain('data-doop-shader-def')
    expect(read).toContain('floor((v_objectUV.y + 0.5) * u_bands)')
  })

  it('passes on the compiler’s words and writes nothing', async () => {
    check.result = { ok: false, error: "ERROR: 0:9: 'u_band' : undeclared identifier" }
    const failed = await call('create_shader', { frame_id: frame.id, ...INPUT })
    expect(failed.isError).toBe(true)
    expect(text(failed)).toContain('undeclared identifier')
    expect(store.getFrame(frame.id)!.html).toBe(HERO)
  })
})

import { describe, expect, it } from 'vitest'
import { SHADER_SCRIPT_URL, withoutShaderScript } from '../shared/shaderMarkup.ts'
import {
  checkShaderParams,
  isShaderColor,
  parseShaderParams,
  resolvedParams,
  shaderById,
  shaderCode,
  shaderElements,
  shaderNotes,
  shaderParamsText,
  withShaderScript,
} from '../shared/shaders.ts'

const mesh = shaderById('mesh-gradient')!

describe('shader parameters', () => {
  it('checks names, types, limits, colours and images', () => {
    expect(checkShaderParams(mesh, { colors: ['#fff', 'oklch(70% 0.1 250)', 'var(--brand)'], speed: 0.5 })).toEqual({
      params: { colors: ['#fff', 'oklch(70% 0.1 250)', 'var(--brand)'], speed: 0.5 },
      errors: [],
    })
    const { errors } = checkShaderParams(mesh, { colours: [], speed: 'fast', colors: ['url(x)'] })
    expect(errors.join('\n')).toMatch(/no parameter "colours"/)
    expect(errors.join('\n')).toMatch(/speed: must be a number/)
    expect(errors.join('\n')).toMatch(/is not a CSS colour/)
    const tooMany = (mesh.params.find((p) => p.type === 'colors') as { max: number }).max + 1
    expect(checkShaderParams(mesh, { colors: Array(tooMany).fill('#000') }).errors[0]).toMatch(/at most/)
    const glass = shaderById('fluted-glass')!
    expect(checkShaderParams(glass, { image: '/a/photo.webp' }).errors).toEqual([])
    expect(checkShaderParams(glass, { image: 'https://doop.design/photos/pexels/1.jpeg?w=800' }).errors).toEqual([])
    expect(checkShaderParams(glass, { image: 'https://elsewhere.example/photo.jpg' }).errors).toHaveLength(1)
  })

  it('reads colours a frame can resolve and nothing that escapes an attribute', () => {
    for (const ok of ['#abc', '#aabbcc80', 'rgb(0 0 0 / 50%)', 'var(--brand)', 'var(--a, #fff)', 'red']) {
      expect(isShaderColor(ok), ok).toBe(true)
    }
    for (const bad of ['', 'url(x)', '"><script>', 'rgb(0;0;0)', 42])
      expect(isShaderColor(bad), String(bad)).toBe(false)
  })

  it('fills defaults, then a preset, then what was given', () => {
    const purple = mesh.presets.find((p) => p.name !== 'Default')!
    const resolved = resolvedParams(mesh, { speed: 0.1 }, purple.name)
    expect(resolved.speed).toBe(0.1)
    for (const [name, value] of Object.entries(purple.params))
      if (name !== 'speed') expect(resolved[name]).toEqual(value)
  })

  it('writes and reads the attribute in catalog order', () => {
    const text = shaderParamsText(mesh, { speed: 0.2, colors: ['#000'] })
    expect(text).toBe('{"colors":["#000"],"speed":0.2}')
    expect(parseShaderParams(text)).toEqual({ colors: ['#000'], speed: 0.2 })
    expect(parseShaderParams('[1]')).toBeNull()
    expect(parseShaderParams('{oops')).toBeNull()
    /* no attribute: the defaults */
    expect(parseShaderParams(undefined)).toEqual({})
  })

  it('exports React code with the same parameter names', () => {
    const code = shaderCode(mesh, { colors: ['#000', '#fff'], speed: 0.2 })
    expect(code).toContain("import { MeshGradient } from '@paper-design/shaders-react'")
    expect(code).toContain('colors={["#000","#fff"]}')
    expect(code).toContain('speed={0.2}')
  })
})

describe('shaders in markup', () => {
  const page = (body: string) => `<!doctype html><html><head><title>x</title></head><body>${body}</body></html>`

  it('finds shader elements, decoding their parameters and skipping comments and scripts', () => {
    const html = page(
      `<!-- <div data-doop-shader="voronoi"></div> --><section data-doop-shader="mesh-gradient" data-doop-shader-params='{"speed":0.5,"colors":["#a&amp;b"]}'></section><script>"<div data-doop-shader=warp>"</script>`,
    )
    const found = shaderElements(html)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ tag: 'section', shader: 'mesh-gradient' })
    expect(found[0]!.paramsText).toBe('{"speed":0.5,"colors":["#a&b"]}')
  })

  it('adds the loader once while a shader is there, and takes it out after', () => {
    const plain = page('<div>no shader</div>')
    expect(withShaderScript(plain)).toBe(plain)
    const shaded = withShaderScript(page('<div data-doop-shader="dithering"></div>'))
    expect(shaded).toContain(`<script data-doop-shaders defer src="${SHADER_SCRIPT_URL}"></script></head>`)
    expect(withShaderScript(shaded)).toBe(shaded)
    const removed = withShaderScript(shaded.replace(' data-doop-shader="dithering"', ''))
    expect(removed).toBe(page('<div></div>'))
  })

  it("drops only Doop's own loader tag from a script check", () => {
    const shaded = withShaderScript(page('<div data-doop-shader="dithering"></div>'))
    expect(withoutShaderScript(shaded)).not.toMatch(/<script/i)
    /* as the editor's serializer writes it back */
    const serialized = shaded.replace('data-doop-shaders defer', 'data-doop-shaders="" defer=""')
    expect(withoutShaderScript(serialized)).not.toMatch(/<script/i)
    const forged = shaded.replace(SHADER_SCRIPT_URL, 'https://evil.example/x.js')
    expect(withoutShaderScript(forged)).toBe(forged)
    const filled = shaded.replace('></script>', '>alert(1)</script>')
    expect(withoutShaderScript(filled)).toBe(filled)
    /* a <base> could send the path elsewhere */
    const based = shaded.replace('<title>x</title>', '<title>x</title><base href="https://evil.example/">')
    expect(withoutShaderScript(based)).toBe(based)
  })

  it('notes what cannot be drawn', () => {
    expect(shaderNotes(page('<div data-doop-shader="mesh-gradient"></div>'))).toEqual([])
    const notes = shaderNotes(
      page(
        `<div data-doop-shader="sparkles"></div><p data-doop-shader="warp"></p><div data-doop-shader="warp" data-doop-shader-params="{nope"></div><div data-doop-shader="fluted-glass"></div>`,
      ),
    ).join('\n')
    expect(notes).toMatch(/^SHADERS:/)
    expect(notes).toMatch(/no shader "sparkles"/)
    expect(notes).toMatch(/<p data-doop-shader="warp">: a shader fills a box/)
    expect(notes).toMatch(/not a JSON object/)
    expect(notes).toMatch(/Fluted Glass filters a picture/)
  })
})

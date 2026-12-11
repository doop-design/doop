import { customShaderInfo, parseShaderMeta } from './customShaders.ts'
import { DOOP_ATTR } from './doopAttrs.ts'
import { SHADER_CATALOG } from './shaderCatalog.ts'
import { SHADER_HOST_TAGS } from './shaderHosts.ts'
import { shaderDefTags, shaderElements } from './shaderMarkup.ts'

/**
 * Shader fills (.context/specs/shaders.md): Paper's thirty shaders, set on an element as
 * `data-doop-shader="<id>"` and `data-doop-shader-params='<json>'`, drawn in the frame by
 * src/frame-shaders/loader.ts. This is the one reading of the catalog (shaderCatalog.ts, generated
 * from Paper's own definitions) for the server, the agents' tools and the editor.
 */

export type ShaderValue = number | string | boolean | string[]
export type ShaderParams = Record<string, ShaderValue>

interface ParamBase {
  name: string
  description: string
}

export type ShaderParam = ParamBase &
  (
    | {
        type: 'number'
        default: number
        /** hard limits: a value outside them is refused */
        min?: number
        max?: number
        step?: number
        /** where useful values lie, for a slider */
        range?: [number, number]
      }
    | { type: 'color'; default: string }
    | { type: 'colors'; default: string[]; max: number }
    | { type: 'enum'; default: string; options: string[] }
    | { type: 'boolean'; default: boolean }
    /** a picture by URL, which image filters draw from */
    | { type: 'image' }
  )

export interface ShaderPreset {
  name: string
  /** only what the preset sets apart from the shader's default */
  params: ShaderParams
}

export interface ShaderInfo {
  /** the kebab-case of Paper's name: what `data-doop-shader` holds */
  id: string
  /** as Paper's picker names it */
  name: string
  /** its React component in @paper-design/shaders-react */
  component: string
  description: string
  /** has a speed: animates unless its speed is 0 */
  moves: boolean
  /** whether it draws from a picture */
  image: 'none' | 'optional' | 'required'
  params: ShaderParam[]
  presets: ShaderPreset[]
  /** an agent-written shader's GLSL, carried by the frame (shared/customShaders.ts); absent for the catalog's */
  fragment?: string
}

export { PAPER_SHADERS_VERSION, SHADER_CATALOG } from './shaderCatalog.ts'

export { SHADER_HOST_TAGS } from './shaderHosts.ts'
export { shaderElements, withShaderScript, type ShaderElement } from './shaderMarkup.ts'

/** Where an image parameter may point: pictures Doop hosts, which every render and export can load. */
const HOSTED_IMAGE = /^(?:https?:\/\/[^/\s]+)?\/(?:a|photos)\/[^\s"'<>]+$/i

const byId = new Map(SHADER_CATALOG.map((shader) => [shader.id, shader]))

export function shaderById(id: string): ShaderInfo | undefined {
  return byId.get(id)
}

/** The custom shaders a frame's HTML defines (shared/customShaders.ts), the first of each id. */
export function frameShaders(html: string): ShaderInfo[] {
  const out: ShaderInfo[] = []
  const seen = new Set<string>()
  for (const def of shaderDefTags(html)) {
    if (seen.has(def.id)) continue
    seen.add(def.id)
    const meta = parseShaderMeta(def.meta)
    if (meta) out.push(customShaderInfo(def.id, meta, def.source))
  }
  return out
}

/** A shader by id as a frame draws it: the frame's own definition first, as the loader reads it, else the
 *  catalog's. */
export function findShader(id: string, html?: string): ShaderInfo | undefined {
  const own = html ? frameShaders(html).find((shader) => shader.id === id) : undefined
  return own ?? byId.get(id)
}

/** The shader's parameters with every default filled in, then the preset's, then the given ones. */
export function resolvedParams(shader: ShaderInfo, params: ShaderParams = {}, preset?: string): ShaderParams {
  const out: ShaderParams = {}
  for (const param of shader.params) if (param.type !== 'image') out[param.name] = param.default
  const fromPreset = preset ? shader.presets.find((p) => sameName(p.name, preset))?.params : undefined
  return { ...out, ...fromPreset, ...params }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Only the parameters that differ from the shader's default: what an element's attribute keeps. */
export function changedParams(shader: ShaderInfo, params: ShaderParams): ShaderParams {
  const defaults = resolvedParams(shader)
  const kept: ShaderParams = {}
  for (const [name, value] of Object.entries(params)) {
    if (JSON.stringify(defaults[name]) !== JSON.stringify(value)) kept[name] = value
  }
  return kept
}

export function presetNamed(shader: ShaderInfo, name: string): ShaderPreset | undefined {
  return shader.presets.find((preset) => sameName(preset.name, name))
}

/** A colour a frame can resolve: hex, a colour function, `var(--token)` or a keyword. */
const COLOR =
  /^(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\([^<>{};]{1,180}\)|var\(--[\w-]{1,80}(?:\s*,[^<>{};]{1,120})?\)|[a-z]{3,30})$/i

export function isShaderColor(value: unknown): value is string {
  return typeof value === 'string' && COLOR.test(value.trim())
}

export interface ParamCheck {
  /** the parameters as they will be stored, in the catalog's order */
  params: ShaderParams
  errors: string[]
}

/** Every given parameter checked against the shader's definition: unknown names, wrong types, enum options,
 *  colour counts, numbers past the hard limits, images Doop does not host. */
export function checkShaderParams(shader: ShaderInfo, input: unknown): ParamCheck {
  const errors: string[] = []
  const params: ShaderParams = {}
  if (input === undefined || input === null) return { params, errors }
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { params, errors: ['params must be an object of parameter names and values'] }
  }
  const given = input as Record<string, unknown>
  const known = new Set(shader.params.map((p) => p.name))
  for (const name of Object.keys(given)) {
    if (!known.has(name)) errors.push(`${shader.name} has no parameter "${name}" (it takes ${[...known].join(', ')})`)
  }
  for (const param of shader.params) {
    if (!(param.name in given)) continue
    const value = given[param.name]
    const error = checkParam(param, value)
    if (error) errors.push(`${param.name}: ${error}`)
    else params[param.name] = (typeof value === 'string' ? value.trim() : value) as ShaderValue
  }
  return { params, errors }
}

function checkParam(param: ShaderParam, value: unknown): string | null {
  switch (param.type) {
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a number'
      if (param.min !== undefined && value < param.min) return `must be at least ${param.min}`
      if (param.max !== undefined && value > param.max) return `must be at most ${param.max}`
      return null
    }
    case 'color':
      return isShaderColor(value) ? null : 'must be a CSS colour (#hex, rgb(), oklch(), var(--token))'
    case 'colors': {
      if (!Array.isArray(value) || !value.length) return 'must be a list of CSS colours'
      if (value.length > param.max) return `takes at most ${param.max} colours`
      const bad = value.find((item) => !isShaderColor(item))
      return bad === undefined ? null : `${JSON.stringify(bad)} is not a CSS colour`
    }
    case 'enum':
      return typeof value === 'string' && param.options.includes(value)
        ? null
        : `must be one of ${param.options.join(', ')}`
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be true or false'
    case 'image':
      if (value === '') return null
      return typeof value === 'string' && HOSTED_IMAGE.test(value.trim())
        ? null
        : 'must be a picture Doop hosts: an /a/ URL from upload_asset or a /photos/ URL from search_images'
  }
}

/** The attribute's text: the parameters in the catalog's order, as JSON. */
export function shaderParamsText(shader: ShaderInfo, params: ShaderParams): string {
  const ordered: ShaderParams = {}
  for (const param of shader.params) {
    const value = params[param.name]
    if (value !== undefined) ordered[param.name] = value
  }
  return JSON.stringify(ordered)
}

/** A `data-doop-shader-params` value as an object; null when it is not a JSON object. */
export function parseShaderParams(text: string | null | undefined): ShaderParams | null {
  if (!text) return {}
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as ShaderParams) : null
  } catch {
    return null
  }
}

/** The shader as code in the person's codebase, with Paper's React package. */
export function shaderCode(shader: ShaderInfo, params: ShaderParams): string {
  if (shader.fragment !== undefined) return customShaderCode(shader, params)
  const props = shader.params
    .filter((param) => params[param.name] !== undefined)
    .map((param) => {
      const value = params[param.name]
      return typeof value === 'string'
        ? `${param.name}=${JSON.stringify(value)}`
        : `${param.name}={${JSON.stringify(value)}}`
    })
  return [
    `import { ${shader.component} } from '@paper-design/shaders-react'`,
    '',
    `<${shader.component}${props.map((prop) => `\n  ${prop}`).join('')}\n  style={{ position: 'absolute', inset: 0 }}\n/>`,
  ].join('\n')
}

/** An agent-written shader as code: its GLSL and Paper's ShaderMount component, with each parameter as the
 *  uniform it sets (colours through Paper's own reader, as the frame's loader does). */
function customShaderCode(shader: ShaderInfo, params: ShaderParams): string {
  const resolved = resolvedParams(shader, params)
  const uniforms: string[] = []
  let speed = 0
  let frame = 0
  for (const param of shader.params) {
    const value = resolved[param.name]
    if (value === undefined) continue
    const uniform = `u_${param.name}`
    if (param.name === 'speed') speed = Number(value)
    else if (param.name === 'frame') frame = Number(value)
    else if (param.name === 'fit') uniforms.push(`u_fit: ShaderFitOptions[${JSON.stringify(value)}]`)
    else if (param.type === 'color') uniforms.push(`${uniform}: getShaderColorFromString(${JSON.stringify(value)})`)
    else if (param.type === 'colors' && Array.isArray(value)) {
      uniforms.push(`${uniform}: ${JSON.stringify(value)}.map(getShaderColorFromString)`)
      uniforms.push(`${uniform}Count: ${value.length}`)
    } else if (param.type === 'enum') uniforms.push(`${uniform}: ${Math.max(0, param.options.indexOf(String(value)))}`)
    else uniforms.push(`${uniform}: ${JSON.stringify(value)}`)
  }
  const tokens = JSON.stringify(resolved).includes('var(')
    ? ['', "// var(--token) colours are the canvas's tokens: put in their values"]
    : []
  return [
    `import { ShaderFitOptions, getShaderColorFromString } from '@paper-design/shaders'`,
    `import { ShaderMount } from '@paper-design/shaders-react'`,
    ...tokens,
    '',
    `const fragmentShader = ${JSON.stringify(shader.fragment ?? '')}`,
    '',
    `<ShaderMount`,
    `  fragmentShader={fragmentShader}`,
    `  uniforms={{${uniforms.map((u) => `\n    ${u},`).join('')}\n  }}`,
    `  speed={${speed}}`,
    `  frame={${frame}}`,
    `  style={{ position: 'absolute', inset: 0 }}`,
    `/>`,
  ].join('\n')
}

/** What a frame write should hear about its shaders: one that will not draw, and why. */
export function shaderNotes(html: string): string[] {
  const notes: string[] = []
  const own = frameShaders(html)
  for (const element of shaderElements(html)) {
    const where = `<${element.tag} ${DOOP_ATTR.shader}="${element.shader}">`
    const shader = own.find((s) => s.id === element.shader) ?? shaderById(element.shader)
    if (!shader) {
      notes.push(
        `${where}: there is no shader "${element.shader}" in the catalog or this frame; list_shaders lists them (a custom one from create_shader lives in the frames that use it: set_shader copies it in)`,
      )
      continue
    }
    if (!SHADER_HOST_TAGS.includes(element.tag)) {
      notes.push(`${where}: a shader fills a box element (${SHADER_HOST_TAGS.join(', ')}), so it is not drawn`)
    }
    const params = parseShaderParams(element.paramsText)
    if (!params) {
      notes.push(`${where}: ${DOOP_ATTR.shaderParams} is not a JSON object, so the defaults are drawn`)
      continue
    }
    const { errors } = checkShaderParams(shader, params)
    if (errors.length) notes.push(`${where}: ${errors.join('; ')}`)
    if (shader.image === 'required' && !params.image) {
      notes.push(`${where}: ${shader.name} filters a picture: set its image parameter`)
    }
    if (notes.length >= 8) break
  }
  return notes.length ? [`SHADERS: ${notes.join(' | ')}`] : []
}

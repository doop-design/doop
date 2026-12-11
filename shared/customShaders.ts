import { DOOP_ATTR } from './doopAttrs.ts'
import type { ShaderInfo, ShaderParam, ShaderParams } from './shaders.ts'

/**
 * Agent-written shaders (.context/specs/shaders.md, "Custom shaders"): a fragment shader an agent wrote, carried
 * by the frame that uses it as `<script type="x-shader/x-fragment" data-doop-shader-def="<id>"
 * data-doop-shader-meta='<json>'>GLSL</script>` in its head, and drawn by the same loader and the same library
 * mount as the catalog's shaders. This module reads one into a ShaderInfo, so the catalog's checks, defaults and
 * the editor's controls work on it unchanged, and turns its parameters into the uniforms the GLSL declares. It
 * imports no catalog: the frame's loader bundles it.
 */

/** The script type a definition carries: a browser runs no script of it. */
export const CUSTOM_SHADER_TYPE = 'x-shader/x-fragment'
/** The longest GLSL a definition may hold. */
export const MAX_SHADER_SOURCE = 16_000
export const MAX_CUSTOM_PARAMS = 16
/** The most colours a `colors` parameter may hold: its uniform is a vec4 array of this many at most. */
export const MAX_SHADER_COLORS = 10

/** One shader element of a document as the frame's loader reports it (`doopShaders.report()`): the server's
 *  compile check reads it (server/shaderCheck.ts). */
export interface ShaderReport {
  shader: string
  ok: boolean
  error?: string
  notes: string[]
}

/** What a custom shader's meta attribute holds. */
export interface ShaderMeta {
  name: string
  description: string
  /** draws from u_time, so it animates unless its speed is 0 */
  moves: boolean
  params: ShaderParam[]
}

/** The motion and sizing every shader takes, as Paper's catalog defines them; Paper's vertex shader
 *  reads the sizing ones (u_fit, u_scale, …) and hands the fragment shader its UVs from them. */
const STANDARD_PARAMS: readonly ShaderParam[] = [
  {
    name: 'speed',
    description: 'How fast the animation runs; 0 stops it, 1 is real time',
    type: 'number',
    default: 1,
    range: [0, 5],
  },
  {
    name: 'frame',
    description: 'Starting point of the animation in milliseconds; with speed 0 it fixes the picture',
    type: 'number',
    default: 0,
  },
  {
    name: 'scale',
    description: 'Overall zoom level of the graphics',
    type: 'number',
    default: 1,
    min: 0,
    range: [0.01, 10],
  },
  {
    name: 'rotation',
    description: 'Overall rotation angle of the graphics',
    type: 'number',
    default: 0,
    range: [-360, 360],
  },
  {
    name: 'offsetX',
    description: 'Horizontal offset of the graphics center',
    type: 'number',
    default: 0,
    range: [-1, 1],
  },
  {
    name: 'offsetY',
    description: 'Vertical offset of the graphics center',
    type: 'number',
    default: 0,
    range: [-1, 1],
  },
  {
    name: 'fit',
    description: 'How to fit the rendered shader into the canvas dimensions',
    type: 'enum',
    options: ['contain', 'cover', 'none'],
    default: 'contain',
  },
  {
    name: 'worldWidth',
    description: 'Virtual graphic width before scaling to fit the canvas',
    type: 'number',
    default: 0,
  },
  {
    name: 'worldHeight',
    description: 'Virtual graphic height before scaling to fit the canvas',
    type: 'number',
    default: 0,
  },
  {
    name: 'originX',
    description: 'Reference point for positioning world width in the canvas',
    type: 'number',
    default: 0.5,
    min: 0,
    max: 1,
  },
  {
    name: 'originY',
    description: 'Reference point for positioning world height in the canvas',
    type: 'number',
    default: 0.5,
    min: 0,
    max: 1,
  },
]

const STANDARD_NAMES = new Set(STANDARD_PARAMS.map((param) => param.name))
/** Names a parameter may not take: the standard ones, and those whose uniform Paper's mount sets itself. */
export const RESERVED_PARAM_NAMES: ReadonlySet<string> = new Set([
  ...STANDARD_NAMES,
  'time',
  'resolution',
  'pixelRatio',
  'imageAspectRatio',
  'image',
])
const FIT_INDEX: Record<string, number> = { none: 0, contain: 1, cover: 2 }

/** The uniform a parameter sets: `u_` and its name, as the library names its own. */
export const uniformName = (param: string) => `u_${param}`
/** The count beside a `colors` parameter's array, as Paper's `u_colorsCount`. */
export const countUniform = (param: string) => `u_${param}Count`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** A parameter of a stored meta as it can be drawn, or null: what a person edited by hand is read leniently, and
 *  set_shader checks the values against it. */
function storedParam(value: unknown): ShaderParam | null {
  if (!isRecord(value) || typeof value.name !== 'string' || RESERVED_PARAM_NAMES.has(value.name)) return null
  const name = value.name
  const description = typeof value.description === 'string' ? value.description : ''
  const num = (key: string) =>
    typeof value[key] === 'number' && Number.isFinite(value[key]) ? (value[key] as number) : undefined
  switch (value.type) {
    case 'number': {
      const range = Array.isArray(value.range) && value.range.length === 2 ? value.range : undefined
      return {
        name,
        description,
        type: 'number',
        default: num('default') ?? 0,
        ...(num('min') !== undefined ? { min: num('min') } : {}),
        ...(num('max') !== undefined ? { max: num('max') } : {}),
        ...(num('step') !== undefined ? { step: num('step') } : {}),
        ...(range && range.every((n) => typeof n === 'number') ? { range: range as [number, number] } : {}),
      }
    }
    case 'color':
      return {
        name,
        description,
        type: 'color',
        default: typeof value.default === 'string' ? value.default : '#000000',
      }
    case 'colors': {
      const colors = Array.isArray(value.default) ? value.default.filter((c): c is string => typeof c === 'string') : []
      const max = Math.min(MAX_SHADER_COLORS, Math.max(1, num('max') ?? colors.length))
      return { name, description, type: 'colors', default: colors.length ? colors.slice(0, max) : ['#000000'], max }
    }
    case 'enum': {
      const options = Array.isArray(value.options)
        ? value.options.filter((o): o is string => typeof o === 'string')
        : []
      if (!options.length) return null
      const fallback = options[0]!
      return {
        name,
        description,
        type: 'enum',
        options,
        default: typeof value.default === 'string' && options.includes(value.default) ? value.default : fallback,
      }
    }
    case 'boolean':
      return { name, description, type: 'boolean', default: value.default === true }
    default:
      return null
  }
}

/** A meta attribute's text as a meta, or null when it is not one. */
export function parseShaderMeta(text: string | null | undefined): ShaderMeta | null {
  if (!text) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  const params = (Array.isArray(parsed.params) ? parsed.params : [])
    .slice(0, MAX_CUSTOM_PARAMS)
    .map(storedParam)
    .filter((param): param is ShaderParam => param !== null)
  const seen = new Set<string>()
  return {
    name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : '',
    description: typeof parsed.description === 'string' ? parsed.description : '',
    moves: parsed.moves !== false,
    params: params.filter((param) => !seen.has(param.name) && seen.add(param.name)),
  }
}

/** A custom shader as the catalog describes its own: its parameters, then the standard ones, its GLSL beside. */
export function customShaderInfo(id: string, meta: ShaderMeta, source: string): ShaderInfo {
  const standard = STANDARD_PARAMS.map((param) =>
    param.name === 'speed' && param.type === 'number' && !meta.moves ? { ...param, default: 0 } : param,
  )
  return {
    id,
    name: meta.name || id,
    component: 'ShaderMount',
    description: meta.description,
    moves: meta.moves,
    image: 'none',
    params: [...meta.params, ...standard],
    presets: [],
    /* GLSL wants #version first; the tag puts the source on lines of its own */
    fragment: source.trim(),
  }
}

type ColorOf = (color: string) => number[]

export interface CustomUniforms {
  uniforms: Record<string, number | boolean | number[] | number[][]>
  speed: number
  frame: number
}

/** The uniforms, speed and frame a custom shader draws with, from its resolved parameters (defaults filled in,
 *  colours already resolved to something `colorOf` reads). */
export function customUniforms(info: ShaderInfo, params: ShaderParams, colorOf: ColorOf): CustomUniforms {
  const uniforms: CustomUniforms['uniforms'] = {}
  let speed = 0
  let frame = 0
  for (const param of info.params) {
    const value = params[param.name] ?? ('default' in param ? param.default : undefined)
    if (value === undefined) continue
    if (param.name === 'speed' && typeof value === 'number') speed = value
    else if (param.name === 'frame' && typeof value === 'number') frame = value
    else if (param.name === 'fit' && typeof value === 'string') uniforms.u_fit = FIT_INDEX[value] ?? 1
    else if (param.type === 'number' && typeof value === 'number') uniforms[uniformName(param.name)] = value
    else if (param.type === 'enum' && typeof value === 'string')
      uniforms[uniformName(param.name)] = Math.max(0, param.options.indexOf(value))
    else if (param.type === 'boolean' && typeof value === 'boolean') uniforms[uniformName(param.name)] = value
    else if (param.type === 'color' && typeof value === 'string') uniforms[uniformName(param.name)] = colorOf(value)
    else if (param.type === 'colors' && Array.isArray(value)) {
      const colors = value.slice(0, param.max).map((color) => colorOf(String(color)))
      uniforms[uniformName(param.name)] = colors
      uniforms[countUniform(param.name)] = colors.length
    }
  }
  return { uniforms, speed, frame }
}

/** What a custom shader's tag says, as one start tag, its GLSL and its end tag. */
export function shaderDefTag(id: string, meta: ShaderMeta, source: string): string {
  const json = JSON.stringify({
    name: meta.name,
    description: meta.description,
    moves: meta.moves,
    params: meta.params,
  })
  const quoted = json.replace(/&/g, '&amp;').replace(/'/g, '&#39;')
  return `<script type="${CUSTOM_SHADER_TYPE}" ${DOOP_ATTR.shaderDef}="${id}" ${DOOP_ATTR.shaderMeta}='${quoted}'>\n${source.trim()}\n</script>`
}

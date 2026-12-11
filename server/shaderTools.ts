import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import {
  MAX_CUSTOM_PARAMS,
  MAX_SHADER_COLORS,
  MAX_SHADER_SOURCE,
  RESERVED_PARAM_NAMES,
  customShaderInfo,
  parseShaderMeta,
  shaderDefTag,
  type ShaderMeta,
} from '../shared/customShaders.ts'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import {
  PAPER_SHADERS_VERSION,
  SHADER_CATALOG,
  SHADER_HOST_TAGS,
  changedParams,
  checkShaderParams,
  findShader,
  frameShaders,
  parseShaderParams,
  presetNamed,
  resolvedParams,
  shaderById,
  shaderCode,
  shaderParamsText,
  type ShaderInfo,
  type ShaderParam,
  type ShaderParams,
} from '../shared/shaders.ts'
import { scriptsBlocked, shaderDefTags, withShaderDef } from '../shared/shaderMarkup.ts'
import type { Frame } from '../shared/types.ts'
import { elementIs } from './parse5Select.ts'

/**
 * The agents' side of shader fills (.context/specs/shaders.md): `list_shaders` reads the catalog,
 * `set_shader` writes one element's `data-doop-shader` and `data-doop-shader-params` into its start
 * tag by source offset, so nothing else in the frame is re-serialized. Pure: the shared handlers
 * (sharedToolHandlers.ts) read the frame and write the result through runCanvasWrite. `create_shader` defines an
 * agent's own GLSL (shared/customShaders.ts): checkShaderDef reads what it was given, server/shaderCheck.ts
 * compiles it, and the definition goes into the frames that use it.
 */

type Element = Tree.Element

/** The element a call names: its stamped id, or any CSS selector (the first match). */
export type ShaderTarget = { elementId: string } | { selector: string }

export interface ShaderChange {
  /** the shader's id, or null to take the shader off */
  shader: string | null
  preset?: string
  params?: Record<string, unknown>
  /** drop the element's current parameters first, rather than merging over them */
  replace?: boolean
  /** a custom shader's tag from another frame of the canvas, put in this frame's head when it has none */
  borrowed?: string
}

export type ShaderEdit =
  | { ok: true; html: string; shader: ShaderInfo | null; params: ShaderParams; changed: boolean }
  | { ok: false; error: string }

/** A custom shader of the canvas: its definition and the frames carrying it. */
export interface CanvasShader {
  info: ShaderInfo
  /** the definition as it stands in the first frame carrying it */
  tag: string
  frames: string[]
}

/** The custom shaders the canvas's frames define, by id, in the order first met. */
export function canvasShaders(frames: readonly Pick<Frame, 'id' | 'html'>[]): Map<string, CanvasShader> {
  const found = new Map<string, CanvasShader>()
  for (const frame of frames) {
    if (!frame.html?.includes(DOOP_ATTR.shaderDef)) continue
    const tags = shaderDefTags(frame.html)
    for (const info of frameShaders(frame.html)) {
      const known = found.get(info.id)
      if (known) {
        if (!known.frames.includes(frame.id)) known.frames.push(frame.id)
        continue
      }
      const def = tags.find((tag) => tag.id === info.id)
      if (!def) continue
      found.set(info.id, { info, tag: frame.html.slice(def.start, def.end), frames: [frame.id] })
    }
  }
  return found
}

/** A short line per shader, or one shader in full with its presets; the canvas's own custom shaders beside the
 *  catalog's. */
export function listShaders(
  id?: string,
  custom: Map<string, CanvasShader> = new Map(),
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  if (id) {
    const own = custom.get(id.trim())
    if (own) {
      return {
        ok: true,
        data: {
          ...own.info,
          custom: true,
          frames: own.frames,
          defaults: resolvedParams(own.info),
          code: shaderCode(own.info, {}),
        },
      }
    }
    const shader = shaderById(id.trim())
    if (!shader) return { ok: false, error: unknownShader(id) }
    return {
      ok: true,
      data: {
        version: PAPER_SHADERS_VERSION,
        ...shader,
        defaults: resolvedParams(shader),
        code: shaderCode(shader, {}),
      },
    }
  }
  return {
    ok: true,
    data: {
      version: PAPER_SHADERS_VERSION,
      hosts: SHADER_HOST_TAGS,
      shaders: SHADER_CATALOG.map((shader) => ({
        id: shader.id,
        name: shader.name,
        description: shader.description,
        moves: shader.moves,
        image: shader.image,
        params: shader.params.map((param) => param.name),
        presets: shader.presets.map((preset) => preset.name),
      })),
      custom: [...custom.values()].map(({ info, frames }) => ({
        id: info.id,
        name: info.name,
        description: info.description,
        moves: info.moves,
        params: info.params.map((param) => param.name),
        frames,
      })),
      note: 'Call list_shaders with shader for one shader in full: every parameter with its type, default and limits, and its presets. custom lists the shaders agents wrote for this canvas with create_shader; when nothing here suits, write one (get_guide topic "shaders").',
    },
  }
}

function unknownShader(id: string): string {
  return `no shader "${id}" in the catalog or on this canvas; list_shaders names them (e.g. ${SHADER_CATALOG.slice(0, 4)
    .map((s) => s.id)
    .join(', ')}), and create_shader writes a new one`
}

const attrOf = (el: Element, name: string) => el.attrs.find((a) => a.name === name)?.value

const isElement = (node: Tree.ChildNode): node is Element => 'tagName' in node

/** Every element in document order, without recursion: frame HTML may nest deeper than the stack. */
function* elements(doc: Tree.Document): Generator<Element> {
  const stack: Element[] = doc.childNodes.filter(isElement).reverse()
  for (let next = stack.pop(); next; next = stack.pop()) {
    yield next
    const children = next.tagName === 'template' ? [] : next.childNodes.filter(isElement)
    for (const child of children.reverse()) stack.push(child)
  }
}

function find(doc: Tree.Document, target: ShaderTarget): Element | undefined {
  for (const el of elements(doc)) {
    if ('elementId' in target ? attrOf(el, DOOP_ATTR.id) === target.elementId : elementIs(el, target.selector)) {
      return el
    }
  }
  return undefined
}

/** The component instance the element sits in (itself included), unless it is part of a main. */
function instanceAround(el: Element): Element | undefined {
  for (let node: Tree.ParentNode | null = el; node && 'tagName' in node; node = node.parentNode) {
    if (attrOf(node, DOOP_ATTR.component) !== undefined) return undefined
    if (attrOf(node, DOOP_ATTR.instance) !== undefined) return node
  }
  return undefined
}

/** A JSON value in a single-quoted attribute: only `&` and `'` need escaping there. */
const singleQuoted = (text: string) => `'${text.replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'`

const escapeDouble = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** The parameters the element will hold: a preset starts over from it, otherwise the element's own (for the same
 *  shader, unless `replace`), then the given ones on top. Only what differs from the shader's default is kept. */
function nextParams(shader: ShaderInfo, current: ShaderParams | null, change: ShaderChange, given: ShaderParams) {
  const preset = change.preset ? presetNamed(shader, change.preset) : undefined
  const base = preset ? preset.params : change.replace ? {} : (current ?? {})
  return changedParams(shader, { ...base, ...given })
}

/** Sets, changes or removes the shader on one element of a frame's HTML. */
export function editShader(original: string, target: ShaderTarget, change: ShaderChange): ShaderEdit {
  /* a custom shader another frame carries comes into this one's head first, so every offset below is the new html's */
  const wanted = change.shader?.trim()
  const html =
    wanted && change.borrowed && !findShader(wanted, original)
      ? withShaderDef(original, wanted, change.borrowed)
      : original
  const doc = parse(html, { sourceCodeLocationInfo: true })
  const el = find(doc, target)
  if (!el) {
    return {
      ok: false,
      error:
        'elementId' in target
          ? `no element with data-doop-id="${target.elementId}" in the frame; get_frame shows the ids`
          : `no element in the frame matches ${JSON.stringify(target.selector)}`,
    }
  }
  const tag = el.tagName.toLowerCase()
  const startTag = el.sourceCodeLocation?.startTag
  if (!startTag) return { ok: false, error: `the frame's <${tag}> has no tag of its own to hold a shader` }
  const instance = instanceAround(el)
  if (instance) {
    return {
      ok: false,
      error: `the element is inside an instance of a component (${attrOf(instance, DOOP_ATTR.instance)}): set the shader on the component's main with update_component, so every instance gets it`,
    }
  }

  const currentId = attrOf(el, DOOP_ATTR.shader)
  const shader = change.shader === null ? null : (findShader(change.shader.trim(), html) ?? null)
  if (change.shader !== null && !shader) return { ok: false, error: unknownShader(change.shader) }

  let params: ShaderParams = {}
  if (shader) {
    if (!SHADER_HOST_TAGS.includes(tag)) {
      return {
        ok: false,
        error: `a shader fills a box: put it on a ${SHADER_HOST_TAGS.join(', ')} element, not <${tag}> (wrap the content in a div)`,
      }
    }
    if (change.preset && !presetNamed(shader, change.preset)) {
      return {
        ok: false,
        error: `${shader.name} has no preset "${change.preset}" (it has ${shader.presets.map((p) => p.name).join(', ')})`,
      }
    }
    if (scriptsBlocked(html)) {
      return {
        ok: false,
        error:
          'the frame is a snapshot of a website or an app, whose content policy runs no scripts, so a shader cannot draw in it: put the shader on a frame you made',
      }
    }
    const checked = checkShaderParams(shader, change.params)
    if (checked.errors.length) return { ok: false, error: checked.errors.join('; ') }
    const current = currentId === shader.id ? parseShaderParams(attrOf(el, DOOP_ATTR.shaderParams)) : null
    params = nextParams(shader, current, change, checked.params)
    /* what the element already held is checked too: a value written by hand may not draw */
    const merged = checkShaderParams(shader, params)
    if (merged.errors.length) {
      return {
        ok: false,
        error: `the element's shader parameters do not draw: ${merged.errors.join('; ')} (pass replace: true to start from the defaults)`,
      }
    }
    if (shader.image === 'required' && (typeof params.image !== 'string' || !params.image.trim())) {
      return {
        ok: false,
        error: `${shader.name} draws from a picture: pass params.image, a URL from upload_asset or search_images`,
      }
    }
  }

  /* the attributes go where they were, or at the end of the start tag; the old ones go */
  const locations = el.sourceCodeLocation?.attrs ?? {}
  const removals = [DOOP_ATTR.shader, DOOP_ATTR.shaderParams]
    .map((name) => locations[name])
    .filter((loc): loc is NonNullable<typeof loc> => loc !== undefined)
    .map((loc) => {
      let start = loc.startOffset
      while (start > startTag.startOffset && /\s/.test(html[start - 1]!)) start--
      return { start, end: loc.endOffset }
    })
  let insertAt = startTag.endOffset - 1
  /* before a self-closing slash, not the last slash of an unquoted value (data-x=/images/) */
  const lastAttrEnd = Math.max(startTag.startOffset, ...Object.values(locations).map((loc) => loc.endOffset))
  if (html[insertAt - 1] === '/' && lastAttrEnd < insertAt) insertAt--
  const added = shader
    ? ` ${DOOP_ATTR.shader}="${escapeDouble(shader.id)}"` +
      (Object.keys(params).length ? ` ${DOOP_ATTR.shaderParams}=${singleQuoted(shaderParamsText(shader, params))}` : '')
    : ''
  const edits = [...removals.map((r) => ({ ...r, text: '' })), { start: insertAt, end: insertAt, text: added }].sort(
    (a, b) => b.start - a.start,
  )
  let out = html
  for (const edit of edits) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
  return { ok: true, html: out, shader, params, changed: out !== original }
}

/** What set_shader answers about the element as it now is. */
export function shaderAnswer(shader: ShaderInfo | null, params: ShaderParams): Record<string, unknown> {
  if (!shader) return { shader: null }
  return {
    shader: shader.id,
    name: shader.name,
    params,
    moves: shader.moves && resolvedParams(shader, params).speed !== 0,
    code: shaderCode(shader, params),
    ...(shader.fragment !== undefined ? { custom: true } : {}),
    note: "The element keeps its own background under the shader: it shows before the shader draws and where WebGL is off. Check it with a screenshot. The shader's parameters are Paper's, so code works as it is in a React app with @paper-design/shaders-react.",
  }
}

/* ---- custom shaders ---- */

/** What create_shader is given, before it is checked. */
export interface ShaderDefInput {
  id: string
  name: string
  description?: string
  glsl: string
  params?: unknown[]
  moves?: boolean
}

export type CheckedDef =
  { ok: true; id: string; meta: ShaderMeta; source: string; tag: string } | { ok: false; error: string }

const DEF_ID = /^[a-z][a-z0-9-]{1,39}$/
const PARAM_NAME = /^[a-zA-Z][a-zA-Z0-9]{0,31}$/
const PARAM_TYPES = ['number', 'color', 'colors', 'enum', 'boolean']

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** A number parameter as given; its default is checked against it afterwards. */
function numberParam(
  name: string,
  description: string,
  p: Record<string, unknown>,
  errors: string[],
): ShaderParam | null {
  for (const key of ['default', 'min', 'max', 'step']) {
    if (p[key] !== undefined && !isFiniteNumber(p[key])) errors.push(`${name}: ${key} must be a number`)
  }
  if (!isFiniteNumber(p.default)) {
    errors.push(`${name}: a number parameter needs a default number`)
    return null
  }
  const range = Array.isArray(p.range) ? (p.range as unknown[]) : undefined
  const [low, high] = range ?? []
  const goodRange = range?.length === 2 && isFiniteNumber(low) && isFiniteNumber(high) && low < high
  if (range && !goodRange) errors.push(`${name}: range is [low, high] with low below high`)
  if (isFiniteNumber(p.min) && isFiniteNumber(p.max) && p.min > p.max) errors.push(`${name}: min is above max`)
  return {
    name,
    description,
    type: 'number',
    default: p.default,
    ...(isFiniteNumber(p.min) ? { min: p.min } : {}),
    ...(isFiniteNumber(p.max) ? { max: p.max } : {}),
    ...(isFiniteNumber(p.step) ? { step: p.step } : {}),
    ...(goodRange ? { range: range as [number, number] } : {}),
  }
}

/** One parameter as given, checked for shape: its default is checked against it afterwards. */
function givenParam(raw: unknown, index: number, errors: string[]): ShaderParam | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push(`params[${index}] must be an object with name, type and default`)
    return null
  }
  const p = raw as Record<string, unknown>
  const name = typeof p.name === 'string' ? p.name.trim() : ''
  if (!PARAM_NAME.test(name)) {
    errors.push(`params[${index}].name must be a camelCase identifier (letters and digits), e.g. "colorBack"`)
    return null
  }
  if (RESERVED_PARAM_NAMES.has(name)) {
    errors.push(
      `${name}: every shader takes it already (speed, frame, fit, scale, rotation, offsets, origins, world size) or the library sets its uniform; pick another name`,
    )
    return null
  }
  if (typeof p.type !== 'string' || !PARAM_TYPES.includes(p.type)) {
    errors.push(`${name}: type must be one of ${PARAM_TYPES.join(', ')}`)
    return null
  }
  const description = typeof p.description === 'string' ? p.description.trim().slice(0, 200) : ''
  switch (p.type) {
    case 'number':
      return numberParam(name, description, p, errors)
    case 'color':
      return { name, description, type: 'color', default: typeof p.default === 'string' ? p.default.trim() : '' }
    case 'colors': {
      const max = p.max
      if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > MAX_SHADER_COLORS) {
        errors.push(
          `${name}: a colors parameter needs max, a whole number from 1 to ${MAX_SHADER_COLORS} (its uniform is vec4 u_${name}[max], with float u_${name}Count)`,
        )
        return null
      }
      return {
        name,
        description,
        type: 'colors',
        default: (Array.isArray(p.default) ? p.default : []) as string[],
        max,
      }
    }
    case 'enum': {
      const options = Array.isArray(p.options) ? p.options : []
      if (!options.length || options.length > 16 || !options.every((o) => typeof o === 'string' && o.trim())) {
        errors.push(
          `${name}: an enum parameter needs options, 1 to 16 names (its uniform is a float: the option's index)`,
        )
        return null
      }
      if (new Set(options).size !== options.length) errors.push(`${name}: options repeat`)
      return {
        name,
        description,
        type: 'enum',
        options: options as string[],
        default: typeof p.default === 'string' ? p.default : String(options[0]),
      }
    }
    default:
      if (typeof p.default !== 'boolean') errors.push(`${name}: a boolean parameter needs default true or false`)
      return { name, description, type: 'boolean', default: p.default === true }
  }
}

/** create_shader's input checked for everything but compiling: id, name, the GLSL's shape and each parameter and
 *  its default. Compiling is server/shaderCheck.ts. */
export function checkShaderDef(input: ShaderDefInput): CheckedDef {
  const errors: string[] = []
  const id = input.id.trim()
  if (!DEF_ID.test(id))
    errors.push('id must be kebab-case, 2 to 40 characters, starting with a letter (e.g. "aurora-bands")')
  else if (shaderById(id)) errors.push(`"${id}" is one of the catalog's shaders: pick another id`)
  const name = input.name.trim()
  if (!name) errors.push('name must not be empty')
  const source = input.glsl.replace(/\r\n?/g, '\n').trim()
  if (source.length > MAX_SHADER_SOURCE)
    errors.push(`glsl is ${source.length} characters; the most is ${MAX_SHADER_SOURCE}`)
  if (!/^#version 300 es\b/.test(source)) errors.push('glsl must start with "#version 300 es" (WebGL2, GLSL ES 3.00)')
  if (!/\bvoid\s+main\s*\(/.test(source)) errors.push('glsl has no void main()')
  if (/<\/script|<!--/i.test(source)) errors.push('glsl may not hold "</script" or "<!--": it is kept in a script tag')
  const raw = input.params ?? []
  if (raw.length > MAX_CUSTOM_PARAMS) errors.push(`at most ${MAX_CUSTOM_PARAMS} parameters`)
  const params: ShaderParam[] = []
  const names = new Set<string>()
  raw.slice(0, MAX_CUSTOM_PARAMS).forEach((item, index) => {
    const param = givenParam(item, index, errors)
    if (!param) return
    if (names.has(param.name)) errors.push(`${param.name}: named twice`)
    names.add(param.name)
    params.push(param)
  })
  if (errors.length) return { ok: false, error: errors.join('; ') }
  const meta: ShaderMeta = {
    name: name.slice(0, 60),
    description: (input.description ?? '').trim().slice(0, 400),
    moves: input.moves ?? /\bu_time\b/.test(source),
    params,
  }
  /* every default as a value of its own parameter, checked as set_shader checks a value */
  const info = customShaderInfo(id, meta, source)
  const defaults = Object.fromEntries(
    params.map((param) => [param.name, 'default' in param ? param.default : undefined]),
  )
  const checked = checkShaderParams(info, defaults)
  if (checked.errors.length) return { ok: false, error: `defaults: ${checked.errors.join('; ')}` }
  const tag = shaderDefTag(id, meta, source)
  /* what the tag holds must read back as given: the frame's loader reads it, not this */
  const back = parseShaderMeta(shaderDefTags(`<head>${tag}</head>`)[0]?.meta)
  if (!back || JSON.stringify(back.params) !== JSON.stringify(params)) {
    return { ok: false, error: 'the definition did not read back as given' }
  }
  return { ok: true, id, meta, source, tag }
}

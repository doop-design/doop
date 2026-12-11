import { CUSTOM_SHADER_TYPE } from './customShaders.ts'
import { DOOP_ATTR } from './doopAttrs.ts'
import { placeInHead } from './htmlSlots.ts'
import { htmlTokens } from './htmlTokens.ts'

/**
 * Shader fills in a frame's source, read as text (.context/specs/shaders.md): which elements name a shader, and
 * the script tag that draws them, kept in the head by withShaderScript. Apart from shaders.ts so the editor's save
 * path takes it without the catalog.
 */

/** The script that draws a frame's shaders; withShaderScript keeps it in the head of a frame that has any. */
export const SHADER_SCRIPT_URL = '/shaders/doop-shaders.js'
const SCRIPT_TAG = `<script ${DOOP_ATTR.shaders} defer src="${SHADER_SCRIPT_URL}"></script>`

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0' }

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ref: string) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[ref.toLowerCase()] ?? whole
  })
}

/** A start tag's attributes, read as the tokenizer reads them: names lowercased, values decoded. */
function tagAttributes(tag: string): Map<string, string> {
  const attrs = new Map<string, string>()
  let at = tag.search(/[\s/>]/)
  if (at < 0) return attrs
  const read = /[\s/]*([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y
  for (;;) {
    read.lastIndex = at
    const match = read.exec(tag)
    if (!match) break
    at = read.lastIndex
    const name = match[1]!.toLowerCase()
    if (!attrs.has(name)) attrs.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ''))
  }
  return attrs
}

export interface ShaderElement {
  tag: string
  shader: string
  /** the attribute's text, undecoded JSON */
  paramsText: string | null
  /** the start tag's place in the HTML */
  start: number
  end: number
}

/** Every element of the HTML that names a shader, read past comments, scripts and attribute values. */
export function shaderElements(html: string): ShaderElement[] {
  if (!html.includes(DOOP_ATTR.shader)) return []
  const found: ShaderElement[] = []
  for (const token of htmlTokens(html)) {
    if (token.kind !== 'tag' || token.closing) continue
    const text = html.slice(token.start, token.end)
    if (!text.includes(DOOP_ATTR.shader)) continue
    const attrs = tagAttributes(text)
    const shader = attrs.get(DOOP_ATTR.shader)
    if (shader === undefined || token.name === 'script') continue
    found.push({
      tag: token.name,
      shader: shader.trim(),
      paramsText: attrs.get(DOOP_ATTR.shaderParams) ?? null,
      start: token.start,
      end: token.end,
    })
  }
  return found
}

/** Where the shader script tag is, if the HTML has one. */
function scriptTag(html: string): { start: number; end: number } | null {
  if (!html.includes(DOOP_ATTR.shaders)) return null
  const tokens = htmlTokens(html)
  for (const token of tokens) {
    if (token.kind !== 'tag' || token.closing || token.name !== 'script') continue
    if (!tagAttributes(html.slice(token.start, token.end)).has(DOOP_ATTR.shaders)) continue
    const close = /<\/script\s*>/iy
    const after = html.indexOf('</', token.end)
    close.lastIndex = after
    const end = after >= 0 && close.exec(html) ? close.lastIndex : token.end
    return { start: token.start, end }
  }
  return null
}

/** A frame whose own content policy runs no scripts (a snapshot of a website or an app): no shader can draw there.
 *  Read from its meta tags as the tokenizer finds them, so a comment or a policy that leaves scripts alone does not
 *  count. */
export function scriptsBlocked(html: string): boolean {
  if (!/content-security-policy/i.test(html)) return false
  for (const token of htmlTokens(html)) {
    if (token.kind !== 'tag' || token.closing || token.name !== 'meta') continue
    const attrs = tagAttributes(html.slice(token.start, token.end))
    if (attrs.get('http-equiv')?.toLowerCase() !== 'content-security-policy') continue
    const directives = new Map(
      (attrs.get('content') ?? '')
        .split(';')
        .map((part) => part.trim().split(/\s+/))
        .filter((words) => words[0])
        .map((words) => [words[0]!.toLowerCase(), words.slice(1).join(' ')]),
    )
    const scripts = directives.get('script-src') ?? directives.get('default-src')
    if (scripts !== undefined && scripts.trim() === "'none'") return true
  }
  return false
}

/** An agent-written shader in the head: `<script type="x-shader/x-fragment" data-doop-shader-def>` (customShaders.ts). */
export interface ShaderDefTag {
  id: string
  /** the meta attribute's text, decoded */
  meta: string | null
  /** the GLSL between the tags */
  source: string
  /** the whole element's place in the HTML, tags included */
  start: number
  end: number
}

/** Every custom shader definition in the HTML, as the tokenizer finds them (a comment or another script's text is
 *  not one). A tag of another type, which a browser would run, is never one. */
export function shaderDefTags(html: string): ShaderDefTag[] {
  if (!html.includes(DOOP_ATTR.shaderDef)) return []
  const found: ShaderDefTag[] = []
  const tokens = [...htmlTokens(html)]
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    if (token.kind !== 'tag' || token.closing || token.name !== 'script') continue
    const attrs = tagAttributes(html.slice(token.start, token.end))
    const id = attrs.get(DOOP_ATTR.shaderDef)
    if (id === undefined || attrs.get('type')?.trim().toLowerCase() !== CUSTOM_SHADER_TYPE) continue
    const body = tokens[i + 1]?.kind === 'text' ? tokens[i + 1]! : null
    const close = tokens[body ? i + 2 : i + 1]
    if (!close || close.kind !== 'tag' || !close.closing || close.name !== 'script') continue
    found.push({
      id: id.trim(),
      meta: attrs.get(DOOP_ATTR.shaderMeta) ?? null,
      source: body ? html.slice(body.start, body.end) : '',
      start: token.start,
      end: close.end,
    })
  }
  return found
}

/** The HTML with `tag` as its definition of `id`: in place of the one it has, else at the end of the head. */
export function withShaderDef(html: string, id: string, tag: string): string {
  const existing = shaderDefTags(html).filter((def) => def.id === id)
  if (!existing.length) return placeInHead(html, tag, 'end')
  let out = html
  for (const [index, def] of [...existing.entries()].reverse()) {
    out = out.slice(0, def.start) + (index === 0 ? tag : '') + out.slice(def.end)
  }
  return out
}

/**
 * The HTML without the tags Doop keeps there for its shaders: the loader's script tag, when it is exactly the one
 * withShaderScript writes (the attribute, Doop's own URL, nothing inside), and the custom shader definitions, a
 * type no browser runs. What a check for the document's own scripts reads, since neither touches the light DOM.
 * Any other script, one dressed as the loader included, stays.
 */
export function withoutShaderScript(html: string): string {
  let out = html
  for (const def of shaderDefTags(html).reverse()) out = out.slice(0, def.start) + out.slice(def.end)
  const found = scriptTag(out)
  if (!found) return out
  const text = out.slice(found.start, found.end)
  const open = text.indexOf('>') + 1
  const attrs = tagAttributes(text.slice(0, open))
  const body = text.slice(open).replace(/<\/script\s*>$/i, '')
  if (attrs.get('src') !== SHADER_SCRIPT_URL || body.trim() !== '') return out
  /* a <base> could send that path to another origin */
  for (const token of htmlTokens(out)) if (token.kind === 'tag' && !token.closing && token.name === 'base') return out
  return out.slice(0, found.start) + out.slice(found.end)
}

/**
 * The HTML with the shader script in its head while it has a shader, and without it once none is
 * left, as withWebFontLinks keeps the hosted fonts' link. Returns the input string itself when
 * nothing changes.
 */
export function withShaderScript(html: string): string {
  const wanted = shaderElements(html).length > 0
  const existing = scriptTag(html)
  if (wanted && !existing) return placeInHead(html, SCRIPT_TAG, 'end')
  if (!wanted && existing) return html.slice(0, existing.start) + html.slice(existing.end)
  return html
}

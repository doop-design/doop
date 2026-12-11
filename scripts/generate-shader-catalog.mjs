import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PAPER_SHADERS, presetsExport, reactStandIn, shaderId } from './paperShaders.mjs'

/*
 * Writes shared/shaderCatalog.ts (.context/specs/shaders.md): every Paper shader's name, description, parameters
 * and presets, from Paper's own parameter definitions (docs/src/shader-defs in paper-design/shaders, which the npm
 * packages do not carry) at the commit that published the pinned version, and the presets of the installed
 * @paper-design/shaders-react. Run it after bumping the packages; shaderCatalog.test.ts fails until then.
 *
 *   node scripts/generate-shader-catalog.mjs
 *
 * Needs `gh` signed in (it reads the definitions through the GitHub API).
 */

const VERSION = '0.0.84'
/** "Publish 0.0.84 (Spiral preset adjustment)" in paper-design/shaders */
const COMMIT = '0b37965274993bdc37217cdb70bbbed6360a3b40'
const root = new URL('../', import.meta.url)

/** shaders whose image is optional though its definition does not say so: they draw a texture without one */
const IMAGE_OPTIONAL = new Set(['paper-texture', 'water'])

/** parameters every shader takes that a frame has no use for: the element's own CSS sizes it, the loader its density */
const LEFT_OUT = new Set(['width', 'height', 'minPixelRatio', 'maxPixelCount'])

function fetchDefs(dir) {
  const list = JSON.parse(
    execFileSync('gh', ['api', `repos/paper-design/shaders/contents/docs/src/shader-defs?ref=${COMMIT}`], {
      encoding: 'utf8',
    }),
  )
  return Promise.all(
    list
      .filter((entry) => entry.name.endsWith('.ts'))
      .map(async (entry) => {
        const content = execFileSync(
          'gh',
          ['api', `repos/paper-design/shaders/contents/${entry.path}?ref=${COMMIT}`, '--jq', '.content'],
          { encoding: 'utf8' },
        )
        await writeFile(join(dir, entry.name), Buffer.from(content, 'base64'))
      }),
  )
}

/** The definitions and presets, evaluated: Paper's def files bundled with the React package run without React. */
async function load(dir) {
  const entry = [
    `export { shaderDefs } from './shader-defs.ts'`,
    `export * as react from '@paper-design/shaders-react'`,
    `export * as core from '@paper-design/shaders'`,
  ].join('\n')
  await writeFile(join(dir, 'entry.ts'), entry)
  const outfile = join(dir, 'out.mjs')
  await build({
    entryPoints: [join(dir, 'entry.ts')],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    logLevel: 'error',
    nodePaths: [fileURLToPath(new URL('node_modules/', root))],
    plugins: [reactStandIn],
  })
  return import(pathToFileURL(outfile).href)
}

const round = (n) => (typeof n === 'number' ? Math.round(n * 1e6) / 1e6 : n)

/** One parameter as the catalog types it (shared/shaders.ts `ShaderParam`). */
function param(def, fallback, maxColors) {
  const value =
    def.defaultValue !== undefined && !(Array.isArray(def.defaultValue) && !def.defaultValue.length)
      ? def.defaultValue
      : fallback
  const base = { name: def.name, description: def.description.trim() }
  const options = Array.isArray(def.options) ? def.options.map((o) => (typeof o === 'string' ? o : o.name)) : null
  /* Paper's sizing takes `none` too (ShaderFit), which its own presets use though its controls list only two */
  if (def.name === 'fit' && options && !options.includes('none')) options.push('none')
  if (def.name === 'image') return { ...base, type: 'image' }
  if (def.isColor && def.type.includes('[]')) return { ...base, type: 'colors', max: maxColors, default: value ?? [] }
  if (def.isColor) return { ...base, type: 'color', default: value }
  if (def.type === 'boolean' || (options && options.join() === 'true,false')) {
    return { ...base, type: 'boolean', default: value === true || value === 'true' }
  }
  if (options || def.type === 'enum') return { ...base, type: 'enum', options: options ?? [], default: value }
  if (def.type.startsWith('number')) {
    const number = { ...base, type: 'number', default: round(value ?? 0) }
    if (def.min !== undefined) number.min = def.min
    if (def.max !== undefined) number.max = def.max
    if (def.step !== undefined) number.step = def.step
    if (def.recommendedRange) number.range = def.recommendedRange
    return number
  }
  throw new Error(`${def.name}: a parameter of type ${def.type} the catalog does not know`)
}

function catalog({ shaderDefs, react, core }) {
  return PAPER_SHADERS.map((component) => {
    const id = shaderId(component)
    const presets = react[presetsExport(component)]
    if (!presets?.length) throw new Error(`${component}: no presets in @paper-design/shaders-react`)
    const defaults = presets[0].params
    const meta = core[`${component[0].toLowerCase()}${component.slice(1)}Meta`]
    const def = shaderDefs.find((d) => d.name.replace(/\s+/g, '').toLowerCase() === component.toLowerCase())
    if (!def) throw new Error(`${component}: no definition in shader-defs at ${COMMIT}`)
    const colorsDescription = def.params.find((p) => p.isColor && p.type.includes('[]'))?.description ?? ''
    const maxColors = meta?.maxColorCount ?? Number(/up to (\d+)/i.exec(colorsDescription)?.[1] ?? 10)
    const params = def.params.filter((p) => !LEFT_OUT.has(p.name)).map((p) => param(p, defaults[p.name], maxColors))
    const names = new Set(params.map((p) => p.name))
    return {
      id,
      name: def.name,
      component,
      description: def.description.trim(),
      moves: names.has('speed'),
      image: !names.has('image')
        ? 'none'
        : IMAGE_OPTIONAL.has(id) || /optional|without/i.test(params.find((p) => p.name === 'image').description)
          ? 'optional'
          : 'required',
      params,
      presets: presets.map((preset) => ({
        name: preset.name,
        /* only what the preset sets apart from the default one, rounded */
        params: Object.fromEntries(
          Object.entries(preset.params)
            .filter(([key, value]) => names.has(key) && JSON.stringify(value) !== JSON.stringify(defaults[key]))
            .map(([key, value]) => [key, round(value)]),
        ),
      })),
    }
  })
}

const dir = await mkdtemp(join(tmpdir(), 'paper-shader-defs-'))
try {
  await fetchDefs(dir)
  const shaders = catalog(await load(dir))
  const installed = JSON.parse(
    await readFile(new URL('node_modules/@paper-design/shaders-react/package.json', root), 'utf8'),
  ).version
  if (installed !== VERSION) throw new Error(`@paper-design/shaders-react is ${installed}; this reads ${VERSION}`)
  const out = [
    '/* Generated by scripts/generate-shader-catalog.mjs from Paper Shaders ' + VERSION + ' (Apache-2.0,',
    ` https://github.com/paper-design/shaders, commit ${COMMIT}): every shader's parameters and presets as Paper`,
    ' defines them. Do not edit; run the script after bumping @paper-design/shaders. */',
    "import type { ShaderInfo } from './shaders.ts'",
    '',
    `export const PAPER_SHADERS_VERSION = '${VERSION}'`,
    '',
    `export const SHADER_CATALOG: readonly ShaderInfo[] = ${JSON.stringify(shaders, null, 2)}`,
    '',
  ].join('\n')
  const file = fileURLToPath(new URL('shared/shaderCatalog.ts', root))
  await writeFile(file, out)
  execFileSync(fileURLToPath(new URL('node_modules/.bin/prettier', root)), ['--write', '--log-level', 'warn', file])
  console.log(`Wrote shared/shaderCatalog.ts: ${shaders.length} shaders`)
} finally {
  await rm(dir, { recursive: true, force: true })
}

import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as react from '@paper-design/shaders-react'
import { buildShaders } from '../scripts/build-shaders.mjs'
import { PAPER_SHADERS, presetsExport } from '../scripts/paperShaders.mjs'
import { PAPER_SHADERS_VERSION, SHADER_CATALOG } from '../shared/shaders.ts'

/* the catalog is generated from Paper's definitions at a commit (scripts/generate-shader-catalog.mjs): it must
   still describe the package that is installed, or the editor offers what the loader cannot draw */

const exports = react as unknown as Record<string, unknown>

interface Preset {
  name: string
  params: Record<string, unknown>
}

describe('the shader catalog', () => {
  it('is of the installed version', async () => {
    const pkg = JSON.parse(await readFile('node_modules/@paper-design/shaders-react/package.json', 'utf8')) as {
      version: string
    }
    expect(PAPER_SHADERS_VERSION).toBe(pkg.version)
  })

  it('lists every shader the build bundles, each a component of the package', () => {
    expect(SHADER_CATALOG.map((shader) => shader.component)).toEqual(PAPER_SHADERS)
    for (const shader of SHADER_CATALOG)
      expect(typeof exports[shader.component], shader.component).not.toBe('undefined')
  })

  it("has the package's presets and its defaults", () => {
    for (const shader of SHADER_CATALOG) {
      const presets = exports[presetsExport(shader.component)] as Preset[]
      expect(shader.presets.map((p) => p.name)).toEqual(presets.map((p) => p.name))
      const defaults = presets[0]!.params
      for (const param of shader.params) {
        if (param.type === 'image') continue
        const actual = defaults[param.name]
        if (typeof param.default === 'number')
          expect(param.default, `${shader.id}.${param.name}`).toBeCloseTo(actual as number, 3)
        else expect(param.default, `${shader.id}.${param.name}`).toEqual(actual)
      }
    }
  })
})

describe('the shader build', () => {
  it('writes the loader and one script per shader', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'doop-shaders-'))
    try {
      await buildShaders(dir)
      const files = new Set(await readdir(dir))
      expect(files.has('doop-shaders.js')).toBe(true)
      for (const shader of SHADER_CATALOG) expect(files.has(`${shader.id}.js`), shader.id).toBe(true)
      /* every frame with a shader loads the loader: it stays small */
      expect((await stat(join(dir, 'doop-shaders.js'))).size).toBeLessThan(40_000)
      const mesh = await readFile(join(dir, 'mesh-gradient.js'), 'utf8')
      expect(mesh).toContain('__doopShaderModules')
      expect(mesh).toContain('Apache')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)
})

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildShaders } from '../scripts/build-shaders.mjs'
import { checkShaderInChrome } from '../server/shaderCheck.ts'
import { checkShaderDef } from '../server/shaderTools.ts'
import { findBrowserPath, renderFrame } from '../server/screenshot.ts'
import { withShaderDef, withShaderScript } from '../shared/shaderMarkup.ts'
import type { Frame } from '../shared/types.ts'
import { stubEnv, unstubAllEnvs } from './envStub.ts'

/* An agent's GLSL in the server's own Chrome, as create_shader checks it and as a render draws it: the built loader
   from /shaders/, Paper's mount and vertex shader, the compiler's own words when it fails. */

let server: http.Server
let dir = ''

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'doop-shader-check-'))
  await buildShaders(dir)
  server = http.createServer((req, res) => {
    const name = /^\/shaders\/([\w-]+\.js)$/.exec(new URL(req.url ?? '/', 'http://x').pathname)?.[1]
    if (!name) return void res.writeHead(404).end()
    readFile(join(dir, name)).then(
      (body) => res.writeHead(200, { 'content-type': 'text/javascript' }).end(body),
      () => res.writeHead(404).end(),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  stubEnv('BETTER_AUTH_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
}, 60_000)

afterAll(async () => {
  unstubAllEnvs()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  await rm(dir, { recursive: true, force: true })
})

/** A shader that paints its colour parameter, or with `body` swapped in, anything. */
const glsl = (body = 'fragColor = u_paint;') => `#version 300 es
precision mediump float;
uniform vec4 u_paint;
out vec4 fragColor;
void main() {
  ${body}
}`

const define = (source: string) => {
  const def = checkShaderDef({
    id: 'flat-paint',
    name: 'Flat paint',
    glsl: source,
    params: [{ name: 'paint', type: 'color', default: '#00ff00' }],
  })
  if (!def.ok) throw new Error(def.error)
  return def
}

const frame = (html = ''): Frame => ({
  id: 'custom',
  canvasId: 'shader-check',
  name: 'Custom',
  html,
  x: 0,
  y: 0,
  width: 240,
  height: 160,
  createdAt: 0,
  updatedAt: 0,
  updatedBy: 'alice',
})

describe.skipIf(!findBrowserPath())('custom shaders in the server’s Chrome', () => {
  it('compiles a good shader and notes a uniform it never declares', async () => {
    const def = checkShaderDef({
      id: 'flat-paint',
      name: 'Flat paint',
      glsl: glsl(),
      params: [
        { name: 'paint', type: 'color', default: '#00ff00' },
        { name: 'unused', type: 'number', default: 1 },
      ],
    })
    if (!def.ok) throw new Error(def.error)
    const checked = await checkShaderInChrome(frame(), def.id, def.tag)
    expect(checked).toMatchObject({ ok: true, checked: true })
    if (checked.ok) expect(checked.notes.join(' ')).toContain('u_unused')
  }, 60_000)

  it('answers the compiler’s words for GLSL that does not compile', async () => {
    const def = define(glsl('fragColor = u_pain;'))
    const checked = await checkShaderInChrome(frame(), def.id, def.tag)
    expect(checked.ok).toBe(false)
    if (!checked.ok) expect(checked.error).toMatch(/u_pain/)
  }, 60_000)

  it('draws the definition a frame carries, with the parameters its element sets', async () => {
    const def = define(glsl())
    const element = (params: string) =>
      `<!doctype html><html><head></head><body style="margin:0"><section data-doop-shader="flat-paint" data-doop-shader-params='${params}' style="width:240px;height:160px;background:#ff00ff"></section></body></html>`
    const html = withShaderScript(withShaderDef(element('{"paint":"#0000ff"}'), def.id, def.tag))
    const png = await renderFrame(frame(html))
    const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
    expect(Array.from(data.subarray(0, 3))).toEqual([0, 0, 255])
  }, 60_000)
})

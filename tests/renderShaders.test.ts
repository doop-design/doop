import { mkdtemp, readFile, rm } from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildShaders } from '../scripts/build-shaders.mjs'
import { findBrowserPath, renderFrame } from '../server/screenshot.ts'
import type { Frame } from '../shared/types.ts'
import { stubEnv, unstubAllEnvs } from './envStub.ts'

/* A server render (screenshots, /i/, thumbnails, exports) of a frame with a shader: the renderer loads the
   loader from /shaders/ as one of its own assets and waits for every shader to draw, frozen at its frame, before
   it captures (server/renderShaders.ts). */

let server: http.Server
let dir = ''

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'doop-render-shaders-'))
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

const frame = (attributes: string): Frame => ({
  id: 'shaded',
  canvasId: 'shader-canvas',
  name: 'Shaded',
  html:
    '<!doctype html><html><head><script data-doop-shaders defer src="/shaders/doop-shaders.js"></script></head>' +
    `<body style="margin:0"><section ${attributes} style="width:240px;height:160px;background:#ff00ff"></section></body></html>`,
  x: 0,
  y: 0,
  width: 240,
  height: 160,
  createdAt: 0,
  updatedAt: 0,
  updatedBy: 'alice',
})

describe.skipIf(!findBrowserPath())('shaders in server renders', () => {
  it('captures the shader, not the fallback, the same every time', async () => {
    const fallback = await renderFrame(frame(''))
    const shaded = await renderFrame(frame(`data-doop-shader="mesh-gradient" data-doop-shader-params='{"speed":1}'`))
    expect(shaded.equals(fallback)).toBe(false)
    /* a moving shader is held at its frame for a render */
    const again = await renderFrame(frame(`data-doop-shader="mesh-gradient" data-doop-shader-params='{"speed":1}'`))
    expect(again.equals(shaded)).toBe(true)
  }, 60_000)
})

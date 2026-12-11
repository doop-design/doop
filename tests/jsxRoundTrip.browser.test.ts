import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { callTool, type Connection } from '../cli/doop/client.ts'
import { findBrowserPath } from '../server/screenshot.ts'
import { pagePerTest, serveBuilt, type BuiltServer } from './browser.ts'
import { freePort, startServer, type Server } from './harness.ts'

describe.skipIf(!findBrowserPath())('editing a JSX capture in Doop and over MCP', () => {
  const pages = pagePerTest()
  let web: BuiltServer
  let api: Server

  beforeAll(async () => {
    const port = await freePort()
    web = await serveBuilt({
      '/api': { target: `http://localhost:${port}` },
      '/ws': { target: `ws://localhost:${port}`, ws: true },
    })
    api = await startServer({ PORT: String(port), BETTER_AUTH_URL: web.origin })
  })
  afterAll(async () => {
    await web?.close()
    await api?.stop()
  })

  it('exports the designer edit, refuses a stale revision and saves the agent edit on the same frame', async () => {
    const page = await pages.open()
    await page.setViewport({ width: 1400, height: 900 })
    await page.goto(web.origin)
    const { canvas, key } = await page.evaluate(async () => {
      async function post(path: string, body: Record<string, string>) {
        const response = await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!response.ok) throw new Error(await response.text())
        return response.json()
      }
      await post('/api/auth/sign-up/email', { name: 'Designer', email: 'jsx@test.dev', password: 'password12345' })
      const canvas = (await post('/api/canvases', { name: 'Release' })).id as string
      const key = (await post('/api/agent-keys', { name: 'Designer agent' })).secret as string
      return { canvas, key }
    })
    const conn: Connection = { server: api.base, key, agentName: 'Designer agent' }
    const source = `function Row({ label }) { return <li>{label}</li> }
      export default () => <main className="p-6"><h1>Release checklist</h1>
        <ul>{['Review', 'Ship'].map(label => <Row key={label} label={label} />)}</ul>
        <button data-doop-on="click" data-doop-action="back">Open notes</button></main>`
    const input = {
      canvas_id: canvas,
      name: 'Release',
      width: 620,
      height: 400,
      source,
    }
    await expect(callTool(conn, 'create_frame_from_code', input)).rejects.toThrow(/runtime/i)
    await expect(callTool(conn, 'create_frame_from_code', { ...input, runtime: 'svelte' })).rejects.toThrow(/runtime/i)
    const created = await callTool(conn, 'create_frame_from_code', { ...input, runtime: 'react' })
    const frame_id: string = JSON.parse(created.text).frame.id
    const read = async () =>
      JSON.parse((await callTool(conn, 'get_frame_jsx', { frame_id })).text) as { jsx: string; updatedAt: string }
    const write = (source: string, revision: string) =>
      callTool(conn, 'set_jsx', { frame_id, source, if_updated_at: revision })
    const initial = await read()
    await page.goto(`${web.origin}/c/${canvas}`)
    const iframe = (await page.waitForSelector('iframe[title="Release"]', { visible: true }))!
    const frame = (await iframe.contentFrame())!
    await frame.waitForSelector('h1', { visible: true })
    // The canvas can scale an iframe. Aim near its first glyph so the editor
    // starts text editing even when the heading spans the entire frame width.
    const point = await frame.$eval('h1', (el) => {
      const r = el.getBoundingClientRect()
      return { x: (r.left + 5) / innerWidth, y: (r.top + r.height / 2) / innerHeight }
    })
    const rect = (await iframe.boundingBox())!
    await page.mouse.click(rect.x + rect.width * point.x, rect.y + rect.height * point.y, { count: 2 })
    await frame.waitForFunction(() => !!getSelection()?.toString())
    await page.keyboard.type('Launch checklist')
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await read()).jsx).toContain('Launch checklist')
    await expect(write(source, initial.updatedAt)).rejects.toThrow(/frame changed/i)
    const edited = await read()
    expect(edited.jsx).toContain('Open notes')
    await write(edited.jsx.replace('Open notes', 'View release notes'), edited.updatedAt)
    await page.reload()
    const saved = (await (await page.waitForSelector('iframe[title="Release"]'))!.contentFrame())!
    await saved.waitForSelector('button')
    expect(await saved.$eval('h1', (el) => el.textContent)).toBe('Launch checklist')
    expect(await saved.$eval('button', (el) => [el.textContent, el.getAttribute('data-doop-action')])).toEqual([
      'View release notes',
      'back',
    ])
    expect(await saved.$$eval('li', (els) => els.map((el) => el.textContent))).toEqual(['Review', 'Ship'])
    expect(await saved.$eval('main', (el) => getComputedStyle(el).paddingTop)).toBe('24px')
  }, 60_000)
})

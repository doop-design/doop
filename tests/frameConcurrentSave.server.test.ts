import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Canvas, Frame } from '../shared/types'
import { Client, startServer, type Server } from './harness'

let server: Server
let owner: Client
let canvasId: string

beforeAll(async () => {
  server = await startServer()
  owner = await new Client(server).signUp('paths@test.dev', 'Path editor')
  canvasId = ((await (await owner.post('/api/canvases', { name: 'Paths' })).json()) as Canvas).id
}, 70_000)

afterAll(() => server?.stop())

async function newFrame(): Promise<Frame> {
  return (
    await owner.post(`/api/canvases/${canvasId}/frames`, { name: 'Path', html: '<p>Original</p>' })
  ).json() as Promise<Frame>
}

describe('conditional frame saves', () => {
  it('accepts only one of two simultaneous saves based on the same frame version', async () => {
    const frame = await newFrame()
    const responses = await Promise.all(
      ['<p>First user</p>', '<p>Second user</p>'].map((html) =>
        owner.patch(`/api/frames/${frame.id}`, { html, expectedUpdatedAt: frame.updatedAt }),
      ),
    )
    expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409])
    const winner = (await responses.find((r) => r.status === 200)!.json()) as Frame
    const conflict = await responses.find((r) => r.status === 409)!.json()
    expect(winner.updatedAt).toBeGreaterThan(frame.updatedAt)
    expect(conflict.frame).toEqual(winner)
    const canvas = (await (await owner.get(`/api/canvases/${canvasId}`)).json()) as Canvas
    expect(canvas.frames.find((f) => f.id === frame.id)).toEqual(winner)
  })

  it('preserves a layer added after the client read its frame', async () => {
    const frame = await newFrame()
    const html = frame.html + '<p>Another user added this layer</p>'
    await owner.patch(`/api/frames/${frame.id}`, { html })
    const stale = await owner.patch(`/api/frames/${frame.id}`, {
      html: '<p>Stale path edit</p>',
      expectedUpdatedAt: frame.updatedAt,
    })
    expect(stale.status).toBe(409)
    expect((await stale.json()).frame.html).toBe(html)
  })

  it.each([null, '1', -1, 1.5])('rejects invalid frame versions: %s', async (expectedUpdatedAt) => {
    const frame = await newFrame()
    const response = await owner.patch(`/api/frames/${frame.id}`, { html: 'Invalid', expectedUpdatedAt })
    expect(response.status).toBe(400)
    const canvas = (await (await owner.get(`/api/canvases/${canvasId}`)).json()) as Canvas
    expect(canvas.frames.find((f) => f.id === frame.id)?.html).toBe(frame.html)
  })
  it('refuses to delete a frame edited after the client read it', async () => {
    const frame = await newFrame()
    const updated = await (await owner.patch(`/api/frames/${frame.id}`, { html: '<p>New work</p>' })).json()
    const stale = await owner.req(`/api/frames/${frame.id}`, {
      method: 'DELETE',
      body: JSON.stringify({ expectedUpdatedAt: frame.updatedAt }),
    })
    expect(stale.status).toBe(409)
    expect((await stale.json()).frame).toEqual(updated)
    const canvas = (await (await owner.get(`/api/canvases/${canvasId}`)).json()) as Canvas
    expect(canvas.frames.find((f) => f.id === frame.id)).toEqual(updated)
    const removed = await owner.req(`/api/frames/${frame.id}`, {
      method: 'DELETE',
      body: JSON.stringify({ expectedUpdatedAt: updated.updatedAt }),
    })
    expect(removed.status).toBe(200)
  })

  it.each([null, '1', -1, 1.5])('rejects invalid deletion versions: %s', async (expectedUpdatedAt) => {
    const frame = await newFrame()
    const response = await owner.req(`/api/frames/${frame.id}`, {
      method: 'DELETE',
      body: JSON.stringify({ expectedUpdatedAt }),
    })
    expect(response.status).toBe(400)
    const canvas = (await (await owner.get(`/api/canvases/${canvasId}`)).json()) as Canvas
    expect(canvas.frames.some((f) => f.id === frame.id)).toBe(true)
  })

  it('still allows deletion without a version for existing clients', async () => {
    const frame = await newFrame()
    expect((await owner.req(`/api/frames/${frame.id}`, { method: 'DELETE' })).status).toBe(200)
  })
})

describe('whole documents from the editor', () => {
  const page = (tab: string) => ({ actor: { clientId: `${tab}-browser`, tab } })
  const save = (id: string, tab: string, fields: object) =>
    owner.patch(`/api/frames/${id}`, { ...fields, ...page(tab) })
  const saved = async (id: string, tab: string, fields: object) => {
    const response = await save(id, tab, fields)
    expect(response.status).toBe(200)
    return (await response.json()) as Frame
  }
  const htmlOf = async (id: string) =>
    ((await (await owner.get(`/api/canvases/${canvasId}`)).json()) as Canvas).frames.find((f) => f.id === id)?.html

  it('refuses one made before somebody else changed the design', async () => {
    const { id, updatedAt } = await newFrame()
    const theirs = await saved(id, 'theirs', { html: '<p>Theirs</p>', madeOn: updatedAt })
    const stale = await save(id, 'mine', { html: '<p>Older, moved</p>', madeOn: updatedAt })
    expect(stale.status).toBe(409)
    expect((await stale.json()).frame).toEqual(theirs)
    expect(await htmlOf(id)).toBe('<p>Theirs</p>')
    await saved(id, 'mine', { html: '<p>Theirs, moved</p>', madeOn: theirs.updatedAt })
  })

  it('takes a page’s own saves one after the other, each made before the last was answered', async () => {
    const { id, updatedAt } = await newFrame()
    for (const html of ['<p>One</p>', '<p>Two</p>', '<p>Three</p>'])
      await saved(id, 'mine', { html, madeOn: updatedAt })
    expect(await htmlOf(id)).toBe('<p>Three</p>')
  })

  it('refuses the next of them once somebody else has come in between', async () => {
    const { id, updatedAt } = await newFrame()
    await saved(id, 'mine', { html: '<p>One</p>', madeOn: updatedAt })
    await saved(id, 'theirs', { html: '<p>Theirs</p>' })
    expect((await save(id, 'mine', { html: '<p>Two</p>', madeOn: updatedAt })).status).toBe(409)
    expect(await htmlOf(id)).toBe('<p>Theirs</p>')
  })

  it('takes one whose frame somebody else has only moved or renamed', async () => {
    const { id, updatedAt } = await newFrame()
    await saved(id, 'theirs', { x: 40, name: 'Renamed' })
    expect(await saved(id, 'mine', { html: '<p>Mine</p>', madeOn: updatedAt })).toMatchObject({
      x: 40,
      name: 'Renamed',
    })
  })

  it.each([null, '1', -1, 1.5])('refuses to read a version of %s', async (madeOn) => {
    const { id, html } = await newFrame()
    expect((await save(id, 'mine', { html: 'Invalid', madeOn })).status).toBe(400)
    expect(await htmlOf(id)).toBe(html)
  })
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, startServer, type Server } from './harness.ts'
import type { SafetyReport } from '../shared/contentSafety.ts'

let server: Server
let owner: Client
let peer: Client
let outsider: Client
let admin: Client
let canvasId: string
let pageId: string
let peerId: string
let ownerId: string
const android = (client: Client, path: string, body: unknown) =>
  client.req(path, { method: 'POST', headers: { 'X-Doop-Client': 'android' }, body: JSON.stringify(body) })
const comment = (client: Client, text: string) =>
  client.post(`/api/canvases/${canvasId}/comments`, { pageId, x: 1, y: 2, text })

beforeAll(async () => {
  server = await startServer({ ADMIN_EMAILS: 'reviewer@test.dev', RESIDENT_TASK_LIMIT: '2' })
  owner = await new Client(server).signUp('designer@test.dev', 'Designer')
  peer = await new Client(server).signUp('member@test.dev', 'Member')
  outsider = await new Client(server).signUp('outside@test.dev', 'Outside')
  admin = await new Client(server).signUp('reviewer@test.dev', 'Reviewer')
  peerId = (await (await peer.get('/api/me')).json()).id
  ownerId = (await (await owner.get('/api/me')).json()).id
  const c = await (await owner.post('/api/canvases', { name: 'Review' })).json()
  canvasId = c.id
  pageId = c.pages[0].id
  expect((await owner.post(`/api/canvases/${canvasId}/members`, { email: 'member@test.dev' })).ok).toBe(true)
}, 70000)
afterAll(() => server?.stop())

describe('Android collaboration safety', () => {
  it('requires an authenticated, current acceptance per account before contributing', async () => {
    expect((await new Client(server).get('/api/safety')).status).toBe(401)
    const initial = await (await owner.get('/api/safety')).json()
    expect(initial).toMatchObject({ termsAccepted: false, termsVersion: '1', blockedUsers: [] })
    expect((await android(owner, '/api/canvases', { name: 'Unaccepted' })).status).toBe(403)
    expect(
      (await android(owner, `/api/canvases/${canvasId}/comments`, { pageId, x: 1, y: 1, text: 'Unaccepted' })).status,
    ).toBe(403)
    expect((await owner.post('/api/safety/terms', { version: '0' })).status).toBe(409)
    for (let i = 0; i < 2; i++)
      expect(await (await owner.post('/api/safety/terms', { version: '1' })).json()).toMatchObject({
        termsAccepted: true,
      })
    expect((await android(owner, '/api/canvases', { name: 'Accepted' })).ok).toBe(true)
    expect((await (await peer.get('/api/safety')).json()).termsAccepted).toBe(false)
  })
  it('validates the target against the actual canvas and sends each kind of report only to admins', async () => {
    const c = await (await comment(peer, 'Review this')).json()
    const f = await (
      await owner.post(`/api/canvases/${canvasId}/frames`, {
        name: 'Frame',
        pageId,
        width: 300,
        height: 400,
        html: '<p>Frame</p>',
      })
    ).json()
    const task = await (await owner.post(`/api/canvases/${canvasId}/cards`, { title: 'Design a page' })).json()
    const report = {
      canvasId,
      kind: 'user',
      targetId: peerId,
      reason: 'Harassment',
      details: 'Repeated unwanted contact',
    }
    expect((await outsider.post('/api/safety/reports', report)).status).toBe(404)
    expect((await owner.post('/api/safety/reports', { ...report, targetId: ownerId })).status).toBe(400)
    expect((await owner.post('/api/safety/reports', { ...report, kind: 'comment', targetId: 'not-here' })).status).toBe(
      404,
    )
    expect((await owner.post('/api/safety/reports', { ...report, details: 'x'.repeat(1001) })).status).toBe(400)
    for (const [kind, targetId] of [
      ['user', peerId],
      ['comment', c.id],
      ['frame', f.id],
      ['task', task.id],
    ]) {
      expect(targetId, kind).toBeTruthy()
      const result = await owner.post('/api/safety/reports', { ...report, kind, targetId })
      expect(result.ok, kind).toBe(true)
    }
    const path = '/api/admin/safety-reports'
    expect((await owner.get(path)).status).toBe(404)
    const list: SafetyReport[] = await (await admin.get(path)).json()
    expect(list).toHaveLength(4)
    const first = list.find((r) => r.kind === 'comment')!
    expect(first).toMatchObject({ canvasId, reason: report.reason, details: report.details, subjectId: peerId })
    expect((await peer.post(path + '/' + first.id + '/resolve')).status).toBe(404)
    expect((await admin.post(path + '/' + first.id + '/resolve')).ok).toBe(true)
    expect(await (await admin.get(path)).json()).toHaveLength(3)
    expect((await admin.get('/api/canvases/' + canvasId)).status).toBeGreaterThanOrEqual(400)
  })
  it('prevents blocked mentions and replies while keeping the document usable and supports unblock', async () => {
    const root = await (await comment(owner, 'Original thread')).json()
    const block = { canvasId, userId: peerId }
    expect((await outsider.post('/api/safety/blocks', block)).status).toBe(404)
    expect((await peer.post('/api/safety/blocks', block)).status).toBe(400)
    for (let i = 0; i < 2; i++) expect((await owner.post('/api/safety/blocks', block)).ok).toBe(true)
    expect((await (await owner.get('/api/safety')).json()).blockedUsers).toEqual([{ id: peerId, name: 'Member' }])
    expect((await comment(peer, '@Designer Hello')).status).toBe(403)
    expect((await peer.post(`/api/comments/${root.id}/replies`, { text: 'Hello' })).status).toBe(403)
    expect((await comment(peer, 'Non-directed feedback')).ok).toBe(true)
    const invite = { email: 'designer@test.dev' }
    const board = await (await peer.post('/api/canvases', { name: 'Another board' })).json()
    const team = await (await peer.post('/api/workspaces', { name: 'Another team' })).json()
    const paths = [`/api/canvases/${board.id}/members`, `/api/workspaces/${team.id}/members`]
    for (const path of paths) expect((await peer.post(path, invite)).status, path).toBe(403)
    expect((await owner.delete('/api/safety/blocks/' + peerId)).ok).toBe(true)
    for (const path of paths) expect((await peer.post(path, invite)).ok, path).toBe(true)
    expect((await comment(peer, '@Designer Allowed again')).ok).toBe(true)
    expect((await peer.post(`/api/comments/${root.id}/replies`, { text: 'Hello again' })).ok).toBe(true)
  })

  it('deletes outgoing reports and clears the subject on incoming reports when an account is deleted', async () => {
    const author = await new Client(server).signUp('departing@test.dev', 'Departing')
    const authorId = (await (await author.get('/api/me')).json()).id
    expect((await owner.post(`/api/canvases/${canvasId}/members`, { email: 'departing@test.dev' })).ok).toBe(true)
    const message = await (await comment(author, 'A shared comment')).json()
    const report = { canvasId, reason: 'Harassment' }
    const path = '/api/safety/reports'
    const account = await (await owner.post(path, { ...report, kind: 'user', targetId: authorId })).json()
    const thread = await (await owner.post(path, { ...report, kind: 'comment', targetId: message.id })).json()
    const outgoing = await (await author.post(path, { ...report, kind: 'user', targetId: ownerId })).json()
    expect(outgoing.id).toEqual(expect.any(String))
    expect((await author.post('/api/auth/delete-user', { password: 'password12345' })).ok).toBe(true)
    const queue = '/api/admin/safety-reports'
    const pending: SafetyReport[] = await (await admin.get(queue)).json()
    expect(pending.find((r) => r.id === thread.id)).toMatchObject({ targetId: message.id, subjectId: null })
    expect(pending.find((r) => r.id === account.id)).toMatchObject({ targetId: null, subjectId: null })
    expect(pending.some((r) => r.id === outgoing.id)).toBe(false)
    expect((await admin.post(`${queue}/${thread.id}/resolve`)).ok).toBe(true)
  })
})

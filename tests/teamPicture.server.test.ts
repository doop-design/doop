import { afterAll, beforeAll, expect, it } from 'vitest'
import type { WorkspaceSummary } from '../shared/types'
import { Client, startServer, type Server } from './harness.ts'

/* A team's picture: owners and admins upload it as raw image bytes, it is
   stored as an /a/ asset, every member's team list carries it, and removing
   it brings the initial back. The same checks as a profile photo apply. */

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)])

let server: Server
let owner: Client
let member: Client
let stranger: Client
let teamId: string

beforeAll(async () => {
  server = await startServer()
  owner = await new Client(server).signUp('team-picture-owner@test.dev', 'Team Owner')
  member = await new Client(server).signUp('team-picture-member@test.dev', 'Team Member')
  stranger = await new Client(server).signUp('team-picture-stranger@test.dev', 'Stranger')
  teamId = ((await (await owner.post('/api/workspaces', { name: 'Acme' })).json()) as WorkspaceSummary).id
  expect(
    (await owner.post(`/api/workspaces/${teamId}/members`, { email: 'team-picture-member@test.dev' })).status,
  ).toBe(200)
}, 60_000)

afterAll(() => server?.stop())

const upload = (client: Client, bytes: Buffer) =>
  client.req(`/api/workspaces/${teamId}/image`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(bytes),
  })
const teamOf = async (client: Client) =>
  ((await (await client.get('/api/workspaces')).json()) as { workspaces: WorkspaceSummary[] }).workspaces.find(
    (w) => w.id === teamId,
  )

it('stores a team’s picture and hands it to every member with the team', async () => {
  const res = await upload(owner, PNG)
  const team = (await res.json()) as WorkspaceSummary
  expect(res.status).toBe(200)
  expect(team.image).toMatch(/^\/a\/[\w-]+\.png$/)
  expect((await teamOf(member))?.image).toBe(team.image)
  const picture = await owner.get(team.image!)
  expect(picture.status).toBe(200)
})

it('lets only the team’s owners and admins change it, and hides the team from everyone else', async () => {
  expect((await upload(member, PNG)).status).toBe(403)
  expect((await member.delete(`/api/workspaces/${teamId}/image`)).status).toBe(403)
  expect((await upload(stranger, PNG)).status).toBe(404)
})

it('refuses what is not a picture, and one over 2 MB', async () => {
  expect((await upload(owner, Buffer.from('not an image'))).status).toBe(400)
  expect((await upload(owner, Buffer.alloc(0))).status).toBe(400)
  const huge = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 + 1)])
  expect((await upload(owner, huge)).status).toBeGreaterThanOrEqual(400)
})

it('takes the picture off, back to the team’s initial', async () => {
  const res = await owner.delete(`/api/workspaces/${teamId}/image`)
  expect(res.status).toBe(200)
  expect(((await res.json()) as WorkspaceSummary).image).toBeUndefined()
  expect((await teamOf(member))?.image).toBeUndefined()
})

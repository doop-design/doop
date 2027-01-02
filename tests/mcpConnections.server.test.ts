import { createHash, randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, sharedServer, type Server } from './harness.ts'
import { findBrowserPath } from '../server/render/screenshot.ts'

/* People could not see or sign out the MCP clients they approved over OAuth,
   so a copied token file stayed valid until its refresh token expired. */

let server: Server

beforeAll(async () => {
  server = await sharedServer()
}, 70_000)

afterAll(() => server?.stop())

const CALLBACK = 'http://127.0.0.1:9/cb'

interface Tokens {
  access_token: string
  refresh_token: string
}

interface Connection {
  clientId: string
  name: string
  connectedAt: number
  lastUsedAt: number
}

async function register(name: string): Promise<string> {
  const res = await new Client(server).post('/api/auth/mcp/register', {
    client_name: name,
    redirect_uris: [CALLBACK],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
  })
  expect(res.status).toBe(201)
  return ((await res.json()) as { client_id: string }).client_id
}

/** Runs the whole browser flow for `person`: authorize, approve, trade the code. */
async function connect(person: Client, clientId: string, path?: string): Promise<Tokens> {
  const verifier = randomBytes(32).toString('base64url')
  const resource: Record<string, string> = path ? { resource: server.base + path } : {}
  const query = new URLSearchParams({
    ...resource,
    client_id: clientId,
    response_type: 'code',
    redirect_uri: CALLBACK,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    scope: 'openid offline_access',
    state: 'st',
  })
  const authorize = await person.navigate(`/api/auth/mcp/authorize?${query}`)
  let callback = new URL(authorize.location ?? '', server.base)
  if (path) {
    expect(callback.pathname).toBe('/oauth/consent')
    const signed = new URLSearchParams({ oauth_query: callback.search.slice(1) })
    const res = await person.get(`/api/mcp-consent?${signed}`)
    const client = { name: 'Claude' }
    expect(await res.json()).toEqual(
      path === '/mcp/claude' ? { ...client, designOnly: true, redirectHost: '127.0.0.1:9' } : client,
    )
  }
  if (callback.pathname === '/oauth/consent') {
    const res = await person.post('/api/mcp-consent', { accept: true, oauth_query: callback.search.slice(1) })
    callback = new URL(((await res.json()) as { redirectURI: string }).redirectURI)
  }
  const code = callback.searchParams.get('code')
  expect(code).toBeTruthy()
  const res = await tokenRequest({
    ...resource,
    grant_type: 'authorization_code',
    code: code!,
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_verifier: verifier,
  })
  expect(res.status).toBe(200)
  return (await res.json()) as Tokens
}

function tokenRequest(form: Record<string, string>) {
  return fetch(`${server.base}/api/auth/mcp/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form),
  })
}

function refresh(clientId: string, refreshToken: string) {
  return tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId })
}

function mcpPing(accessToken: string, path = '/mcp', call?: { name: string; arguments: object }) {
  return fetch(server.base + path, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: call ? 'tools/call' : 'tools/list', params: call }),
  })
}

async function connections(person: Client): Promise<Connection[]> {
  const res = await person.get('/api/mcp-connections')
  expect(res.status).toBe(200)
  return (await res.json()) as Connection[]
}

describe('connected agents', () => {
  it.each(['/mcp', '/mcp/claude'])('keeps both grants separate for one client starting at %s', async (first) => {
    const person = await new Client(server).signUp(`scope-${first.split('/').at(-1)}@test.dev`, 'Designer')
    const clientId = await register('Claude')
    const second = first === '/mcp' ? '/mcp/claude' : '/mcp'
    const a = await connect(person, clientId, first)
    const b = await connect(person, clientId, second)
    for (const [tokens, path, other] of [
      [a, first, second],
      [b, second, first],
    ] as const) {
      expect((await mcpPing(tokens.access_token, path)).status).toBe(200)
      expect((await mcpPing(tokens.access_token, other)).status).toBe(401)
      const res = await refresh(clientId, tokens.refresh_token)
      expect(res.status).toBe(200)
      const rotated = (await res.json()) as Tokens
      expect((await mcpPing(rotated.access_token, path)).status).toBe(200)
      expect((await mcpPing(rotated.access_token, other)).status).toBe(401)
    }
    const key = await person.post('/api/agent-keys', { name: 'general' })
    const { secret } = (await key.json()) as { secret: string }
    const denied = await mcpPing(secret, '/mcp/claude')
    expect(denied.status).toBe(401)
    expect(denied.headers.get('www-authenticate')).toContain('/.well-known/oauth-protected-resource/mcp/claude')
    const metadata = await fetch(server.base + '/.well-known/oauth-protected-resource/mcp/claude', {
      headers: { 'X-Forwarded-Proto': 'https' },
    })
    expect(await metadata.json()).toMatchObject({
      resource: server.base + '/mcp/claude',
      scopes_supported: expect.arrayContaining(['doop:design']),
    })
  })

  it('never turns a narrowed design grant into a general one', async () => {
    const person = await new Client(server).signUp('scope-refresh@test.dev', 'Designer')
    const clientId = await register('Claude')
    const tokens = await connect(person, clientId, '/mcp/claude')
    const res = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh_token,
      client_id: clientId,
      scope: 'openid',
    })
    expect(res.status).toBe(200)
    const rotated = (await res.json()) as Tokens
    expect((await mcpPing(rotated.access_token, '/mcp')).status).toBe(401)
    expect((await mcpPing(rotated.access_token, '/mcp/claude')).status).toBe(401)
  })

  it.skipIf(!findBrowserPath())('creates, renders and edits one screen through the Claude endpoint', async () => {
    const person = await new Client(server).signUp('claude-loop@test.dev', 'Designer')
    const clientId = await register('Claude')
    const path = '/mcp/claude'
    const tokens = await connect(person, clientId, path)
    const token = tokens.access_token
    const call = async (name: string, args: object) => {
      const res = await mcpPing(token, path, { name, arguments: args })
      expect(res.status).toBe(200)
      const { result } = (await res.json()) as {
        result: {
          isError?: boolean
          content: { type: string; text?: string; mimeType?: string; data?: string }[]
          structuredContent?: { frames: { id: string; image_url: string }[] }
        }
      }
      expect(result.isError, result.content[0]?.text).toBeFalsy()
      if (result.structuredContent) expect(JSON.parse(result.content[0]!.text!)).toEqual(result.structuredContent)
      return result
    }
    const name = 'North Pier'
    const created = await call('create_canvas', { name })
    const { id: canvas_id } = JSON.parse(created.content[0]!.text!) as { id: string }
    const found = await call('list_canvases', { query: 'pier' })
    expect(found.content[0]!.text).toContain(canvas_id)
    const design = await call('create_frame', {
      canvas_id,
      name: 'Welcome',
      width: 390,
      height: 844,
      html: '<main style="background:navy;height:100%"><button>Join</button></main>',
    })
    const { id: frame_id, image_url } = design.structuredContent!.frames[0]!
    const before = await fetch(image_url)
    expect(before.status).toBe(200)
    expect(before.headers.get('content-type')).toContain('image/jpeg')
    const read = await call('get_frame', { frame_id })
    expect(read.content[0]!.text).toContain('Join')
    const { version } = JSON.parse(read.content[0]!.text!) as { version: string }
    const edit = await call('edit_frame_html', { frame_id, version, old_str: 'Join', new_str: 'Choose my roast' })
    const after = edit.structuredContent!.frames[0]!
    expect(after.id).toBe(frame_id)
    expect(after.image_url).not.toBe(image_url)
    await server.settleWrites()
    await expect.poll(() => server.dropIdle(canvas_id), { timeout: 5000 }).toBe(true)
    const shot = await call('get_frame_screenshot', { frame_id })
    expect(shot.structuredContent!.frames).toEqual([after])
    expect(shot.content[1]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' })
    const pixel = await sharp(Buffer.from(shot.content[1]!.data!, 'base64'))
      .extract({ left: 170, top: 18, width: 1, height: 1 })
      .raw()
      .toBuffer()
    expect(pixel[0]).toBeLessThan(12)
    expect(pixel[2]).toBeGreaterThan(110)
    const canvas = await call('get_canvas', { canvas_id })
    expect(canvas.structuredContent!.frames).toEqual([after])
    const image = await fetch(after.image_url)
    expect(image.status).toBe(200)
    const updated = Buffer.from(await image.arrayBuffer())
    expect(updated).not.toEqual(Buffer.from(await before.arrayBuffer()))
    expect(updated.toString('base64')).toBe(shot.content[1]!.data)
    const blocked = await mcpPing(token, path, { name: 'delete_frame', arguments: { frame_id } })
    expect(await blocked.text()).toMatch(/not found|unknown tool/i)
    expect((await call('get_frame', { frame_id })).content[0]!.text).toContain('Choose my roast')
    await person.delete(`/api/mcp-connections/${encodeURIComponent(clientId)}`)
    expect((await mcpPing(token, path)).status).toBe(401)
    expect((await refresh(clientId, tokens.refresh_token)).status).toBe(400)
  })

  it('lists the clients a person approved, with when each last called /mcp', async () => {
    const person = await new Client(server).signUp('connected-list@test.dev', 'Lister')
    const claude = await register('Claude Code (doop)')
    const cursor = await register('Cursor')
    const tokens = await connect(person, claude)
    await connect(person, cursor)

    const before = await connections(person)
    expect(before.map((c) => c.name).sort()).toEqual(['Claude Code (doop)', 'Cursor'])

    expect((await mcpPing(tokens.access_token)).status).toBe(200)
    await expect
      .poll(async () => (await connections(person)).find((c) => c.clientId === claude)!.lastUsedAt)
      .toBeGreaterThan(before.find((c) => c.clientId === claude)!.lastUsedAt)

    /* nobody else sees them */
    const stranger = await new Client(server).signUp('connected-stranger@test.dev', 'Stranger')
    expect(await connections(stranger)).toEqual([])
  })

  it('disconnecting signs the client out at once and asks for consent again', async () => {
    const person = await new Client(server).signUp('connected-cut@test.dev', 'Cutter')
    const other = await new Client(server).signUp('connected-keep@test.dev', 'Keeper')
    const clientId = await register('Leaky Agent')
    const tokens = await connect(person, clientId)
    const othersTokens = await connect(other, clientId)
    expect((await mcpPing(tokens.access_token)).status).toBe(200)

    expect((await person.delete(`/api/mcp-connections/${encodeURIComponent(clientId)}`)).status).toBe(200)

    expect((await mcpPing(tokens.access_token)).status).toBe(401)
    expect((await refresh(clientId, tokens.refresh_token)).status).toBe(400)
    expect(await connections(person)).toEqual([])
    /* the same client on someone else's account keeps working */
    expect((await mcpPing(othersTokens.access_token)).status).toBe(200)

    /* a second disconnect finds nothing; reconnecting shows the consent page */
    expect((await person.delete(`/api/mcp-connections/${encodeURIComponent(clientId)}`)).status).toBe(404)
    const query = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: CALLBACK,
      code_challenge: 'x'.repeat(43),
      code_challenge_method: 'S256',
      scope: 'openid offline_access',
    })
    const again = await person.navigate(`/api/auth/mcp/authorize?${query}`)
    expect(new URL(again.location ?? '', server.base).pathname).toBe('/oauth/consent')
  })

  it("will not disconnect another person's client", async () => {
    const owner = await new Client(server).signUp('connected-owner@test.dev', 'Owner')
    const intruder = await new Client(server).signUp('connected-intruder@test.dev', 'Intruder')
    const clientId = await register('Owned Agent')
    const tokens = await connect(owner, clientId)

    expect((await intruder.delete(`/api/mcp-connections/${encodeURIComponent(clientId)}`)).status).toBe(404)
    expect((await mcpPing(tokens.access_token)).status).toBe(200)
  })
})

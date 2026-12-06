import { expect, it } from 'vitest'
import { Client, startServer } from './harness.ts'

it('keeps the host Canva login unavailable to other Doop users', async () => {
  const server = await startServer({ HOST: '127.0.0.1', DOOP_CANVA_LOCAL_USER_ID: 'other-local-user' })
  try {
    const client = await new Client(server).signUp('canva-other@doop.test', 'Other')
    const { id } = await (await client.post('/api/canvases', { name: 'Other canvas' })).json()
    const status = await (await client.get('/api/integrations')).json()
    expect(status.canva).toEqual({ configured: true, connected: false })
    const result = await client.post(`/api/canvases/${id}/canva/import`, { design: 'DAinvalidDesign' })
    expect(result.status).toBe(403)
  } finally {
    await server.stop()
  }
}, 60_000)

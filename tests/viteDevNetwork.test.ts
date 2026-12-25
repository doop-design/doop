import { afterEach, describe, expect, it, vi } from 'vitest'

/** vite.config.ts reads the environment when imported, so each case imports it afresh. */
async function devServer(vars: { VITE_HOST?: string; HOST?: string; VITE_ALLOWED_HOSTS?: string }) {
  vi.resetModules()
  for (const name of ['VITE_HOST', 'HOST', 'VITE_ALLOWED_HOSTS'] as const) vi.stubEnv(name, vars[name])
  const { default: config } = await import('../vite.config.ts')
  return config.server!
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('dev server network access', () => {
  it('leaves Vite on its localhost default when nothing is set, or only blanks', async () => {
    for (const vars of [{}, { VITE_HOST: ' ', HOST: '', VITE_ALLOWED_HOSTS: ' , ' }]) {
      const server = await devServer(vars)
      expect(server).not.toHaveProperty('host')
      expect(server).not.toHaveProperty('allowedHosts')
    }
  })

  it('listens on VITE_HOST, ahead of HOST', async () => {
    expect((await devServer({ VITE_HOST: '0.0.0.0', HOST: '127.0.0.1' })).host).toBe('0.0.0.0')
  })

  it('falls back to HOST', async () => {
    expect((await devServer({ HOST: '127.0.0.1' })).host).toBe('127.0.0.1')
  })

  it('splits VITE_ALLOWED_HOSTS into trimmed hostnames', async () => {
    const server = await devServer({ VITE_ALLOWED_HOSTS: ' a.local, .example.com,, ' })
    expect(server.allowedHosts).toEqual(['a.local', '.example.com'])
  })
})

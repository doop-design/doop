import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const compose = readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8')
const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8')

describe('docker-compose.yml', () => {
  /* local uploads are written under <workdir>/data/assets (server/storage.ts) */
  it('keeps uploaded assets in a named volume', () => {
    const app = /^ {2}doop:\n([\s\S]*?)^ {2}db:/m.exec(compose)?.[1]
    expect(dockerfile).toContain('WORKDIR /app\n')
    expect(app).toMatch(/^ {6}- doop-data:\/app\/data$/m)
    expect(compose).toMatch(/^volumes:\n(?: {2}.+\n)*? {2}doop-data:$/m)
  })

  it('stops the app before copying, so no upload is left behind', () => {
    expect(compose).toMatch(/docker compose stop doop.*\n.*docker compose cp doop:\/app\/data/)
  })

  it('restores a backup into the data directory, not a folder inside it', () => {
    expect(compose).toContain('docker compose cp ./doop-data-backup/. doop:/app/data')
  })
})

// Run with node scripts/test-compose-s3.mjs. Only the Compose CLI is needed.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { devNull } from 'node:os'

function config(vars) {
  const json = execFileSync(
    'docker',
    ['compose', '--env-file', devNull, '-f', 'docker-compose.yml', 'config', '--format', 'json'],
    {
      cwd: new URL('..', import.meta.url),
      encoding: 'utf8',
      // Keep real deployment settings out of the test and its output.
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...vars },
    },
  )
  return JSON.parse(json).services
}

const bucket = {
  BUCKET: 'doop-assets',
  ACCESS_KEY_ID: 'test-id',
  SECRET_ACCESS_KEY: 'test-secret',
  ENDPOINT: 'https://objects.example.org',
  REGION: 'us-west-2',
}

for (const vars of [{}, { BUCKET: '' }, { BUCKET: 'doop-assets' }, bucket]) {
  const { doop, db } = config(vars)
  for (const key of Object.keys(bucket)) {
    assert.equal(doop.environment[key], vars[key] ?? (key === 'REGION' ? 'auto' : ''), key)
    assert.equal(db.environment[key], undefined)
  }
}

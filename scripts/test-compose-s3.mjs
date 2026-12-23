// Run with node scripts/test-compose-s3.mjs. Only the Compose CLI is needed, no daemon or bucket.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { devNull } from 'node:os'

const required = {
  DOOP_S3_BUCKET: 'doop-assets',
  DOOP_S3_REGION: 'us-west-2',
  DOOP_S3_ACCESS_KEY_ID: 'test-id',
  DOOP_S3_SECRET_ACCESS_KEY: 'test-secret',
}

function config(override, vars) {
  const files = ['-f', 'docker-compose.yml']
  if (override) files.push('-f', 'docker-compose.s3.yml')
  return spawnSync('docker', ['compose', '--env-file', devNull, ...files, 'config', '--format', 'json'], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
    // Never read real deployment settings or put them in assertion output.
    env: { PATH: process.env.PATH, HOME: process.env.HOME, BUCKET: 'unrelated', REGION: 'other', ...vars },
  })
}

function services(override, vars) {
  const result = config(override, vars)
  assert.equal(result.status, 0, result.error?.message ?? result.stderr)
  return JSON.parse(result.stdout).services
}

const base = services(false, { ...required, DOOP_S3_ENDPOINT: 'https://objects.example.org' })
for (const key of ['BUCKET', 'REGION', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY', 'ENDPOINT']) {
  assert.equal(base.doop.environment[key], undefined)
}
for (const key of Object.keys(required)) {
  for (const value of [undefined, '']) {
    const result = config(true, { ...required, [key]: value })
    assert.notEqual(result.status, 0)
    assert.ok(result.stderr.includes(key))
  }
}

for (const endpoint of ['', 'https://objects.example.org']) {
  const enabled = services(true, endpoint ? { ...required, DOOP_S3_ENDPOINT: endpoint } : required)
  assert.deepEqual(enabled.db, base.db)
  assert.deepEqual(enabled.doop, {
    ...base.doop,
    environment: {
      ...base.doop.environment,
      BUCKET: required.DOOP_S3_BUCKET,
      REGION: required.DOOP_S3_REGION,
      ACCESS_KEY_ID: required.DOOP_S3_ACCESS_KEY_ID,
      SECRET_ACCESS_KEY: required.DOOP_S3_SECRET_ACCESS_KEY,
      ENDPOINT: endpoint,
    },
  })
}

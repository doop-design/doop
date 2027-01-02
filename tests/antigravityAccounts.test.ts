import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { stubEnv, unstubAllEnvs } from './envStub.ts'
import { startAntigravityCliLogin } from '../server/models/antigravityCloudWorker.ts'
import {
  antigravityConnectEnabled,
  antigravityEnabledFor,
  antigravityStatusFor,
  beginAntigravityAuth,
  completeAntigravityAuth,
  disconnectAntigravity,
  updateAntigravitySettings,
} from '../server/models/antigravityAccounts.ts'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeFakeAgy(dir: string): string {
  const script = join(dir, 'fake-agy')
  writeFileSync(
    script,
    `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const args = process.argv.slice(2);
const home = process.env.HOME;

if (args[0] === 'login' && args[1] === '--no-browser') {
  process.stdout.write(
    'Open this URL in a browser to sign in with Google:\\n\\n' +
    '  https://accounts.google.com/o/oauth2/auth?client_id=test&state=xyz\\n\\n' +
    'Paste the authorization code (or full callback URL) and press enter:\\n'
  );
  const rl = readline.createInterface({ input: process.stdin });
  rl.once('line', (line) => {
    const value = line.trim();
    if (value === 'bad-code') {
      process.stderr.write('Error: token exchange failed: oauth2: "invalid_grant" https://accounts.google.com/secret?x=1\\n');
      process.exit(1);
    }
    const geminiDir = path.join(home, '.gemini');
    fs.mkdirSync(geminiDir, { recursive: true });
    fs.writeFileSync(path.join(geminiDir, 'token.json'), JSON.stringify({ code: value }));
    process.exit(0);
  });
  return;
}

if (args[0] === 'logout') {
  const geminiDir = path.join(home, '.gemini');
  fs.rmSync(geminiDir, { recursive: true, force: true });
  process.exit(0);
}

if (args[0] === 'acp') {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    const msg = JSON.parse(line);
    if (msg.id === 1) {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } },
      }) + '\\n');
    } else if (msg.id === 2) {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        result: {
          sessionId: 'sess-1',
          models: {
            availableModels: [
              { modelId: 'gemini-4-neon-low', name: 'Gemini Neon (Low)' },
              { modelId: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
              { modelId: 'gemini-helium-medium', name: 'Gemini Helium (Medium)' },
            ],
          },
          configOptions: [
            { id: 'model', currentValue: 'gemini-4-neon', options: [{ value: 'gemini-4-neon', name: 'Gemini Neon' }, { value: 'gemini-helium', name: 'Gemini Helium' }] },
          ],
          _meta: { antigravity: { tier: { name: 'Google AI Pro' } } },
        },
      }) + '\\n');
    }
  });
  return;
}

process.exit(2);
`,
  )
  chmodSync(script, 0o755)
  return script
}

afterEach(() => {
  unstubAllEnvs()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('startAntigravityCliLogin', () => {
  it('prints Google OAuth URL, writes credentials to isolated HOME, rejects bad input, and supports cancel', async () => {
    const root = makeTempDir('doop-agy-cli-')
    const agy = makeFakeAgy(root)
    const home = join(root, 'user-home')

    const pending = await startAntigravityCliLogin(home, { executable: agy, args: [] })
    expect(pending.url).toBe('https://accounts.google.com/o/oauth2/auth?client_id=test&state=xyz')
    await expect(pending.complete('line1\nline2')).rejects.toThrow(/invalid characters/i)
    await pending.complete('good-code')
    expect(JSON.parse(readFileSync(join(home, '.gemini', 'token.json'), 'utf8'))).toEqual({ code: 'good-code' })

    const failing = await startAntigravityCliLogin(home, { executable: agy, args: [] })
    await expect(failing.complete('bad-code')).rejects.toThrow(/Google sign-in failed:.*invalid_grant/i)
    const retry = await startAntigravityCliLogin(home, { executable: agy, args: [] })
    await expect(retry.complete('bad-code')).rejects.not.toThrow(/https:\/\//i)

    const cancelled = await startAntigravityCliLogin(home, { executable: agy, args: [] })
    cancelled.cancel()
    await expect(cancelled.complete('after-cancel')).rejects.toThrow(/expired/i)
  })

  it('forwards proxy env vars and keeps loopback addresses in NO_PROXY', async () => {
    const root = makeTempDir('doop-agy-proxy-')
    const script = join(root, 'fake-agy-env')
    const home = join(root, 'user-home')
    writeFileSync(
      script,
      `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
process.stdout.write('https://accounts.google.com/o/oauth2/auth?client_id=test&state=proxy\\n');
const rl = readline.createInterface({ input: process.stdin });
rl.once('line', () => {
  fs.mkdirSync(process.env.HOME, { recursive: true });
  fs.writeFileSync(
    path.join(process.env.HOME, 'env.json'),
    JSON.stringify({
      HTTPS_PROXY: process.env.HTTPS_PROXY,
      http_proxy: process.env.http_proxy,
      NO_PROXY: process.env.NO_PROXY,
      no_proxy: process.env.no_proxy,
      NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS,
      NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY,
    }),
  );
  process.exit(0);
});
`,
    )
    chmodSync(script, 0o755)
    stubEnv('HTTPS_PROXY', 'http://proxy.internal:8443')
    stubEnv('http_proxy', 'http://proxy.internal:8080')
    stubEnv('NO_PROXY', 'internal.example')
    stubEnv('no_proxy', undefined)
    stubEnv('NODE_EXTRA_CA_CERTS', '/etc/ssl/custom-ca.pem')
    stubEnv('NODE_USE_ENV_PROXY', '1')

    const pending = await startAntigravityCliLogin(home, { executable: script, args: [] })
    await pending.complete('ok-code')
    const recorded = JSON.parse(readFileSync(join(home, 'env.json'), 'utf8')) as Record<string, string>
    expect(recorded.HTTPS_PROXY).toBe('http://proxy.internal:8443')
    expect(recorded.http_proxy).toBe('http://proxy.internal:8080')
    expect(recorded.NODE_EXTRA_CA_CERTS).toBe('/etc/ssl/custom-ca.pem')
    expect(recorded.NODE_USE_ENV_PROXY).toBe('1')
    expect(recorded.NO_PROXY?.split(',')).toEqual(['internal.example', '127.0.0.1', 'localhost'])
    expect(recorded.no_proxy?.split(',')).toEqual(['internal.example', '127.0.0.1', 'localhost'])
  })
})

describe('antigravityAccounts lifecycle and isolation', () => {
  it('connects, updates model/effort/toggle, isolates users, and disconnects cleanly', async () => {
    const root = makeTempDir('doop-agy-acct-')
    const agy = makeFakeAgy(root)
    const dataDir = join(root, 'data')
    stubEnv('AGY_BIN', agy)
    stubEnv('DOOP_ANTIGRAVITY_DATA_DIR', dataDir)
    stubEnv('ANTIGRAVITY_CONNECT_DISABLED', 'false')

    expect(antigravityConnectEnabled()).toBe(true)

    const aliceStart = await beginAntigravityAuth('alice-id')
    expect(aliceStart.url).toContain('https://accounts.google.com/o/oauth2/auth')
    await completeAntigravityAuth('alice-id', 'alice-code')

    const bobStart = await beginAntigravityAuth('bob-id')
    expect(bobStart.url).toContain('https://accounts.google.com/o/oauth2/auth')
    await completeAntigravityAuth('bob-id', 'bob-code')

    const aliceHash = createHash('sha256').update('alice-id').digest('hex').slice(0, 32)
    const bobHash = createHash('sha256').update('bob-id').digest('hex').slice(0, 32)
    expect(aliceHash).not.toBe(bobHash)
    expect(JSON.parse(readFileSync(join(dataDir, aliceHash, 'home', '.gemini', 'token.json'), 'utf8'))).toEqual({
      code: 'alice-code',
    })
    expect(JSON.parse(readFileSync(join(dataDir, bobHash, 'home', '.gemini', 'token.json'), 'utf8'))).toEqual({
      code: 'bob-code',
    })

    expect(await antigravityEnabledFor('alice-id')).toBe(true)
    const aliceStatus = await antigravityStatusFor('alice-id')
    expect(aliceStatus).toMatchObject({
      enabled: true,
      tier: 'Google AI Pro',
      model: 'gemini-4-neon',
      effort: 'high',
    })
    expect(aliceStatus?.managed).toBeUndefined()

    await updateAntigravitySettings('alice-id', { model: 'gemini-helium' })
    expect(await antigravityStatusFor('alice-id')).toMatchObject({
      enabled: true,
      model: 'gemini-helium',
      effort: 'medium',
    })

    await updateAntigravitySettings('alice-id', { enabled: false })
    expect(await antigravityEnabledFor('alice-id')).toBe(false)
    expect(await antigravityStatusFor('alice-id')).toMatchObject({ enabled: false })

    await disconnectAntigravity('alice-id')
    expect(existsSync(join(dataDir, aliceHash))).toBe(false)
    expect(await antigravityEnabledFor('alice-id')).toBe(false)
    expect(await antigravityEnabledFor('bob-id')).toBe(true)
    expect(existsSync(join(dataDir, bobHash, 'home', '.gemini', 'token.json'))).toBe(true)
  })
})

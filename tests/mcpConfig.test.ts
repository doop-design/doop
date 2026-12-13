import { describe, expect, it } from 'vitest'
import { withEntry } from '../vscode-extension/src/mcpConfig.ts'

/* "Connect Coding Agents…" writes Doop's entry into an agent's own JSON config
   (vscode-extension/src/mcpConfig.ts). Every other key in that file belongs to
   the person or to the agent, and a rewrite that drops one is a broken agent
   after a connect. The shapes differ per client: `mcpServers.doop` for most,
   `mcp.servers.doop` for OpenCode 2. */

const doop = { type: 'remote', url: 'https://doop.design/mcp' }

describe('withEntry', () => {
  it('adds the entry under a one-key path and keeps the other servers', () => {
    const before = { mcpServers: { other: { url: 'x' } }, theme: 'dark' }
    expect(withEntry(before, ['mcpServers', 'doop'], doop)).toEqual({
      mcpServers: { other: { url: 'x' }, doop },
      theme: 'dark',
    })
  })

  it('nests through several keys, creating each level', () => {
    expect(withEntry({}, ['mcp', 'servers', 'doop'], doop)).toEqual({ mcp: { servers: { doop } } })
    expect(withEntry({ mcp: { other: true } }, ['mcp', 'servers', 'doop'], doop)).toEqual({
      mcp: { other: true, servers: { doop } },
    })
  })

  it('replaces a previous entry rather than duplicating it', () => {
    const once = withEntry({}, ['mcpServers', 'doop'], { url: 'old' })
    expect(withEntry(once, ['mcpServers', 'doop'], { url: 'new' })).toEqual({ mcpServers: { doop: { url: 'new' } } })
  })

  it('replaces an entry whose transport changed instead of leaving both', () => {
    /* a client that had Doop as a stdio server must not end up with command and
       url in the same entry: that configures a process and a URL at once */
    const stdio = { command: 'npx', args: ['-y', 'doop-mcp'] }
    const once = withEntry({ mcpServers: { doop: stdio } }, ['mcpServers', 'doop'], {
      type: 'http',
      url: 'https://doop.design/mcp',
    })
    expect(once).toEqual({ mcpServers: { doop: { type: 'http', url: 'https://doop.design/mcp' } } })
  })

  it('leaves the input untouched', () => {
    const before = { mcpServers: {} }
    withEntry(before, ['mcpServers', 'doop'], doop)
    expect(before).toEqual({ mcpServers: {} })
  })

  it('replaces a non-object it finds on the way instead of throwing', () => {
    for (const junk of ['x', 1, null, []])
      expect(withEntry({ mcp: junk }, ['mcp', 'servers', 'doop'], doop)).toEqual({
        mcp: { servers: { doop } },
      })
  })
})

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import JSZip from 'jszip'

const root = join(import.meta.dirname, '..', 'claude-plugin')
const MANIFEST = '.claude-plugin/plugin.json'
const plugin = JSON.parse(await readFile(join(root, MANIFEST), 'utf8'))
const marketplace = JSON.parse(await readFile(join(root, '../.claude-plugin/marketplace.json'), 'utf8'))
const { mcpServers } = JSON.parse(await readFile(join(root, '.mcp.json'), 'utf8'))
if (!marketplace.plugins.some((entry) => entry.name === plugin.name && entry.source === './claude-plugin'))
  throw new Error('The Doop marketplace must point to the plugin folder.')
if (
  Object.keys(mcpServers).length !== 1 ||
  mcpServers.doop?.type !== 'http' ||
  mcpServers.doop.url !== 'https://doop.design/mcp/claude'
)
  throw new Error('The plugin must use only the Doop Cloud design connector.')

const zip = new JSZip()
const date = new Date('2000-01-01T00:00:00Z')
for (const file of [MANIFEST, '.mcp.json', 'README.md', 'LICENSE', 'assets/logo.png', 'skills/design/SKILL.md']) {
  zip.file(file, await readFile(join(root, file)), { date, createFolders: false })
}
const output = join(root, 'dist', 'doop.zip')
await mkdir(join(root, 'dist'), { recursive: true })
await writeFile(output, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
console.log(`Built claude-plugin/dist/doop.zip (Doop ${plugin.version})`)

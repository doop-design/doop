import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ListToolsRequestSchema, type JSONRPCMessage, type ListToolsResult } from '@modelcontextprotocol/sdk/types.js'
import { embedsPreview } from '../chatgptApp.ts'
import { hasStaticMcpTools } from '../extensions.ts'
import { signalsEnabled } from '../glassray.ts'
import packageJson from '../../package.json' with { type: 'json' }

type Builder = (owner?: string, ownerId?: string, clientName?: string) => McpServer

// The SDK defaults a missing revision to March 2025. Unknown revisions and
// parameterized discovery stay on the full path, including pagination.
const revisions = new Set(['2025-03-26', '2025-06-18', '2025-11-25'])
const lists = new Map<string, ListToolsResult | Promise<ListToolsResult>>()

function eligible() {
  if (hasStaticMcpTools() && !signalsEnabled()) return true
  lists.clear()
  return false
}

function freeze(value: unknown) {
  if (!value || typeof value !== 'object') return
  for (const child of Object.values(value)) freeze(child)
  Object.freeze(value)
}

// Ask the SDK for its definitions without a second HTTP exchange. The outer
// transport still validates the caller's revision and owns the response ID.
async function generate(build: Builder, preview: boolean) {
  const server = build(undefined, undefined, preview ? 'ChatGPT' : undefined)
  const [client, transport] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(transport)
    await client.start()
    const message = await new Promise<JSONRPCMessage>((resolve, reject) => {
      client.onmessage = resolve
      client.onerror = reject
      client.onclose = () => reject(new Error('MCP tool list closed before reply'))
      client.send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }).catch(reject)
    })
    if (!('result' in message) || !Array.isArray(message.result.tools)) throw new Error('Could not build MCP tool list')
    // Detach schema metadata from live registrations before freezing the JSON.
    const result: ListToolsResult = JSON.parse(JSON.stringify(message.result))
    freeze(result)
    return result
  } finally {
    await server.close()
  }
}

/** Only for authenticated, single tools/list requests. Each response still
 * gets the SDK's own validation, ID handling and transport lifecycle. */
export function catalogServer(body: unknown, version = '2025-03-26', clientName: string | undefined, build: Builder) {
  if (!body || typeof body !== 'object' || !('method' in body) || body.method !== 'tools/list') return
  if (!eligible()) return
  if (
    !revisions.has(version) ||
    !('id' in body) ||
    (typeof body.id !== 'string' && typeof body.id !== 'number') ||
    !('jsonrpc' in body) ||
    body.jsonrpc !== '2.0'
  )
    return
  if (
    'params' in body &&
    (!body.params || typeof body.params !== 'object' || Array.isArray(body.params) || Object.keys(body.params).length)
  )
    return
  const preview = embedsPreview(clientName)
  const key = version + (preview ? ':preview' : ':plain')
  const server = new McpServer({ name: 'doop-canvas', version: packageJson.version }, { capabilities: { tools: {} } })
  server.server.setRequestHandler(ListToolsRequestSchema, () => {
    // An extension may have been installed while the transport connected.
    if (!eligible()) throw new Error('MCP tool configuration changed, retry tools/list')
    const existing = lists.get(key)
    if (existing) return existing
    // Do not retain a request's async context in a settled promise.
    const filling = generate(build, preview).then(
      (result) => {
        if (lists.get(key) === filling) lists.set(key, result)
        return result
      },
      (error: unknown) => {
        if (lists.get(key) === filling) lists.delete(key)
        throw error
      },
    )
    lists.set(key, filling)
    return filling
  })
  return server
}

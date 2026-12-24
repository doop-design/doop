import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Canvas } from '../shared/types'
import type { ComponentCapture } from '../shared/storybookAcquire'
import { buildKit } from '../shared/storybookKit'
import type { StorybookRunResult, StorybookSourceView } from '../shared/storybookSource'
import { Client, startServer, type Server } from './harness.ts'

/*
 * The Storybook import on a real server and database: what the CLI does (an agent key, plain
 * JSON-RPC to /mcp with captures, no MCP client library), the source kept in storybook_sources
 * across a restart of the reads, and the import section's routes.
 */

let server: Server
let owner: Client
let outsider: Client
const actor = !!process.env.DURABLE_ACTORS_CONTROL_PLANE_URL

beforeAll(async () => {
  server = await startServer({ CANVAS_ACTORS_SIGNUP_CAP: actor ? '1' : '0' })
  owner = await new Client(server).signUp('storybook@test.dev', 'Story Owner')
  outsider = await new Client(server).signUp('storybook-outsider@test.dev', 'Outsider')
}, 60_000)

afterAll(() => server?.stop())

async function reopen(env: Record<string, string> = {}) {
  await server.settleWrites()
  await server.stop({ keepData: true })
  server = await startServer(env, server.dataDir)
}

const capture = {
  title: 'UI/Badge',
  name: 'Badge',
  storyId: 'ui-badge--default',
  codePath: 'src/ui/badge.tsx',
  props: [{ name: 'tone', arg: 'tone', kind: 'enum', options: ['neutral', 'success'], default: 'neutral' }],
  texts: [{ name: 'label', arg: 'label', value: 'New' }],
  base: {
    html: '<span class="badge bg-neutral">New</span>',
    rules: [
      '.badge { padding: 2px 8px; border-radius: var(--radius); }',
      '.bg-neutral { background: var(--muted); }',
      '.bg-success { background: var(--success); }',
    ],
    vars: { '--radius': '6px', '--muted': '#f4f4f5', '--success': '#16a34a' },
    fontFaces: [],
    text: {},
    width: 40,
    height: 20,
    warnings: [],
  },
  variants: [
    {
      prop: 'tone',
      value: 'success',
      capture: {
        html: '<span class="badge bg-success">New</span>',
        rules: [
          '.badge { padding: 2px 8px; border-radius: var(--radius); }',
          '.bg-success { background: var(--success); }',
        ],
        vars: {},
        fontFaces: [],
        text: {},
        width: 40,
        height: 20,
        warnings: [],
      },
    },
  ],
  warnings: [],
}

/** One JSON-RPC call to /mcp, as a script with an agent key makes it. */
async function rpc(key: string, name: string, args: Record<string, unknown>) {
  const res = await fetch(`${server.base}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: { agent_name: 'doop-storybook', ...args } },
    }),
  })
  expect(res.status).toBe(200)
  const body = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } }
  return { text: body.result.content[0]!.text, isError: !!body.result.isError }
}

it('imports what a script sends over /mcp with an agent key, and keeps the source for sync', async () => {
  const canvas: Canvas = await (await owner.post('/api/canvases', { name: 'Kit' })).json()
  const { secret } = (await (await owner.post('/api/agent-keys', { name: 'CI' })).json()) as { secret: string }

  const imported = await rpc(secret, 'import_storybook', {
    canvas_id: canvas.id,
    url: 'http://localhost:6006/',
    captures: [capture],
  })
  expect(imported.isError).toBe(false)
  const job = JSON.parse(imported.text)
  expect(job.state).toBe('done')
  expect(job.result.components[0]).toMatchObject({ title: 'UI/Badge', outcome: 'created' })
  expect(job.result.tokens.created).toEqual(expect.arrayContaining(['--muted', '--success']))

  const listed = await rpc(secret, 'list_components', { canvas_id: canvas.id })
  expect(listed.text).toContain('Badge(tone: neutral|success = neutral, label: text)')

  /* the source, from the database, as the import section reads it */
  const { sources } = (await (await owner.get(`/api/canvases/${canvas.id}/storybook/sources`)).json()) as {
    sources: StorybookSourceView[]
  }
  expect(sources).toHaveLength(1)
  expect(sources[0]).toMatchObject({ url: 'http://localhost:6006/', components: [{ title: 'UI/Badge' }] })
  expect(sources[0]!.components[0]!.componentId).toBeTruthy()
  expect(sources[0]!.lastResult?.components[0]?.outcome).toBe('created')

  /* the same captures again: nothing to send */
  const again = JSON.parse(
    (await rpc(secret, 'import_storybook', { canvas_id: canvas.id, url: 'http://localhost:6006', captures: [capture] }))
      .text,
  )
  expect(again.result.components[0].outcome).toBe('unchanged')
})

function story(name: string): ComponentCapture {
  return {
    name,
    title: `UI/${name}`,
    storyId: name.toLowerCase(),
    props: [],
    texts: [],
    base: {
      html: `<span>${name}</span>`,
      rules: [],
      vars: {},
      text: {},
      fontFaces: [],
      width: 40,
      height: 20,
      warnings: [],
    },
    variants: [],
    warnings: [],
  }
}

it.each([
  { fault: 'link', first: 'warm' },
  { fault: 'link', first: 'cold' },
  { fault: 'result', first: 'warm' },
])('recovers a failed $fault write with a $first retry', { timeout: 90_000 }, async ({ fault, first }) => {
  const canvas: Canvas = await (await owner.post('/api/canvases', { name: 'Interrupted' })).json()
  expect(canvas.frameStore ?? 'server').toBe(actor ? 'actor' : 'server')
  const path = `/api/canvases/${canvas.id}`
  const { component: mine } = await (
    await owner.post(path + '/components', { name: 'Badge', html: '<b>Mine</b>' })
  ).json()
  const { secret } = await (await owner.post('/api/agent-keys', { name: 'Recovery' })).json()
  const captures = ['Chip', 'Button', 'Badge'].map(story)
  const [chip, button] = buildKit(captures).components
  const run = () => rpc(secret, 'import_storybook', { canvas_id: canvas.id, url: 'http://localhost:6006/', captures })

  // Reject only the second link, or only the final result after both links have landed.
  const check = fault === 'link' ? "components->1->>'componentId' is null" : 'last_result is null'
  await server.sql(
    `alter table storybook_sources add constraint interrupt check (canvas_id <> '${canvas.id}' or ${check})`,
  )
  const failed = await run()
  await server.sql('alter table storybook_sources drop constraint interrupt')
  expect(failed.isError).toBe(true)
  expect(failed.text).toContain('Storybook import failed')

  let chipId: string | undefined
  let buttonId: string | undefined
  async function inspect() {
    await server.settleWrites()
    const { components = [] }: Canvas = await (await owner.get(path)).json()
    const { sources }: { sources: StorybookSourceView[] } = await (await owner.get(path + '/storybook/sources')).json()
    expect(sources).toHaveLength(1)
    const links = sources[0]!.components
    chipId ??= links[0]?.componentId
    expect(chipId).toBeTruthy()
    if (fault === 'result') {
      buttonId ??= links[1]?.componentId
      expect(buttonId).toBeTruthy()
    }
    expect(links.map(({ title, componentId, hash }) => [title, componentId, hash])).toEqual([
      ['UI/Chip', chipId, chip!.hash],
      ['UI/Button', buttonId, buttonId ? button!.hash : undefined],
      ['UI/Badge', undefined, undefined],
    ])
    const rows = await server.sql(`select components from storybook_sources where canvas_id = '${canvas.id}'`)
    expect(rows).toEqual([{ components: links }])
    const definitions = components.map(({ id, name, rev }) => ({ id, name, rev }))
    expect
      .soft(definitions.sort((a, b) => a.name.localeCompare(b.name)))
      .toEqual([
        { id: mine.id, name: 'Badge', rev: 1 },
        ...(buttonId ? [{ id: buttonId, name: 'Button', rev: 1 }] : []),
        { id: chipId, name: 'Chip', rev: 1 },
      ])
  }
  async function retry() {
    const response = await run()
    expect(response.isError).toBe(false)
    const { result }: { result: StorybookRunResult } = JSON.parse(response.text)
    const expected = buttonId ? 'unchanged' : 'created'
    buttonId ??= result.components[1]?.componentId
    expect(result.components).toMatchObject([
      { title: 'UI/Chip', outcome: 'unchanged', componentId: chipId },
      { title: 'UI/Button', outcome: expected, componentId: buttonId },
      { title: 'UI/Badge', outcome: 'skipped' },
    ])
    expect(buttonId).toBeTruthy()
    await inspect()
  }
  await inspect()
  if (first === 'warm') await retry()
  await reopen()
  await inspect()
  await retry()
  await reopen()
  await inspect()
  await retry()
})

it(
  'retries a refused create without claiming a component named like its reserved id',
  { timeout: 60_000 },
  async () => {
    const { id } = await (await owner.post('/api/canvases', { name: 'Refused' })).json()
    const path = `/api/canvases/${id}`
    const { secret } = await (await owner.post('/api/agent-keys', { name: 'Retry' })).json()
    const button = story('Button')
    const run = async (name: string) => {
      const response = await rpc(secret, 'import_storybook', {
        canvas_id: id,
        url: 'http://localhost:6006/',
        captures: [{ ...button, name }],
      })
      expect(response.isError).toBe(false)
      return JSON.parse(response.text).result.components[0]
    }
    // The component command refuses a name that is empty after cleaning.
    expect(await run('<>')).toMatchObject({ outcome: 'failed' })
    const rows = await server.sql(
      `select components->0->>'componentId' as id from storybook_sources where canvas_id = '${id}'`,
    )
    const reserved = rows[0]!.id
    expect(reserved).toBeTruthy()
    const source = async () => (await (await owner.get(path + '/storybook/sources')).json()).sources[0].components[0]
    expect(await source()).toEqual({ title: button.title })
    const { component: mine } = await (
      await owner.post(path + '/components', { name: reserved, html: '<b>Mine</b>' })
    ).json()
    await reopen()
    expect(await source()).toEqual({ title: button.title })
    expect(await run('Button')).toMatchObject({ outcome: 'created', componentId: reserved })
    expect(await source()).toMatchObject({ componentId: reserved, hash: buildKit([button]).components[0]!.hash })
    expect(await run('Button')).toMatchObject({ outcome: 'unchanged', componentId: reserved })
    const canvas: Canvas = await (await owner.get(path)).json()
    expect(canvas.components).toHaveLength(2)
    expect(canvas.components).toContainEqual(expect.objectContaining({ name: reserved, id: mine.id, rev: 1 }))
    expect((await owner.delete(path + '/components/' + reserved)).ok).toBe(true)
    expect(await source()).toEqual({ title: button.title })
    const recreated = await run('Button')
    expect(recreated.outcome).toBe('created')
    expect(recreated.componentId).not.toBe(reserved)
    expect((await source()).componentId).toBe(recreated.componentId)
  },
)

it.each(['reserved', 'created'])(
  'does not trust the old hash after changing a %s component',
  { timeout: 90_000 },
  async (state) => {
    const { id } = await (await owner.post('/api/canvases', { name: 'Changed capture' })).json()
    const path = `/api/canvases/${id}`
    const { secret } = await (await owner.post('/api/agent-keys', { name: 'Change' })).json()
    const a = { ...story('Button'), name: 'Button "Primary"' }
    a.base.html = '<span>First copy</span>'
    const b = { ...a, base: { ...a.base, html: '<span>Second copy</span>' } }
    const hash = (capture: ComponentCapture) => buildKit([capture]).components[0]!.hash
    const run = (capture: ComponentCapture) =>
      rpc(secret, 'import_storybook', { canvas_id: id, url: 'http://localhost:6006/', captures: [capture] })
    const link = async () => {
      const [row] = await server.sql(`select components->0 as pick from storybook_sources where canvas_id = '${id}'`)
      return row!.pick as StorybookSourceView['components'][number]
    }

    if (state === 'reserved') {
      // Name validation strips quotes. Force a refusal after reservation, then free the name for the retry.
      const { component } = await (
        await owner.post(path + '/components', { name: 'Button Primary', html: '<b>Mine</b>' })
      ).json()
      expect(JSON.parse((await run(a)).text).result.components[0].outcome).toBe('failed')
      expect((await owner.patch(path + '/components/' + component.id, { name: 'Mine' })).ok).toBe(true)
    } else {
      expect(JSON.parse((await run(a)).text).result.components[0].outcome).toBe('created')
    }
    const { componentId } = await link()
    expect(componentId).toBeTruthy()
    expect((await link()).hash).toBe(hash(a))
    await reopen()

    // Let B land but reject its hash. Neither A nor B is now a safe shortcut.
    await server.sql(
      `alter table storybook_sources add constraint interrupt check (components->0->>'hash' <> '${hash(b)}')`,
    )
    const failed = await run(b)
    await server.sql('alter table storybook_sources drop constraint interrupt')
    expect(failed.isError).toBe(true)
    await reopen()
    const definition = async () => {
      const canvas: Canvas = await (await owner.get(path)).json()
      return canvas.components!.find((def) => def.id === componentId)!
    }
    expect((await definition()).template).toContain('Second copy')
    expect.soft((await link()).hash).toBeUndefined()
    expect.soft(JSON.parse((await run(a)).text).result.components[0]).toMatchObject({ componentId, outcome: 'updated' })
    expect.soft((await definition()).template).toContain('First copy')
    const rev = (await definition()).rev
    await reopen()
    expect(await link()).toMatchObject({ componentId, hash: hash(a) })
    expect(JSON.parse((await run(a)).text).result.components[0]).toMatchObject({ componentId, outcome: 'unchanged' })
    expect(await definition()).toMatchObject({ rev, template: expect.stringContaining('First copy') })
  },
)

it.each([
  ['prop', 'prop name “id”'],
  ['table', 'cannot hold a <tr>'],
  ['budget', 'more than 1 MB of HTML to parse'],
])('keeps local edits after a %s refusal', { timeout: 60_000 }, async (problem, reason) => {
  const { id, frameStore } = await (await owner.post('/api/canvases', { name: 'Local edit' })).json()
  expect(frameStore ?? 'server').toBe(actor ? 'actor' : 'server')
  const path = `/api/canvases/${id}`
  const { secret } = await (await owner.post('/api/agent-keys', { name: 'Edit' })).json()
  const original = story('Button')
  if (problem === 'table') original.base.html = '<td>Button</td>'
  const run = async (capture: ComponentCapture) => {
    const response = await rpc(secret, 'import_storybook', {
      canvas_id: id,
      url: 'http://localhost:6006/',
      captures: [capture],
    })
    expect(response.isError).toBe(false)
    return JSON.parse(response.text).result.components[0]
  }
  const { componentId } = await run(original)
  const edited = await owner.patch(path + '/components/' + componentId, { find: '>Button<', replace: '>Local<' })
  expect(edited.ok).toBe(true)
  const { component } = await edited.json()
  expect(component.template).toContain('Local')
  const invalid = story('Button')
  if (problem === 'budget') {
    await reopen({ DOOP_WORK_BUDGET_PARSE_MB: '1' })
    invalid.base.html = `<span>${'text '.repeat(220_000)}</span>`
  } else if (problem === 'table') invalid.base.html = '<tr><td>Button</td></tr>'
  else invalid.props = [{ name: 'id', arg: 'id', kind: 'enum', options: ['a', 'b'], values: ['a', 'b'], default: 'a' }]
  const refused = await run(invalid)
  expect(refused.outcome).toBe('failed')
  expect(refused.notes.join(' ')).toContain(reason)
  await reopen()
  const { sources } = await (await owner.get(path + '/storybook/sources')).json()
  expect.soft(sources[0].components[0]).toMatchObject({ componentId, hash: buildKit([original]).components[0]!.hash })
  expect.soft(await run(original)).toMatchObject({ componentId, outcome: 'unchanged' })
  const canvas: Canvas = await (await owner.get(path)).json()
  expect(canvas.components).toMatchObject([{ id: componentId, rev: component.rev, template: component.template }])
  expect(canvas.frames.find((frame) => frame.id === component.mainFrameId)?.html).toContain('Local')
})

it('guards the import section’s routes', async () => {
  const canvas: Canvas = await (await owner.post('/api/canvases', { name: 'Guarded' })).json()
  expect((await outsider.get(`/api/canvases/${canvas.id}/storybook/sources`)).status).toBe(403)
  const empty = await owner.post(`/api/canvases/${canvas.id}/storybook/import`, {
    url: 'https://sb.example.com',
    components: [],
  })
  expect(empty.status).toBe(400)
  /* a private address is never fetched by the server */
  const local = await owner.post(`/api/canvases/${canvas.id}/storybook/discover`, { url: 'http://127.0.0.1:6006/' })
  expect(local.status).toBe(400)
  expect(((await local.json()) as { error: string }).error).toContain('CLI')
  expect((await owner.get(`/api/canvases/${canvas.id}/storybook/jobs/nope`)).status).toBe(404)
})

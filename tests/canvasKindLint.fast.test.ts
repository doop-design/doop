import { rm } from 'node:fs/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type Diagnostic, lint, reportsIn, scratchRepo } from './lintHarness.ts'

/**
 * Server code does not ask whether a canvas is kept in Postgres or in an actor
 * (.context/reference/canvas-actors.md, Backends): the `eslint-js/no-restricted-syntax` selectors in .oxlintrc.json
 * that report it, run as `bun run lint` runs them.
 */

const RULE = ['eslint-js(no-restricted-syntax)']

const ASKS = `import { isActorCanvas } from './actorFrames.ts'
export { isActorCanvas } from './actorFrames.ts'
declare const canvas: { id: string; frameStore?: 'actor' }
declare const found: typeof canvas | undefined
declare function use(...args: unknown[]): string
export const a = isActorCanvas(canvas.id)
export const b = { onActor: isActorCanvas }
export const c = canvas.frameStore === 'actor'
export const d = found?.frameStore !== 'actor'
export const e = 'actor' === canvas.frameStore
export const f = canvas.frameStore ? 1 : 2
export const g = !canvas.frameStore
export const h = canvas.frameStore && use()
if (found?.frameStore) use()
switch (canvas.frameStore) {
  default:
}
const { frameStore } = canvas
export const i = frameStore === 'actor'
export const j = found ? canvas.frameStore === 'actor' : false
export const k = !!found && found.frameStore === 'actor'
`
const ASKING_LINES = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 19, 20, 21]

const QUIET = `import { backendNamed, backendOf } from './canvasBackend.ts'
declare const canvas: { id: string; frameStore?: 'actor' }
declare const found: typeof canvas | undefined
declare const t: { canvases: { frameStore: unknown } }
declare function eq(column: unknown, value: string): unknown
export const a = backendOf(canvas.id)
export const b = backendNamed(canvas.frameStore)
export const c = backendNamed(found?.frameStore)
export const d = canvas.frameStore ?? 'server'
export const e = { frameStore: 'actor' }
export const f = eq(t.canvases.frameStore, 'actor')
export const g = backendNamed(found ? found.frameStore : undefined)
export const h = backendNamed(found ? undefined : canvas.frameStore)
export const i = backendNamed(found && found.frameStore)
`

const ENV_READ = 'export const port = process.env.PORT\n'

let scratch = ''
let diagnostics: Diagnostic[] = []
const lines = (file: string) =>
  reportsIn(diagnostics, file, RULE)
    .map((report) => Number.parseInt(report, 10))
    .sort((a, b) => a - b)

const BACKENDS = ['server/actorProbe.ts', 'server/canvasBackend.ts', 'server/postgresBackend.ts']
/* the exemption is by path: a file of a backend's name elsewhere is ordinary code */
const ORDINARY = ['server/probe.ts', 'server/db/writes/probe.ts', 'server/realtime/actorProbe.ts']

beforeAll(async () => {
  scratch = await scratchRepo([
    ...ORDINARY.map((file) => [file, ASKS] as const),
    ...BACKENDS.map((file) => [file, `${ASKS}${ENV_READ}`] as const),
    ['server/quiet.ts', QUIET],
    ['tests/probe.ts', ASKS],
    [
      'server/allowed.ts',
      `declare const canvas: { frameStore?: 'actor' }
// oxlint-disable-next-line eslint-js/no-restricted-syntax -- a reason
export const a = canvas.frameStore === 'actor'
// oxlint-disable-next-line eslint-js/no-restricted-syntax -- nothing to allow any more
export const b = 1
`,
    ],
  ])
  diagnostics = lint(`${scratch}/repo`)
}, 60_000)

afterAll(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true })
})

describe('asking which kind of canvas it is', () => {
  it.each(ORDINARY)('is reported in %s', (file) => {
    expect(lines(file)).toEqual(ASKING_LINES)
    for (const report of reportsIn(diagnostics, file, RULE)) expect(report).toContain('backendOf(canvasId)')
  })

  it.each(BACKENDS)('is allowed in %s, reading process.env is not', (file) => {
    expect(lines(file)).toEqual([ASKS.split('\n').length])
    expect(reportsIn(diagnostics, file, RULE)[0]).toContain('server/env.ts')
  })

  it('is allowed outside the server', () => expect(lines('tests/probe.ts')).toEqual([]))

  it('leaves finding the backend, passing the value on, SQL and labels alone', () =>
    expect(lines('server/quiet.ts')).toEqual([]))

  it('can be allowed on a line, for as long as the line asks', () => {
    expect(lines('server/allowed.ts')).toEqual([])
    const unused = diagnostics.filter((d) => d.filename === 'server/allowed.ts' && d.code === undefined)
    expect(unused.map((d) => d.line)).toEqual([4])
  })
})

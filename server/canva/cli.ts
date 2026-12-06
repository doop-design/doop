import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { MAX_CANVA_FRAMES } from '../../shared/canvaLimits.ts'
import { fetchPinnedPublicUrl } from '../publicUrl.ts'

const runFile = promisify(execFile)
const designIdSchema = z.string().regex(/^D[A-Za-z0-9_-]{6,63}$/)
const jobIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/)
const address = z.url({ protocol: /^https$/ }).refine((value) => {
  const url = new URL(value)
  return !url.username && !url.password && !url.port
})
const design = z.object({
  id: designIdSchema,
  title: z.string().optional(),
  urls: z.object({
    edit_url: address.refine((value) => new URL(value).hostname === 'www.canva.com'),
  }),
})
const envelope = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({ ok: z.literal(false), error: z.object({ code: z.string(), message: z.string().optional() }) }),
])
const failure = z.object({ status: z.literal('failed'), error: z.object({ code: z.string() }).optional() })
const running = z.object({ status: z.literal('in_progress'), id: jobIdSchema })
const exportSuccess = z.object({ status: z.literal('success'), urls: z.array(address).length(1) })
const importSuccess = z.object({ status: z.literal('success'), result: z.object({ designs: z.tuple([design]) }) })
const exportJob = z.discriminatedUnion('status', [running, failure, exportSuccess])
const importJob = z.discriminatedUnion('status', [running, failure, importSuccess])
const MAX_BYTES = 50 * 1024 * 1024
const MIME_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

export class CanvaError extends Error {}

export function canvaDesignId(value: string): string {
  const input = value.trim()
  const id = designIdSchema.safeParse(input)
  if (id.success) return id.data
  const url = URL.parse(input)
  if (
    url?.protocol === 'https:' &&
    !url.port &&
    !url.username &&
    !url.password &&
    (url.hostname === 'www.canva.com' || url.hostname === 'canva.com')
  ) {
    const [, kind, candidate] = url.pathname.split('/')
    const parsed = designIdSchema.safeParse(candidate)
    if (kind === 'design' && parsed.success) return parsed.data
  }
  throw new CanvaError('Enter a Canva design ID or a canva.com/design link.')
}

function rejected(code: string): CanvaError {
  const label = /^[A-Za-z0-9_-]{1,80}$/.test(code) ? code : 'unknown'
  return new CanvaError(
    `Canva rejected the request (${label}). Check the Canva CLI login, design access and PowerPoint availability.`,
  )
}

/** Run the official CLI with its own login. Never read or disclose cached tokens,
 * subprocess stderr, raw API errors, or Canva's signed download URLs. */
async function api(args: string[], deadline = Date.now() + 20_000) {
  const left = deadline - Date.now()
  if (left <= 0) throw new CanvaError('Canva did not finish the conversion in time. Check Canva before trying again.')
  let stdout: string
  try {
    ;({ stdout } = await runFile('canva', ['api', ...args], {
      timeout: Math.min(left, 65_000),
      maxBuffer: 2 * 1024 * 1024,
    }))
  } catch (error) {
    const result = z.object({ stdout: z.string() }).safeParse(error)
    if (!result.success || !result.data.stdout) {
      throw new CanvaError(
        'Could not run the Canva CLI. Confirm it is installed and signed in for the Doop server user.',
      )
    }
    stdout = result.data.stdout
  }
  let payload: unknown
  try {
    payload = JSON.parse(stdout)
  } catch {
    throw new CanvaError('The Canva CLI returned an unrecognized response.')
  }
  const result = envelope.safeParse(payload)
  if (!result.success) throw new CanvaError('The Canva CLI returned an unrecognized response.')
  if (!result.data.ok) throw rejected(result.data.error.code)
  return result.data.data
}

async function finishJob<
  T extends { status: 'in_progress'; id: string } | { status: 'success' } | z.infer<typeof failure>,
>(group: string, parse: (reply: unknown) => T, start: string[]) {
  const deadline = Date.now() + 120_000
  const data = z.object({ job: z.unknown() })
  let job = parse(data.parse(await api([group, 'create', ...start], deadline)).job)
  for (let i = 0; job.status === 'in_progress' && Date.now() < deadline; i++) {
    await delay(Math.min(8_000, 750 * 2 ** i, deadline - Date.now()))
    job = parse(data.parse(await api([group, 'get', job.id], deadline)).job)
  }
  if (job.status === 'failed') throw rejected(job.error?.code ?? 'conversion_failed')
  if (job.status !== 'success')
    throw new CanvaError('Canva did not finish the conversion in time. Check Canva before trying again.')
  return job
}

async function downloadPptx(href: string): Promise<Buffer> {
  const url = new URL(href)
  if (url.hostname !== 'export-download.canva.com') throw new CanvaError('Canva returned an unexpected download host.')
  const response = await fetchPinnedPublicUrl(url, { signal: AbortSignal.timeout(50_000) })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_BYTES) {
    await response.body?.cancel().catch(() => {})
    throw new CanvaError('Canva’s PowerPoint download failed or exceeded 50 MB.')
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_BYTES) {
      await reader.cancel().catch(() => {})
      throw new CanvaError('Canva’s PowerPoint download exceeded 50 MB.')
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

export async function downloadCanvaDesign(id: string, pages?: number[]): Promise<Buffer> {
  const job = await finishJob('exports', exportJob.parse, [
    '--design-id',
    designIdSchema.parse(id),
    '--format',
    'pptx',
    ...(pages?.length ? ['--format-pages', pages.join(',')] : []),
  ])
  const [href] = exportSuccess.parse(job).urls
  if (!href) throw new CanvaError('Canva returned no PowerPoint file.')
  return downloadPptx(href)
}

export async function uploadCanvaDesign(bytes: Buffer, title: string) {
  if (bytes.length > MAX_BYTES) throw new CanvaError('This PowerPoint exceeds 50 MB. Export fewer frames at a time.')
  const dir = await mkdtemp(join(tmpdir(), 'doop-canva-'))
  try {
    const file = join(dir, 'design.pptx')
    await writeFile(file, bytes, { mode: 0o600 })
    const job = await finishJob('design-imports', importJob.parse, [
      '--file',
      file,
      '--mime-type',
      MIME_TYPE,
      `--title=${title}`,
    ])
    const [result] = importSuccess.parse(job).result.designs
    return { designId: result.id, editUrl: result.urls.edit_url }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const canvaPages = z.object({
  items: z.array(
    z.object({
      page_number: z.int().positive(),
      dimensions: z.object({ width: z.int().positive(), height: z.int().positive() }),
    }),
  ),
})

/** This metadata API is in preview. If unavailable, the PowerPoint dimensions still work. */
export async function readCanvaPageSizes(id: string, pages?: number[]) {
  const offset = pages?.[0] ?? 1
  const data = canvaPages.parse(
    await api(['designs', 'list-pages', id, '--offset', String(offset), '--limit', String(MAX_CANVA_FRAMES + 1)]),
  )
  const sizes = data.items.filter((page) => !pages || pages.includes(page.page_number)).map((page) => page.dimensions)
  return !pages || sizes.length === pages.length ? sizes : undefined
}

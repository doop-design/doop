import { eq } from 'drizzle-orm'
import { beforeEach, expect, it, vi } from 'vitest'
import type { ComponentDef } from '../shared/components.ts'
import { blankComponent } from '../shared/framePipeline.ts'

/* What get_canvas says of each frame is kept on the frame's row (server/htmlSummary.ts), so a canvas
   out of memory answers without reading its frames' HTML. The answer has to be the one the HTML
   gives, whatever changed since the summary was kept. */
vi.mock('../server/db/index.ts', async () => {
  const { migratedPglite } = await import('./support/pgliteSnapshot.ts')
  const { drizzle } = await import('drizzle-orm/pglite')
  const schema = await import('../server/db/schema.ts')
  return { db: drizzle(await migratedPglite(), { schema }) }
})

const { db } = await import('../server/db/index.ts')
const { frames } = await import('../server/db/schema.ts')
const persist = await import('../server/db/persist.ts')
const { store } = await import('../server/store.ts')
const { htmlLoaded } = await import('../server/frameHtml.ts')
const { loadHtmlSummaries, saveHtmlSummaries } = await import('../server/htmlSummary.ts')
const { canvasOverview } = await import('../server/canvasOverview.ts')
const { previewOf } = await import('../server/chatgptApp.ts')
const { usageByComponent } = await import('../server/componentUsage.ts')

beforeEach(() => store.setInUse(() => false))

const component = (id: string, name: string, template: string): ComponentDef => ({
  ...blankComponent(() => id, { name, by: 'owner', now: 1 }),
  template,
})
const icon = component('cicon00001', 'Icon', '<i data-doop-part="root" style="color:#0a0b0c">*</i>')
const button = component(
  'cbutton001',
  'Button',
  '<button data-doop-part="root">Buy<doop-use component="cicon00001" data-doop-part="icon"></doop-use></button>',
)

const HTML = {
  Plain: `<!doctype html><html><head><style>h1 { color: #1A1A1A; font-family: 'Brand Sans', serif }</style></head><body><h1>Hi 🦖</h1></body></html>`,
  Buttons:
    '<main style="background:#fafafa"><doop-use component="cbutton001"></doop-use><doop-use component="cbutton001"></doop-use></main>',
  Icon: '<p style="color:#1a1a1a">One <doop-use component="cicon00001"></doop-use></p>',
  Synced: '<html><head><meta name="doop-sync-page" content="key%2Fpricing"></head><body>Pricing</body></html>',
  Empty: '',
}
type Name = keyof typeof HTML

/** The frames whose rows hold a summary. */
const kept = async (canvasId: string) =>
  (await db.select().from(frames).where(eq(frames.canvasId, canvasId)))
    .filter((row) => row.htmlSummary)
    .map((row) => row.name)
    .sort()

/** Written to the database, and out of memory as after a restart. */
async function coldCanvas(defs: ComponentDef[] = [icon, button], html: Record<string, string> = HTML) {
  const canvas = store.createCanvas('Summaries', 'owner')
  store.getCanvas(canvas.id)!.components = defs
  const ids = {} as Record<Name, string>
  for (const [name, body] of Object.entries(html)) {
    const frame = store.createFrame(canvas.id, { name, html: body }, 'owner')!
    ids[name as Name] = frame.id
    await persist.saveFrameNow(frame)
  }
  await restart(canvas.id, defs)
  return { canvasId: canvas.id, ids }
}

async function restart(canvasId: string, defs: ComponentDef[] = store.getComponents(canvasId)) {
  store.init([(await persist.readCanvas(canvasId))!])
  store.getCanvas(canvasId)!.components = defs
}

const loaded = (canvasId: string) =>
  store
    .getCanvas(canvasId)!
    .frames.filter(htmlLoaded)
    .map((frame) => frame.name)
    .sort()

async function answer(canvasId: string) {
  const canvas = store.getCanvas(canvasId)!
  const overview = await canvasOverview(canvas, {}, 'mcp')
  if (!overview.ok) throw new Error(overview.error)
  return { data: overview.data, preview: previewOf(canvas, overview.shown) }
}

/** The answer with every frame's HTML in memory, and the canvas put out of memory again. */
async function fromHtml(canvasId: string) {
  await store.load(canvasId)
  const full = await answer(canvasId)
  await restart(canvasId)
  return full
}

/** Described once, kept, and out of memory again. */
async function described(...from: Parameters<typeof coldCanvas>) {
  const made = await coldCanvas(...from)
  await loadHtmlSummaries(made.canvasId)
  await answer(made.canvasId)
  await saveHtmlSummaries(made.canvasId)
  await restart(made.canvasId)
  return made
}

it('answers get_canvas from the kept summaries as from the HTML, without reading a frame', async () => {
  const { canvasId } = await coldCanvas()
  const full = await fromHtml(canvasId)
  await loadHtmlSummaries(canvasId)
  expect(loaded(canvasId)).toEqual(['Buttons', 'Empty', 'Icon', 'Plain', 'Synced'])
  expect(await answer(canvasId)).toEqual(full)
  await saveHtmlSummaries(canvasId)

  await restart(canvasId)
  await loadHtmlSummaries(canvasId)
  expect(await answer(canvasId)).toEqual(full)
  expect(loaded(canvasId)).toEqual([])
  /* the fixture has something to get wrong */
  expect(full.data).toMatchObject({
    components: [{ instances: 3 }, { instances: 2 }],
    existingStyle: { fonts: [{ family: 'Brand Sans', frames: 1 }] },
  })
  expect(full.preview.frames.filter((frame) => frame.empty)).toHaveLength(1)
})

it('keeps the colors and fonts for get_canvas when only the components were listed', async () => {
  const { canvasId } = await coldCanvas()
  await loadHtmlSummaries(canvasId)
  await saveHtmlSummaries(canvasId)
  await restart(canvasId)
  await loadHtmlSummaries(canvasId)
  expect(loaded(canvasId)).toEqual([])
})

it('reads the one frame written since', async () => {
  const { canvasId, ids } = await described()
  await store.loadFrame(ids.Icon)
  const frame = store.updateFrame(ids.Icon, { html: '<p style="color:#ff0000">Plain now</p>' }, 'owner')!
  await persist.saveFrameNow(frame)
  await restart(canvasId)
  const full = await fromHtml(canvasId)
  await loadHtmlSummaries(canvasId)
  expect(loaded(canvasId)).toEqual(['Icon'])
  expect(await answer(canvasId)).toEqual(full)
})

it('reads again the frames that show a changed component, nested or not, and no other', async () => {
  const { canvasId } = await described()
  const twoIcons = {
    ...button,
    template: button.template.replace(
      '</button>',
      '<doop-use component="cicon00001" data-doop-part="more"></doop-use></button>',
    ),
  }
  await restart(canvasId, [icon, twoIcons])
  const full = await fromHtml(canvasId)
  await loadHtmlSummaries(canvasId)
  expect(loaded(canvasId)).toEqual(['Buttons'])
  expect(await answer(canvasId)).toEqual(full)
  expect(usageByComponent(store.getCanvas(canvasId)!).get(icon.id)?.instances).toBe(5)

  await restart(canvasId, [{ ...icon, template: icon.template.replace('#0a0b0c', '#d0d0d0') }, button])
  await loadHtmlSummaries(canvasId)
  expect(loaded(canvasId)).toEqual(['Buttons', 'Icon'])
})

it('reads a frame that a release without summaries has written', async () => {
  const { canvasId, ids } = await described()
  const updatedAt = store.getFrame(ids.Plain)!.updatedAt + 1
  await db.update(frames).set({ html: '<p>Longer than it was</p>', updatedAt }).where(eq(frames.id, ids.Plain))
  await restart(canvasId)
  const full = await fromHtml(canvasId)
  await loadHtmlSummaries(canvasId)
  expect(loaded(canvasId)).toEqual(['Plain'])
  expect(await answer(canvasId)).toEqual(full)
})

it('reads the colors when the tokens that stood for them are gone', async () => {
  const made = await coldCanvas()
  const canvas = () => store.getCanvas(made.canvasId)!
  canvas().tokens = [{ name: '--ink', type: 'color', value: '#111', order: 0, updatedAt: 1, updatedBy: 'owner' }]
  await loadHtmlSummaries(made.canvasId)
  await answer(made.canvasId)
  await saveHtmlSummaries(made.canvasId)
  await restart(made.canvasId)
  canvas().tokens = [{ name: '--ink', type: 'color', value: '#111', order: 0, updatedAt: 1, updatedBy: 'owner' }]
  await loadHtmlSummaries(made.canvasId)
  expect(loaded(made.canvasId)).toEqual([])
  canvas().tokens = []
  await loadHtmlSummaries(made.canvasId)
  expect(loaded(made.canvasId)).toEqual(['Buttons', 'Empty', 'Icon', 'Plain', 'Synced'])
})

it('keeps nothing of a frame in memory that a component change did not reach', async () => {
  const { canvasId } = await coldCanvas()
  await store.load(canvasId)
  store.getCanvas(canvasId)!.components = [
    icon,
    { ...button, rev: 2, template: '<button data-doop-part="root">Buy</button>' },
  ]
  await saveHtmlSummaries(canvasId)
  expect(await kept(canvasId)).toEqual(['Empty', 'Icon', 'Plain', 'Synced'])
})

it('keeps nothing of a frame whose component is missing, whose save has not landed, or that jsonb would refuse', async () => {
  const { canvasId } = await described([icon], {
    Fine: '<p>Fine</p>',
    Missing: '<p><doop-use component="cbutton001"></doop-use></p>',
    Refused: '<html><head><meta name="doop-sync-page" content="key%2Fa%00b"></head><body>x</body></html>',
    Colorful: `<style>${Array.from({ length: 3000 }, (_, i) => `.c${i}{color:#${i.toString(16).padStart(6, '0')}}`).join('')}</style>`,
  })
  expect(await kept(canvasId)).toEqual(['Fine'])

  const pending = await coldCanvas()
  await store.load(pending.canvasId)
  store.updateFrame(pending.ids.Plain, { html: '<p>Not on its row yet</p>' }, 'owner')
  await saveHtmlSummaries(pending.canvasId)
  expect(await kept(pending.canvasId)).toEqual(['Buttons', 'Empty', 'Icon', 'Synced'])
})

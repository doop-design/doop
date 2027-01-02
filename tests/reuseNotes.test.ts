import { describe, expect, it, vi } from 'vitest'
import type { Actor } from '../shared/types'
import { streamChunk } from './support/streamChunk.ts'

vi.mock('../server/db/persist.ts', async () => (await import('./support/persistStandIn.ts')).persistStandIn())
vi.mock('../server/assets/fonts.ts', () => ({ fontsForCanvas: () => [] }))

const actions = await import('../server/canvas/actions.ts')
const { store } = await import('../server/canvas/store.ts')
const { renderedHtml } = await import('./rendered.ts')
const { componentWriteNotes, runComponentTool } = await import('../server/agents/componentTools.ts')
const { reviewWrittenFrame, streamChunkNotes } = await import('../server/agents/frameReview.ts')
const { componentSystemPlan } = await import('../server/canvas/components/reuseNotes.ts')

/**
 * What an agent hears right after a whole-frame write or a component write: blocks it wrote out
 * three times, colors the canvas has as tokens, a palette of its own on :root, and repeats
 * inside a component's main. An agent told us it skipped tokens and components because nothing
 * said so at the moment it mattered.
 */

const agent: Actor = { name: 'Claude', kind: 'agent', color: '#e5533c' }
const human: Actor = { name: 'Kevin', kind: 'user', color: '#2743ee' }

const row = (label: string, count: string) =>
  `<a class="nav-item" href="#"><img src="/a/x.svg" alt=""><span>${label}</span><span class="count">${count}</span></a>`
const page = (body: string, head = '') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`

function canvasWithTokens() {
  const canvasId = store.createCanvas('reuse', 'kevin').id
  actions.createTokens(
    canvasId,
    [
      { name: '--color-ink', type: 'color', value: '#111111' },
      { name: '--color-accent', type: 'color', value: '#E5533C' },
      { name: '--color-brand', type: 'color', value: 'var(--color-accent)' },
    ],
    human,
  )
  return canvasId
}

async function write(canvasId: string, html: string, review = true) {
  const frame = actions.createFrame(canvasId, { name: 'Screen', html }, agent)!
  return review ? (await reviewWrittenFrame(frame)).notes : componentWriteNotes(frame)
}

describe('reuse notes on frame writes', () => {
  it('names a block written out three times, with the call that makes it a component', async () => {
    const canvasId = canvasWithTokens()
    const notes = await write(
      canvasId,
      page(`<nav>${row('Overview', '12')}${row('Files', '1,284')}${row('Trash', '3')}</nav>`),
    )
    const reuse = notes.filter((note) => note.startsWith('REUSE:'))
    expect(reuse).toHaveLength(1)
    expect(reuse[0]).toContain('3 blocks in this frame share one structure')
    expect(reuse[0]).toContain('then replace each other copy with <doop-use component=')
    expect(reuse[0]).toContain('in edit_frame_html')
    expect(reuse[0]).not.toContain('replace_matching')
  })

  it('leaves two copies alone, and says nothing on a small edit', async () => {
    const canvasId = canvasWithTokens()
    const two = await write(canvasId, page(`<nav>${row('Overview', '12')}${row('Files', '9')}</nav>`))
    expect(two.filter((note) => note.startsWith('REUSE:'))).toEqual([])
    const repeated = page(`<nav>${row('A', '1')}${row('B', '2')}${row('C', '3')}</nav>`)
    expect(await write(canvasId, repeated, false)).toEqual([])
  })

  it('maps hardcoded colors to the tokens that hold them, aliases resolved', async () => {
    const canvasId = canvasWithTokens()
    const notes = await write(canvasId, page(`<h1 style="color:#111;border-color:#e5533c">Hi</h1>`))
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('#111111 → var(--color-ink)')
    expect(notes[0]).toContain('#e5533c → var(--color-accent)')
  })

  it('does not count the token block Doop wrote into the frame', async () => {
    const canvasId = canvasWithTokens()
    /* the frame names the token; the managed block it gets holds the literal */
    expect(await write(canvasId, page(`<h1 style="color:var(--color-ink)">Hi</h1>`))).toEqual([])
    expect(renderedHtml(store.getCanvas(canvasId)!.frames.at(-1)!.id)).toContain('data-doop-tokens')
  })

  it('flags a palette declared on :root, and a token redefined there', async () => {
    const own = await write(
      canvasWithTokens(),
      page('<p>x</p>', '<style>:root{--ground:#f4f1ea;--ink:#1a1a1a;--lime:rgb(200 255 0)}</style>'),
    )
    expect(own.some((note) => note.includes('declares its own color palette on :root (--ground, --ink, --lime)'))).toBe(
      true,
    )
    const clash = await write(
      canvasWithTokens(),
      page('<p>x</p>', '<style>:root{--color-ink:#000;--color-accent:#f00;--x:#0f0}</style>'),
    )
    expect(clash.some((note) => note.includes('redefines canvas tokens on :root (--color-ink, --color-accent)'))).toBe(
      true,
    )
  })

  it('asks for tokens on a canvas with none once a frame hardcodes a palette', async () => {
    const canvasId = store.createCanvas('bare', 'kevin').id
    const notes = await write(
      canvasId,
      page(`<div style="background:#fff;color:#111;border:1px solid #ddd"><b style="color:#e5533c">x</b></div>`),
    )
    expect(notes).toEqual([expect.stringContaining('this canvas has no design tokens')])
    expect(await write(store.createCanvas('bare', 'kevin').id, page(`<p style="color:#111">x</p>`))).toEqual([])
  })
})

describe('reuse notes stay accurate', () => {
  it('finds three rows repeated inside two matching panels', async () => {
    const panel = `<section class="panel"><h2>Files</h2>${row('A', '1')}${row('B', '2')}${row('C', '3')}</section>`
    const notes = await write(canvasWithTokens(), page(panel + panel))
    expect(notes.some((note) => note.startsWith('REUSE: 6 blocks'))).toBe(true)
  })

  it('does not suggest a token whose value changes under another theme', async () => {
    const canvasId = store.createCanvas('themed', 'kevin').id
    actions.setTokenThemes(canvasId, ['dark'], human)
    actions.createTokens(
      canvasId,
      [
        { name: '--color-ink', type: 'color', value: '#111111', themes: { dark: '#ffffff' } },
        { name: '--color-line', type: 'color', value: '#dddddd' },
      ],
      human,
    )
    const notes = await write(canvasId, page(`<p style="color:#111111;border-color:#dddddd">x</p>`))
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('#dddddd → var(--color-line)')
    expect(notes[0]).not.toContain('--color-ink')
  })

  it('flags a single token redefined on :root, whatever its value', async () => {
    const notes = await write(canvasWithTokens(), page('<p>x</p>', '<style>:root{--color-ink:var(--other)}</style>'))
    expect(notes).toEqual([expect.stringContaining('redefines canvas tokens on :root (--color-ink)')])
  })

  it('reads colors from declarations only, not selectors, urls, strings or comments', async () => {
    const canvasId = canvasWithTokens()
    const css =
      '<style>#e5533c{display:block} /* color:#111 */ .x{fill:url(#111);content:"#111"} a[href="#111"]{color:red}</style>'
    expect(await write(canvasId, page('<p>x</p>', css))).toEqual([])
  })
})

describe('reuse inside components', () => {
  it('names rows a main repeats by hand, and what auto_props=false costs', async () => {
    const canvasId = canvasWithTokens()
    const run = async (name: string, input: Record<string, unknown>) => {
      const outcome = await runComponentTool(name, input, {
        canvas: store.getCanvas(canvasId)!,
        actor: agent,
        canRead: () => true,
        canEdit: () => true,
        userId: undefined,
        readableCanvases: async () => [],
      })
      if (!outcome.ok) throw new Error(outcome.error)
      return outcome.result
    }
    const created = await run('create_component', {
      name: 'Sidebar',
      html: `<aside class="sb">${row('Overview', '12')}${row('Files', '1,284')}${row('Trash', '3')}</aside>`,
      css: '.sb{display:flex}',
      auto_props: false,
    })
    expect(created.note).toContain('3 elements inside “Sidebar” share one structure')
    expect(created.note).toContain('update_component “Sidebar” with a <doop-use> for each')
    expect(created.note).toContain('auto_props=false')
    /* built from nested instances, the same main says nothing */
    await run('create_component', { name: 'NavItem', html: row('Overview', '12'), css: '.nav-item{display:flex}' })
    const nested = await run('create_component', {
      name: 'Rail',
      html: `<aside class="rail"><doop-use component="NavItem"></doop-use><doop-use component="NavItem"></doop-use><doop-use component="NavItem"></doop-use></aside>`,
      css: '.rail{display:flex}',
    })
    expect(nested.note).not.toContain('REUSE')
  })
})

describe('tokens a component hardcodes', () => {
  function canvas() {
    const canvasId = canvasWithTokens()
    actions.createTokens(
      canvasId,
      [
        { name: '--color-surface', type: 'color', value: 'white' },
        { name: '--color-shade', type: 'color', value: 'rgb(0 0 0 / 0.12)' },
        { name: '--color-glow', type: 'color', value: 'oklch(0.7 0.1 200)' },
        { name: '--radius-full', type: 'radius', value: '9999px' },
        { name: '--radius-md', type: 'radius', value: '8px' },
        { name: '--space-md', type: 'spacing', value: '0.75rem' },
        { name: '--space-none', type: 'spacing', value: '0' },
        { name: '--control-sm', type: 'spacing', value: '1.75rem' },
        { name: '--width-prose', type: 'container', value: '640px' },
        { name: '--text-sm', type: 'fontSize', value: '14px' },
        { name: '--leading-base', type: 'lineHeight', value: '1.5' },
        { name: '--tracking-wide', type: 'letterSpacing', value: '0.02em' },
      ],
      human,
    )
    return canvasId
  }
  async function run(canvasId: string, name: string, input: Record<string, unknown>) {
    const outcome = await runComponentTool(name, input, {
      canvas: store.getCanvas(canvasId)!,
      actor: agent,
      canRead: () => true,
      canEdit: () => true,
      userId: undefined,
      readableCanvases: async () => [],
    })
    if (!outcome.ok) throw new Error(outcome.error)
    return outcome.result
  }
  const tokenLines = (note: string | undefined) => (note ?? '').split('\n').filter((line) => line.startsWith('TOKENS:'))
  /** The TOKENS lines creating a button with these declarations gets. */
  async function heard(declarations: string, html = '<button class="btn">Go</button>') {
    const created = await run(canvas(), 'create_component', { name: 'Button', html, css: `.btn{${declarations}}` })
    return tokenLines(created.note)
  }

  it.each([
    ['color:#E5533C', '#e5533c → var(--color-accent)'],
    ['color:white', '#ffffff → var(--color-surface)'],
    ['color:#FFF', '#ffffff → var(--color-surface)'],
    ['box-shadow:0 1px 2px rgb(0 0 0 / 0.12)', 'rgb(0 0 0 / 0.12) → var(--color-shade)'],
    ['border:1px solid rgb(17, 17, 17)', '#111111 → var(--color-ink)'],
    ['background:oklch(0.7  0.1 200)', 'oklch(0.7 0.1 200) → var(--color-glow)'],
    ['border-radius:9999px', 'border-radius 9999px → var(--radius-full)'],
    ['border-top-left-radius:8px', 'border-top-left-radius 8px → var(--radius-md)'],
    ['padding:4px .75rem', 'padding 0.75rem → var(--space-md)'],
    ['height:1.75rem', 'height 1.75rem → var(--control-sm)'],
    ['max-width:640px', 'max-width 640px → var(--width-prose)'],
    ['font-size:14px', 'font-size 14px → var(--text-sm)'],
    ['line-height:1.5', 'line-height 1.5 → var(--leading-base)'],
    ['letter-spacing:0.02em', 'letter-spacing 0.02em → var(--tracking-wide)'],
    ['font:14px Inter, sans-serif', 'font-size 14px → var(--text-sm)'],
    ['font:oblique 10deg 600 14px / 2 "Inter"', 'font-size 14px → var(--text-sm)'],
    ['font:600 var(--text-sm)/1.5 Inter', 'line-height 1.5 → var(--leading-base)'],
    ['font:600 calc(1rem + 14px)/1.5 Inter', 'line-height 1.5 → var(--leading-base)'],
  ])('names the token for %s', async (declaration, pair) => {
    expect(await heard(declaration)).toEqual([expect.stringContaining(`“Button” hardcodes 1 value`)])
    expect((await heard(declaration))[0]).toContain(pair)
  })

  it.each([
    ['a token already used', 'color:var(--color-ink);padding:var(--space-md)'],
    ['the fallback of a token', 'color:var(--color-ink, #111);padding:var(--space-md, 0.75rem)'],
    ['a value no token holds', 'color:#123456;padding:5px'],
    ['a length whose only token is of another type', 'padding:8px;font-size:8px;border-radius:14px'],
    ['a property no token type covers', 'top:8px;border-width:8px;z-index:1.5;flex-grow:1.5'],
    ['zero', 'padding:0;margin:0px'],
    [
      'a font shorthand on tokens, or of other values',
      'font:var(--text-sm)/var(--leading-base) Inter;font:1.5em/14px a',
    ],
    [
      'a font shorthand that is one keyword or token',
      'font:inherit;font:caption;font:var(--font-body, 14px/1.5 Inter)',
    ],
    ['a font, mask or animation named like a color', 'font-family:Arial Black;mask:linear-gradient(white, #111)'],
    ['digits in a font name', 'font:16px "Face 14px/1.5"'],
    ['a value inside a calculation', 'padding:calc(0.75rem + 1px)'],
    ['a negative value', 'margin:-0.75rem'],
    ['strings, urls and comments', 'content:"#111 white";background:url(#111)/* color:#111 */'],
  ])('says nothing about %s', async (_, declarations) => {
    expect(await heard(declarations)).toEqual([])
  })

  it('reads style attributes in the markup too', async () => {
    expect(await heard('display:flex', '<button class="btn" style="border-radius:8px">Go</button>')).toEqual([
      expect.stringContaining('border-radius 8px → var(--radius-md)'),
    ])
  })

  it('reads both the size and the line height of a font shorthand', async () => {
    const [line, ...rest] = await heard('font:italic 600 14px/1.5 Inter, sans-serif')
    expect(rest).toEqual([])
    expect(line).toContain('hardcodes 2 values')
    expect(line).toContain('font-size 14px → var(--text-sm), line-height 1.5 → var(--leading-base)')
  })

  it('names each pair once, and at most four in one line', async () => {
    const [line, ...rest] = await heard(
      'color:#111;border-color:#111;border-radius:8px;padding:0.75rem;font-size:14px;line-height:1.5',
    )
    expect(rest).toEqual([])
    expect(line).toContain('hardcodes 5 values')
    expect(line!.match(/→/g)).toHaveLength(4)
    expect(line!.match(/--color-ink/g)).toHaveLength(1)
    expect(line).toContain(', …')
  })

  it('leaves out a token whose value changes under another theme', async () => {
    const canvasId = store.createCanvas('themed', 'kevin').id
    actions.setTokenThemes(canvasId, ['dense'], human)
    actions.createTokens(
      canvasId,
      [{ name: '--space-md', type: 'spacing', value: '12px', themes: { dense: '8px' } }],
      human,
    )
    const created = await run(canvasId, 'create_component', {
      name: 'Button',
      html: '<button class="btn">Go</button>',
      css: '.btn{padding:12px}',
    })
    expect(tokenLines(created.note)).toEqual([])
  })

  it('says it on update_component and for each entry of create_components', async () => {
    const canvasId = canvas()
    const html = '<button class="btn">Go</button>'
    const many = await run(canvasId, 'create_components', {
      components: [
        { name: 'Pill', html, css: '.btn{border-radius:9999px}' },
        { name: 'Plain', html, css: '.btn{display:flex}' },
      ],
    })
    expect(JSON.stringify(many)).toContain('“Pill” hardcodes 1 value')
    expect(JSON.stringify(many)).not.toContain('“Plain” hardcodes')
    const updated = await run(canvasId, 'update_component', { component: 'Plain', css: '.btn{font-size:14px}' })
    expect(tokenLines(updated.note)).toEqual([expect.stringContaining('font-size 14px → var(--text-sm)')])
  })
})

describe('colors a component leaves without a dark value', () => {
  /** The notes about the dark theme a button with this CSS gets, on a canvas with these themes. */
  async function heard(css: string, { themes = ['dark'], html = '<button class="btn">Go</button>' } = {}) {
    const canvasId = store.createCanvas('themed', 'kevin').id
    actions.setTokenThemes(canvasId, themes, human)
    actions.createTokens(
      canvasId,
      [
        { name: '--color-ink', type: 'color', value: '#111111', themes: themes[0] ? { [themes[0]]: '#eeeeee' } : {} },
        { name: '--color-on-brand', type: 'color', value: '#fafafa' },
      ],
      human,
    )
    const outcome = await runComponentTool(
      'create_component',
      { name: 'Button', html, css },
      {
        canvas: store.getCanvas(canvasId)!,
        actor: agent,
        canRead: () => true,
        canEdit: () => true,
        userId: undefined,
        readableCanvases: async () => [],
      },
    )
    if (!outcome.ok) throw new Error(outcome.error)
    return (outcome.result.note ?? '').split('\n').filter((line) => line.includes('no value for the canvas'))
  }

  it.each([
    ['a shadow', '.btn{box-shadow:0 1px 2px rgb(0 0 0 / 0.12)}', 'box-shadow rgb(0 0 0 / 0.12)'],
    ['a color with alpha', '.btn{border:1px solid #00000020}', 'border #00000020'],
    ['a named color', '.btn{background:white}', 'background #ffffff'],
    ['a gradient', '.btn{background:linear-gradient(#abc, var(--color-ink))}', 'background #aabbcc'],
    ['a custom property', '.btn{--fill:#123456;background:var(--fill)}', '--fill #123456'],
    ['a color a themed token holds', '.btn{color:#111}', 'color #111111 → var(--color-ink)'],
    ['a dark value on another element', '.btn{color:#222}[data-doop-theme="dark"] .btn b{color:#ddd}', 'color #222222'],
    ['a dark value for another property', '.btn{color:#222}[data-doop-theme="dark"] .btn{fill:#ddd}', 'color #222222'],
    ['a dark value in another theme', '.btn{color:#222}[data-doop-theme="dense"] .btn{color:#ddd}', 'color #222222'],
  ])('names %s', async (_, css, named) => {
    const html = '<button class="btn">Go <b>now</b></button>'
    const [line, ...rest] = await heard(css, { html })
    expect(rest).toEqual([])
    expect(line).toContain("“Button” hardcodes 1 color with no value for the canvas's dark theme")
    expect(line).toContain(named)
  })

  it.each([
    ['tokens', '.btn{color:var(--color-ink);background:var(--color-on-brand, #fff)}'],
    ['a literal the canvas has as a token for every theme', '.btn{color:#fafafa}'],
    ['its own dark rule', '.btn{color:#222}[data-doop-theme="dark"] .btn{color:#ddd}'],
    ['its own dark rule on the root', '.btn{color:#222}.btn[data-doop-theme=dark]{color:#ddd}'],
    ['a dark longhand', '.btn{background:#fff}[data-doop-theme="dark"] .btn{background-color:#222}'],
    [
      'a dark rule among several selectors',
      '.x,.btn{color:#222}[data-doop-theme="dark"] :is(.y),[data-doop-theme="dark"] .btn{color:#ddd}',
    ],
    ['a dark rule nested in its own', '.btn{color:#222;[data-doop-theme="dark"] &{color:#ddd}}'],
    [
      'a state with its dark rule, both nested',
      '.btn{&:hover{color:#222}}[data-doop-theme="dark"] .btn{&:hover{color:#ddd}}',
    ],
    ['light-dark()', '.btn{color:light-dark(#222, #ddd)}'],
    [
      'a color made from a token',
      '.btn{color:rgb(from var(--color-ink) r g b / 0.5);fill:color-mix(in srgb, var(--color-ink), white)}',
    ],
    ['colors nobody sees', '.btn{background:transparent;border-color:rgba(0, 0, 0, 0);fill:#0000;color:currentColor}'],
    ['what only another scheme shows', '@media (prefers-color-scheme: dark){.btn{color:#ddd}}'],
  ])('says nothing about %s', async (_, css) => {
    expect(await heard(css)).toEqual([])
  })

  const dark = '[data-doop-theme="dark"]'
  const labels = '<div class="btn"><b class="label">A</b><i class="primary"><b class="label">B</b></i></div>'

  it.each([
    ['a border whose dark rule rounds it', `.btn{border:1px solid #222}${dark} .btn{border-radius:8px}`],
    ['a border whose dark rule colors one side', `.btn{border:1px solid #222}${dark} .btn{border-top-color:#ddd}`],
    ['a border whose dark rule colors one axis', `.btn{border:1px solid #222}${dark} .btn{border-inline-color:#ddd}`],
    ['a background whose dark rule sizes it', `.btn{background:#222}${dark} .btn{background-size:cover}`],
    [
      'a gradient whose dark rule colors what is under it',
      `.btn{background:linear-gradient(#222, #222)}${dark} .btn{background-color:#ddd}`,
    ],
    ['an outline whose dark rule moves it', `.btn{outline:1px solid #222}${dark} .btn{outline-offset:2px}`],
    ['an element its dark rule reaches only in some places', `.label{color:#222}${dark} .primary .label{color:#ddd}`],
    [
      'an element its dark rule reaches only on wide screens',
      `.btn{color:#222}@media (min-width:900px){${dark} .btn{color:#ddd}}`,
    ],
    ['an important color its dark rule does not beat', `.btn{color:#222!important}${dark} .btn{color:#ddd}`],
    ['a mixture of fixed colors', '.btn{color:color-mix(in srgb, #222, transparent)}'],
    ['a color made from a fixed one', '.btn{color:rgb(from #222 r g b / 0.5)}'],
  ])('names %s', async (_, css) => {
    expect(await heard(css, { html: labels })).toEqual([
      expect.stringMatching(/hardcodes 1 color with .*(#222222|#222 )/),
    ])
  })

  it.each([
    ['a side its dark rule colors with the rest', `.btn{border-top:1px solid #222}${dark} .btn{border-color:#ddd}`],
    [
      'a border whose dark rules color every side',
      `.btn{border:1px solid #222}${dark} .btn{border-block-color:#ddd;border-top-color:#ddd;border-right-color:#ddd;border-bottom-color:#ddd;border-left-color:#ddd}`,
    ],
    [
      'a border whose dark rules color both axes',
      `.btn{border:1px solid #222}${dark} .btn{border-inline-color:#ddd;border-block-color:#ddd}`,
    ],
    [
      'a border whose dark rules name its sides both ways',
      `.btn{border:1px solid #222}${dark} .btn{border-inline-color:#ddd;border-top-color:#ddd;border-bottom-color:#ddd}`,
    ],
    [
      'a side its dark rule names the other way',
      `.btn{border-left:1px solid #222}${dark} .btn{border-inline-start-color:#ddd}`,
    ],
    ['a dark rule written from the document root', `.btn .label{color:#222}html${dark} .btn  .label{color:#ddd}`],
    ['a dark rule for the same screens', `@media (min-width:900px){.btn{color:#222}${dark} .btn{color:#ddd}}`],
    [
      'a screen its dark rule reaches on every other too',
      `@media (min-width:900px){.btn{color:#222}}${dark} .btn{color:#ddd}`,
    ],
    [
      'a mixture with a token or a color that follows the text',
      '.btn{color:color-mix(in srgb, #222, var(--color-ink));fill:color-mix(in srgb, color-mix(in srgb, #222, currentColor), #333)}',
    ],
  ])('says nothing about %s', async (_, css) => {
    expect(await heard(css, { html: labels })).toEqual([])
  })

  it('lets only an important dark rule for that element change a style attribute', async () => {
    const html = '<div><button class="btn" style="color:#222">Go</button></div>'
    const important = `${dark} .btn{color:#ddd!important}`
    expect(await heard(important, { html })).toEqual([])
    expect(await heard(`div{display:flex}${dark} div > .btn{color:#ddd!important}`, { html })).toEqual([])
    expect(await heard(`${dark} .btn{color:#ddd}`, { html })).toHaveLength(1)
    expect(await heard(`${dark} .btn:hover{color:#ddd!important}`, { html })).toHaveLength(1)
    expect(await heard(`${dark} div{color:#ddd!important}`, { html })).toHaveLength(1)
    expect(await heard(important, { html: html.replace('#222', '#222!important') })).toHaveLength(1)
  })

  it('stays quiet on a canvas without a dark theme', async () => {
    expect(await heard('.btn{color:#222}', { themes: [] })).toEqual([])
    expect(await heard('.btn{color:#222}', { themes: ['dense'] })).toEqual([])
    expect(await heard('.btn{color:#222}', { themes: ['brand-dark'] })).toHaveLength(1)
  })

  it('reads style attributes, and names at most four colors', async () => {
    const [line] = await heard('.btn{color:#222;background:#333;border-color:#444;fill:#555;stroke:#555;stroke:#555}', {
      html: '<button class="btn" style="outline:1px solid #666">Go</button>',
    })
    expect(line).toContain('hardcodes 6 colors')
    expect(line).toContain('color #222222, background #333333, border-color #444444, fill #555555, …')
    expect(
      await heard('.btn{display:flex}', { html: '<button class="btn" style="color:#222">Go</button>' }),
    ).toHaveLength(1)
  })
})

/** A product screen as an agent writes one: a nav, a form, a couple of buttons. */
const screen = page(
  `<nav><a href="#">Home</a><a href="#">Pricing</a></nav><main><h1>Sign up</h1><form><input placeholder="Email"><button class="btn">Start</button><button class="btn ghost">Later</button></form></main>`,
)

async function componentOn(canvasId: string, name: string, html: string) {
  const outcome = await runComponentTool(
    'create_component',
    { name, html, css: '.x{display:block}' },
    {
      canvas: store.getCanvas(canvasId)!,
      actor: agent,
      canRead: () => true,
      canEdit: () => true,
      userId: undefined,
      readableCanvases: async () => [],
    },
  )
  if (!outcome.ok) throw new Error(outcome.error)
}

const systemNotes = (notes: string[]) => notes.filter((note) => note.startsWith('COMPONENT SYSTEM:'))

describe('the component system notes', () => {
  it('asks for a component system before the first screen, and for composing from one after', async () => {
    const canvasId = store.createCanvas('plan', 'kevin').id
    expect(componentSystemPlan(store.getCanvas(canvasId)!)).toContain('has no components yet')
    expect(componentSystemPlan(store.getCanvas(canvasId)!)).toContain('create_components')
    await componentOn(canvasId, 'Button', '<button class="btn">Go</button>')
    const plan = componentSystemPlan(store.getCanvas(canvasId)!)
    expect(plan).toContain("compose this screen from the canvas's components (Button;")
  })

  it('tells a screen built without components on a canvas with none to set the system up', async () => {
    const notes = systemNotes(await write(store.createCanvas('bare', 'kevin').id, screen))
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('the canvas has no component system yet')
    expect(notes[0]).toContain('create_components')
  })

  it('names the components a screen ignores, and goes quiet once it uses one', async () => {
    const canvasId = store.createCanvas('kit', 'kevin').id
    await componentOn(canvasId, 'Button', '<button class="btn">Go</button>')
    await componentOn(canvasId, 'Badge', '<span class="badge">New</span>')
    const ignored = systemNotes(await write(canvasId, screen))
    expect(ignored).toEqual([expect.stringContaining('components are Button, Badge, and this screen uses none')])
    const composed = screen.replace('<button class="btn">Start</button>', '<doop-use component="Button"></doop-use>')
    expect(systemNotes(await write(canvasId, composed))).toEqual([])
  })

  it('leaves alone what is not a product screen', async () => {
    const canvasId = store.createCanvas('quiet', 'kevin').id
    /* a poster: no controls, nothing a component system is made of */
    expect(
      systemNotes(await write(canvasId, page('<h1>Summer sale</h1><p>Up to 40% off</p><img src="/a/x.jpg" alt="">'))),
    ).toEqual([])
    /* a shape drawn on the canvas */
    expect(
      systemNotes(await write(canvasId, screen.replace('<body>', '<body data-doop-canvas-element="true">'))),
    ).toEqual([])
    /* a small write, not a review */
    expect(systemNotes(await write(canvasId, screen, false))).toEqual([])
    /* a demo frame */
    const demo = actions.createFrame(canvasId, { name: 'Welcome', html: screen }, agent)!
    demo.demo = true
    expect(systemNotes((await reviewWrittenFrame(demo)).notes)).toEqual([])
  })

  it('says it once per stream: on the chunk that shows the screen, not on every chunk or again at the end', async () => {
    const canvasId = store.createCanvas('stream', 'kevin').id
    const frame = actions.createFrame(canvasId, { name: 'Screen', html: '' }, agent)!
    const chunk = async (html: string, flags: { start?: boolean; done?: boolean } = {}) =>
      systemNotes(await streamChunkNotes(await streamChunk(frame.id, html, agent, flags), flags))
    expect(
      await chunk('<!doctype html><html><head><style>body{margin:0}</style></head><body>', { start: true }),
    ).toEqual([])
    /* the nav alone is not a screen yet */
    expect(await chunk('<nav><a href="#">Home</a><a href="#">Pricing</a></nav>')).toEqual([])
    expect(
      await chunk('<main><h1>Sign up</h1><form><input><button>Start</button><button>Later</button></form>'),
    ).toHaveLength(1)
    expect(await chunk('<section><h2>Why</h2><p>Because</p><button>More</button></section>')).toEqual([])
    expect(await chunk('</main></body></html>', { done: true })).toEqual([])
    /* a new stream on the same frame hears it again */
    expect(await chunk(screen, { start: true, done: true })).toHaveLength(1)
  })
})

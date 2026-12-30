import { describe, expect, it } from 'vitest'
import { conditionHolds, parseCondition, type ComponentDef, type ComponentIssue } from '../shared/components.ts'
import { createFromHtml, idSource, updateComponentIn, type ComponentCommandStore } from '../shared/componentCommands.ts'
import {
  attrOf,
  contextOfDefs,
  derivePropsAndSlots,
  expandUses,
  parseTemplateRoot,
  prepareInstances,
  reconcileInstance,
} from '../shared/componentEngine.ts'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'
import { blankComponent, prepareFrameHtml } from '../shared/framePipeline.ts'
import type { Frame } from '../shared/types.ts'

function makeDef(overrides: Partial<ComponentDef>): ComponentDef {
  return {
    id: overrides.id ?? 'cmp1',
    name: overrides.name ?? 'Card',
    description: '',
    template:
      overrides.template ??
      '<div data-doop-part="root"><span data-doop-part="lbl" data-doop-prop="label">Hi</span></div>',
    css: '',
    rawCss: '',
    head: [],
    props: overrides.props ?? [],
    slots: [],
    rev: overrides.rev ?? 1,
    mainFrameId: null,
    history: [],
    createdAt: 1,
    updatedAt: 1,
    updatedBy: 'Tester',
    ...overrides,
  }
}

function expandRoot(html: string, defs: ComponentDef[]) {
  const ctx = contextOfDefs(() => defs)
  const out = expandUses(html, ctx)
  return { html: out, root: parseTemplateRoot(out)!, issues: ctx.issues }
}

function makeCommandStore() {
  const defs: ComponentDef[] = []
  const frames = new Map<string, Frame>()
  const issues = new Map<string, ComponentIssue[]>()
  let nextComponent = 1
  let nextFrame = 1

  const store: ComponentCommandStore = {
    canvasId: 'canvas',
    by: 'Tester',
    leanFrames: true,
    compactFrames: true,
    deferPropagation: false,
    ids: idSource(undefined, {
      component: () => `cmp${nextComponent++}`,
      frame: () => `frm${nextFrame++}`,
    }),
    components: () => defs,
    frameHtml: (frameId) => frames.get(frameId)?.html,
    frameHoldsMain: (frameId, componentId) =>
      (frames.get(frameId)?.html ?? '').includes(`${DOOP_ATTR.component}="${componentId}"`),
    saveComponent(def) {
      const at = defs.findIndex((each) => each.id === def.id)
      if (at === -1) defs.push(def)
      else defs[at] = def
    },
    frame: (frameId) => frames.get(frameId),
    readHtml: (frameId) => frames.get(frameId)?.html,
    frameIds: () => [...frames.keys()],
    usage: () => ({ instances: 0, frames: [] }),
    writeFrame(frameId, patch) {
      const existing = frames.get(frameId)
      if (!existing) return undefined
      const prepared =
        patch.html !== undefined ? prepareFrameHtml(store, frameId, patch.html, store.by, existing.html) : undefined
      if (prepared) issues.set(frameId, [...prepared.issues])
      const updated: Frame = {
        ...existing,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(prepared ? { html: prepared.html } : {}),
        updatedAt: 1,
        updatedBy: store.by,
      }
      frames.set(frameId, updated)
      return updated
    },
    createFrame(frameId, input) {
      const frame: Frame = {
        id: frameId,
        canvasId: store.canvasId,
        pageId: input.pageId,
        name: input.name,
        x: input.x ?? 0,
        y: input.y ?? 0,
        width: input.width ?? 480,
        height: input.height ?? 240,
        html: input.html ?? '',
        createdAt: 1,
        updatedAt: 1,
        updatedBy: store.by,
      }
      frames.set(frameId, frame)
      return frame
    },
    frameIdTaken: (frameId) => frames.has(frameId),
    componentsPage: () => 'page-components',
    issuesOf: (frameId) => issues.get(frameId) ?? [],
    issue(frameId, issue) {
      const list = issues.get(frameId) ?? []
      list.push(issue)
      issues.set(frameId, list)
    },
    storeAgain: () => {},
    unit: (work) => work(),
    checkpoint: () => undefined,
    optional: (work) => work(),
    now: () => 1,
    queuePropagation: () => {},
    propagationPending: () => false,
    broadcast: () => {},
    log: () => {},
    announceAdopted: () => {},
    carryLibraryTokens: () => {},
  }

  return store
}

describe('conditionHolds with empty and whitespace-only values', () => {
  it('treats empty, whitespace-only, undefined, and "false" as falsy when equals is undefined', () => {
    const cond = parseCondition('badge')!
    for (const value of [undefined, 'false', '', ' ', '   ', '\t\n']) {
      expect(conditionHolds(cond, value)).toBe(false)
    }
    for (const value of ['true', 'New', '0', '  ok  ']) {
      expect(conditionHolds(cond, value)).toBe(true)
    }
  })

  it('inverts empty and whitespace-only values for negated conditions', () => {
    const cond = parseCondition('!badge')!
    for (const value of [undefined, 'false', '', '   ', '\t']) {
      expect(conditionHolds(cond, value)).toBe(true)
    }
    for (const value of ['true', 'New']) {
      expect(conditionHolds(cond, value)).toBe(false)
    }
  })

  it('preserves exact matching when equals is explicitly provided, including equals ""', () => {
    const eqEmpty = parseCondition('badge=')!
    expect(conditionHolds(eqEmpty, '')).toBe(true)
    expect(conditionHolds(eqEmpty, '   ')).toBe(false)
    expect(conditionHolds(eqEmpty, undefined)).toBe(false)
    expect(conditionHolds(eqEmpty, 'New')).toBe(false)

    const neqEmpty = parseCondition('badge!=')!
    expect(conditionHolds(neqEmpty, '')).toBe(false)
    expect(conditionHolds(neqEmpty, '   ')).toBe(true)
    expect(conditionHolds(neqEmpty, 'New')).toBe(true)

    const eqGhost = parseCondition('tone=ghost')!
    expect(conditionHolds(eqGhost, 'ghost')).toBe(true)
    expect(conditionHolds(eqGhost, '')).toBe(false)
    expect(conditionHolds(eqGhost, undefined)).toBe(false)
  })

  it('omits conditional badge pill when Field badge is empty or whitespace-only', () => {
    const field = makeDef({
      id: 'fld1',
      name: 'Field',
      template:
        '<label data-doop-part="root"><span data-doop-part="lbl" data-doop-prop="label">Name</span><span class="pill" data-doop-part="pill" data-doop-if="badge" data-doop-prop="badge">Beta</span></label>',
      props: [
        { name: 'label', type: 'text' },
        { name: 'badge', type: 'text' },
      ],
    })

    expect(
      expandRoot('<doop-use component="Field" id="i00001" label="Email" badge=""></doop-use>', [field]).html,
    ).not.toContain('class="pill"')
    expect(
      expandRoot('<doop-use component="Field" id="i00002" label="Email" badge="   "></doop-use>', [field]).html,
    ).not.toContain('class="pill"')
    const shown = expandRoot('<doop-use component="Field" id="i00003" label="Email" badge="New"></doop-use>', [
      field,
    ]).html
    expect(shown).toContain('class="pill"')
    expect(shown).toContain('>New</span>')
  })
})

describe('boolean component props on instance root', () => {
  it('emits data-<name>="true"|"false" even when the template has no data-doop-if', () => {
    const noDefault = makeDef({
      props: [
        { name: 'label', type: 'text' },
        { name: 'active', type: 'boolean' },
      ],
    })
    expect(
      attrOf(expandRoot('<doop-use component="Card" id="a00001"></doop-use>', [noDefault]).root, 'data-active'),
    ).toBe('false')
    expect(
      attrOf(
        expandRoot('<doop-use component="Card" id="a00002" active="true"></doop-use>', [noDefault]).root,
        'data-active',
      ),
    ).toBe('true')
    expect(
      attrOf(
        expandRoot('<doop-use component="Card" id="a00003" active="false"></doop-use>', [noDefault]).root,
        'data-active',
      ),
    ).toBe('false')
    expect(
      attrOf(
        expandRoot('<doop-use component="Card" id="a00004" active=""></doop-use>', [noDefault]).root,
        'data-active',
      ),
    ).toBe('false')
    expect(
      attrOf(
        expandRoot('<doop-use component="Card" id="a00005" active="   "></doop-use>', [noDefault]).root,
        'data-active',
      ),
    ).toBe('false')

    const defaultTrue = makeDef({
      props: [
        { name: 'label', type: 'text' },
        { name: 'is-open', type: 'boolean', default: 'true' },
      ],
    })
    expect(
      attrOf(expandRoot('<doop-use component="Card" id="b00001"></doop-use>', [defaultTrue]).root, 'data-is-open'),
    ).toBe('true')
    expect(
      attrOf(
        expandRoot('<doop-use component="Card" id="b00002" is-open="false"></doop-use>', [defaultTrue]).root,
        'data-is-open',
      ),
    ).toBe('false')
  })

  it('keeps explicit data-doop-if working alongside the root data-<name> attribute', () => {
    const button = makeDef({
      id: 'btn1',
      name: 'Button',
      template:
        '<button data-doop-part="root"><span class="icon" data-doop-part="ico" data-doop-if="show-icon">*</span><span data-doop-part="lbl" data-doop-prop="label">Go</span></button>',
      props: [
        { name: 'label', type: 'text' },
        { name: 'show-icon', type: 'boolean', default: 'true' },
      ],
    })

    const on = expandRoot('<doop-use component="Button" id="c00001"></doop-use>', [button])
    expect(attrOf(on.root, 'data-show-icon')).toBe('true')
    expect(on.html).toContain('class="icon"')

    const off = expandRoot('<doop-use component="Button" id="c00002" show-icon="false"></doop-use>', [button])
    expect(attrOf(off.root, 'data-show-icon')).toBe('false')
    expect(off.html).not.toContain('class="icon"')

    const blank = expandRoot('<doop-use component="Button" id="c00003" show-icon="   "></doop-use>', [button])
    expect(attrOf(blank.root, 'data-show-icon')).toBe('false')
    expect(blank.html).not.toContain('class="icon"')
  })

  it('preserves declared boolean props without data-doop-if in derivePropsAndSlots without breaking data-doop-if defaults', () => {
    const standalone = derivePropsAndSlots(
      '<div data-doop-part="root"><span data-doop-part="lbl" data-doop-prop="label">Hi</span></div>',
      [
        { name: 'active', type: 'boolean', default: 'false' },
        { name: 'selected', type: 'boolean' },
      ],
    )
    expect(standalone.props.find((p) => p.name === 'active')).toEqual({
      name: 'active',
      type: 'boolean',
      default: 'false',
    })
    expect(standalone.props.find((p) => p.name === 'selected')).toEqual({ name: 'selected', type: 'boolean' })

    const conditional = derivePropsAndSlots(
      '<button data-doop-part="root"><i data-doop-part="ico" data-doop-if="caret">v</i></button>',
      [{ name: 'caret', type: 'boolean' }],
    )
    expect(conditional.props.find((p) => p.name === 'caret')).toEqual({
      name: 'caret',
      type: 'boolean',
      default: 'true',
    })
  })

  it('avoids colliding with data-doop-* attributes, invalid names, and unrelated root bindings or overrides', () => {
    const guarded = makeDef({
      id: 'grd1',
      name: 'Guarded',
      template: '<div data-doop-part="root" data-doop-prop="data-custom:other">Hi</div>',
      props: [
        { name: 'doop-id', type: 'boolean', default: 'true' },
        { name: 'doop-instance', type: 'boolean', default: 'true' },
        { name: 'Bad Name', type: 'boolean', default: 'true' },
        { name: 'custom', type: 'boolean', default: 'false' },
        { name: 'other', type: 'text' },
        { name: 'active', type: 'boolean', default: 'true' },
      ],
    })

    const rendered = expandRoot('<doop-use component="Guarded" id="d00001" other="kept" data-extra="ok"></doop-use>', [
      guarded,
    ])
    expect(attrOf(rendered.root, DOOP_ATTR.id)).toBe('d00001')
    expect(attrOf(rendered.root, DOOP_ATTR.instance)).toBe('grd1')
    expect(attrOf(rendered.root, 'data-custom')).toBe('kept')
    expect(attrOf(rendered.root, 'data-extra')).toBe('ok')
    expect(attrOf(rendered.root, 'data-active')).toBe('true')
    expect(attrOf(rendered.root, 'data-Bad Name')).toBeUndefined()

    const edited = rendered.html.replace('data-custom="kept"', 'data-custom="changed"')
    const ctx = contextOfDefs(() => [guarded])
    const state = reconcileInstance(parseTemplateRoot(edited)!, ctx)!
    expect(state.overrides.props?.other).toBe('changed')
    expect(state.overrides.props?.custom).toBeUndefined()
  })

  it('works with aria-expanded bound to the same boolean prop and nested instances', () => {
    const panel = makeDef({
      id: 'pnl1',
      name: 'Panel',
      template:
        '<div data-doop-part="root" data-doop-prop="aria-expanded:open"><p data-doop-part="body" data-doop-if="open">Body</p></div>',
      props: [{ name: 'open', type: 'boolean', default: 'true' }],
    })
    const closed = expandRoot('<doop-use component="Panel" id="e00001" open="false"></doop-use>', [panel])
    expect(attrOf(closed.root, 'aria-expanded')).toBe('false')
    expect(attrOf(closed.root, 'data-open')).toBe('false')
    expect(closed.html).not.toContain('Body')

    const chip = makeDef({
      id: 'chp1',
      name: 'Chip',
      template: '<span data-doop-part="root">Chip</span>',
      props: [{ name: 'selected', type: 'boolean', default: 'false' }],
    })
    const outer = makeDef({
      id: 'out1',
      name: 'Group',
      template:
        '<section data-doop-part="root"><doop-use data-doop-part="item" component="Chip" selected="true"></doop-use></section>',
      props: [],
    })
    const nested = expandRoot('<doop-use component="Group" id="e00002"></doop-use>', [chip, outer])
    expect(nested.html).toContain('data-selected="true"')
  })

  it('reconciles DOM edits of data-<boolean> into overrides.props and ignores missing legacy attrs', () => {
    const card = makeDef({
      props: [
        { name: 'label', type: 'text' },
        { name: 'active', type: 'boolean', default: 'false' },
      ],
    })
    const ctx = contextOfDefs(() => [card])
    const baseHtml = expandUses('<doop-use component="Card" id="f00001"></doop-use>', ctx)
    expect(attrOf(parseTemplateRoot(baseHtml)!, 'data-active')).toBe('false')

    const toggled = baseHtml.replace('data-active="false"', 'data-active="true"')
    const state = reconcileInstance(parseTemplateRoot(toggled)!, ctx)!
    expect(state.overrides.props?.active).toBe('true')
    expect(state.overrides.parts).toBeUndefined()

    const prepared = prepareInstances(toggled, ctx)
    expect(attrOf(parseTemplateRoot(prepared)!, 'data-active')).toBe('true')
    expect(prepared).not.toContain(DOOP_ATTR.overrides)

    const backToDefault = prepared.replace('data-active="true"', 'data-active="false"')
    const resetState = reconcileInstance(parseTemplateRoot(backToDefault)!, ctx)!
    expect(resetState.overrides.props).toBeUndefined()

    const legacyHtml = baseHtml.replace(' data-active="false"', '')
    const legacyState = reconcileInstance(parseTemplateRoot(legacyHtml)!, ctx)!
    expect(legacyState.overrides.parts).toBeUndefined()
    expect(legacyState.overrides.props).toBeUndefined()
    const upgraded = prepareInstances(legacyHtml, ctx)
    expect(attrOf(parseTemplateRoot(upgraded)!, 'data-active')).toBe('false')
    expect(upgraded).not.toContain(DOOP_ATTR.overrides)
  })
})

describe('boolean component props in CSS extraction and unmatched checks', () => {
  it('keeps [data-selected="true"] and [data-selected="false"] rules in prepareMains for an unbound boolean prop', () => {
    const store = makeCommandStore()
    store.saveComponent(
      blankComponent(() => 'chip1', {
        name: 'Chip',
        props: [{ name: 'selected', type: 'boolean' }],
        by: 'Tester',
        now: 1,
      }),
    )
    const html = `<!doctype html><html><head><style>
[data-selected="true"] { color: green }
[data-selected="false"] { color: gray }
.nonexistent { color: red }
</style></head><body><button class="chip" ${DOOP_ATTR.component}="chip1"><span data-doop-prop="label">Tag</span></button></body></html>`

    prepareFrameHtml(store, 'chip-main', html, 'Tester')

    const saved = store.components().find((def) => def.id === 'chip1')!
    expect(saved.props.find((prop) => prop.name === 'selected')).toEqual({ name: 'selected', type: 'boolean' })
    expect(saved.css).toContain('[data-selected="true"]')
    expect(saved.css).toContain('[data-selected="false"]')
    expect(saved.rawCss).toContain('[data-selected="true"]')
    expect(saved.rawCss).toContain('[data-selected="false"]')
    expect(saved.css).not.toContain('.nonexistent')
    expect(saved.rawCss).not.toContain('.nonexistent')
  })

  it('reports no unmatched CSS issues for unbound boolean state selectors while still flagging .nonexistent', () => {
    const store = makeCommandStore()
    const created = createFromHtml(store, {
      name: 'Chip',
      html: '<button class="chip" data-doop-part="root"><span data-doop-part="lbl" data-doop-prop="label">Tag</span></button>',
      css: '[data-selected="true"] { color: green }\n[data-selected="false"] { color: gray }',
      props: [
        { name: 'label', type: 'text' },
        { name: 'selected', type: 'boolean' },
      ],
      autoProps: false,
    })
    const mainFrameId = created.component.mainFrameId!
    expect(created.component.css).toContain('[data-selected="true"]')
    expect(created.component.css).toContain('[data-selected="false"]')
    expect(created.component.rawCss).toContain('[data-selected="true"]')
    expect(created.component.rawCss).toContain('[data-selected="false"]')
    expect(
      store.issuesOf(mainFrameId).filter((issue) => issue.code === 'css_not_kept' || issue.code === 'css_unmatched'),
    ).toEqual([])

    const updated = updateComponentIn(store, created.component.id, {
      css: '[data-selected="true"] { color: green }\n[data-selected="false"] { color: gray }\n.nonexistent { color: red }',
    })
    expect(updated.component.css).toContain('[data-selected="true"]')
    expect(updated.component.css).toContain('[data-selected="false"]')
    expect(updated.component.css).not.toContain('.nonexistent')
    const cssIssues = store
      .issuesOf(mainFrameId)
      .filter((issue) => issue.code === 'css_not_kept' || issue.code === 'css_unmatched')
    expect(cssIssues).toHaveLength(1)
    expect(cssIssues[0]!.code).toBe('css_not_kept')
    expect(cssIssues[0]!.message).toContain('.nonexistent')
    expect(cssIssues[0]!.message).not.toContain('data-selected')
  })
})

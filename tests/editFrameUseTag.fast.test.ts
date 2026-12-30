import { expect, it } from 'vitest'
import { matchFrameEdit, type FrameForms } from '../shared/frameCommands.ts'
import type { ComponentDef } from '../shared/components.ts'

const button = {
  id: 'cbutton001',
  name: 'Button',
  template:
    '<button data-doop-part="root" data-doop-prop="data-tone:tone"><span data-doop-prop="label">Pair</span></button>',
  props: [
    { name: 'label', type: 'text' },
    { name: 'tone', type: 'enum', options: ['solid', 'ghost'], default: 'solid' },
  ],
} as unknown as ComponentDef

const escaped = {
  id: 'cescaped01',
  name: 'Escaped',
  template: '<span data-doop-part="root" data-doop-prop="label">A &amp; B</span>',
  props: [{ name: 'label', type: 'text', default: 'A & B' }],
} as unknown as ComponentDef

const panel = {
  id: 'cpanel001',
  name: 'Panel',
  props: [],
  template:
    '<section data-doop-part="root"><div data-doop-slot="content" data-doop-part="slot"><p>Default</p></div></section>',
} as unknown as ComponentDef

const forms = (compact: string): FrameForms => ({ stored: compact, compact, composed: compact })
const replacement = '<doop-use component="Button" label="Paired" tone="ghost" id="abc123"></doop-use>'

it('finds a <doop-use> whose attributes were reordered and given an id', () => {
  const result = matchFrameEdit(
    forms('<doop-use component="Button" id="abc123" label="Pair"></doop-use>'),
    '<doop-use label="Pair" component="Button"></doop-use>',
    replacement,
    [button],
  )
  expect(result).toEqual({ ok: true, html: replacement })
})

it('finds a <doop-use> whose default prop was left out of the rewritten markup', () => {
  const result = matchFrameEdit(
    forms('<doop-use component="Button" id="abc123" label="Pair"></doop-use>'),
    '<doop-use component="Button" tone="solid" label="Pair"></doop-use>',
    replacement,
    [button],
  )
  expect(result).toEqual({ ok: true, html: replacement })
})

it('finds an opening <doop-use> tag quoted without its closing tag', () => {
  const result = matchFrameEdit(
    forms('<doop-use component="Button" id="abc123" label="Pair"></doop-use>'),
    '<doop-use tone="solid" label="Pair" component="Button">',
    '<doop-use tone="ghost" label="Paired" component="Button">',
    [button],
  )
  expect(result).toEqual({
    ok: true,
    html: '<doop-use tone="ghost" label="Paired" component="Button" id="abc123"></doop-use>',
  })
})

it('keeps the matched instance id when the replacement has none', () => {
  const result = matchFrameEdit(
    forms('<doop-use component="Button" id="abc123" label="Pair"></doop-use>'),
    '<doop-use label="Pair" component="Button"></doop-use>',
    '<doop-use component="Button" label="Paired" tone="ghost"></doop-use>',
    [button],
  )
  expect(result).toEqual({
    ok: true,
    html: '<doop-use component="Button" label="Paired" tone="ghost" id="abc123"></doop-use>',
  })
})

it('compares escaped attribute values and escaped defaults', () => {
  const replacement = '<doop-use component="Escaped" label="A &amp; C"></doop-use>'
  const value = matchFrameEdit(
    forms('<doop-use component="Escaped" id="e10001" label="A &amp; B"></doop-use>'),
    '<doop-use component="Escaped" label="A & B"></doop-use>',
    replacement,
    [escaped],
  )
  expect(value).toEqual({
    ok: true,
    html: '<doop-use component="Escaped" label="A &amp; C" id="e10001"></doop-use>',
  })
  const fallback = matchFrameEdit(
    forms('<doop-use component="Escaped" id="e20002"></doop-use>'),
    '<doop-use component="Escaped" label="A &amp; B"></doop-use>',
    replacement,
    [escaped],
  )
  expect(fallback).toEqual({
    ok: true,
    html: '<doop-use component="Escaped" label="A &amp; C" id="e20002"></doop-use>',
  })
})

it('matches slot children after Doop wraps them in slot templates', () => {
  const result = matchFrameEdit(
    forms(
      '<doop-use component="Panel" id="panel1"><template slot="content" data-doop-slot-key="slot"><b>Mine</b></template></doop-use>',
    ),
    '<doop-use component="Panel"><b>Mine</b></doop-use>',
    '<doop-use component="Panel"><b>Yours</b></doop-use>',
    [panel],
  )
  expect(result).toEqual({
    ok: true,
    html: '<doop-use component="Panel" id="panel1"><b>Yours</b></doop-use>',
  })
})

it('does not match a <doop-use> with another prop value or an extra non-default prop', () => {
  const wrongValue = matchFrameEdit(
    forms('<doop-use component="Button" id="abc123" label="Pair" tone="ghost"></doop-use>'),
    '<doop-use component="Button" tone="solid" label="Pair"></doop-use>',
    replacement,
    [button],
  )
  expect(wrongValue).toEqual({ ok: false, problem: { problem: 'not_found' } })
  const extra = matchFrameEdit(
    forms('<doop-use component="Button" id="abc123" label="Pair" tone="solid" other="x"></doop-use>'),
    '<doop-use component="Button" tone="solid" label="Pair"></doop-use>',
    replacement,
    [button],
  )
  expect(extra).toEqual({ ok: false, problem: { problem: 'not_found' } })
})

it('reports two matching <doop-use> tags as ambiguous', () => {
  const html =
    '<doop-use component="Button" id="one234" label="Pair"></doop-use><doop-use component="Button" id="two345" label="Pair"></doop-use>'
  const result = matchFrameEdit(forms(html), '<doop-use label="Pair" component="Button"></doop-use>', replacement, [
    button,
  ])
  expect(result).toEqual({ ok: false, problem: { problem: 'ambiguous', count: 2 } })
})

import { expect, it } from 'vitest'
import { blankComponent } from '../shared/framePipeline.ts'
import { needsWaking, readsKeptRevisions, wakingHtml } from '../shared/frameWake.ts'

const defs = Array.from({ length: 500 }, (_, i) => ({
  ...blankComponent(() => `cmp${String(i).padStart(3, '0')}`, { name: `Component ${i}`, by: 'Ada', now: 1 }),
  template: '<span>current</span>',
  rev: 1,
  renderRev: 1,
}))

const marker = (id: string, rev = 1) => `<span data-doop-instance="${id}" data-doop-rev="${rev}">old</span>`
const frame = (instances: string[]) => `<main>${instances.join('')}</main>`

it('checks every written-out instance against the components without changing revision semantics', () => {
  const current = frame(defs.map((def) => marker(def.id)))
  expect(needsWaking(current, defs)).toBe(false)
  expect(readsKeptRevisions(current, defs)).toBe(false)

  const behind = `${current}${marker('cmp499', 0)}`
  expect(needsWaking(behind, defs)).toBe(true)
  expect(readsKeptRevisions(behind, defs)).toBe(true)
})

it('keeps the first definition for a duplicated id and still reports every consulted reference', () => {
  const first = { ...defs[0]!, renderRev: 1 }
  const duplicate = { ...defs[0]!, name: 'Later duplicate', renderRev: 5 }
  const html = frame([marker(first.id), marker('missing'), marker(defs[1]!.id)])
  expect(needsWaking(html, [first, duplicate])).toBe(false)

  const consulted: string[] = []
  expect(
    wakingHtml(html, [first, duplicate], 'test frame', undefined, undefined, { lookup: (ref) => consulted.push(ref) }),
  ).toBe(html)
  expect(consulted).toEqual([first.id, 'missing', defs[1]!.id])
})

import { DOOP_ATTR } from './doopAttrs.ts'

/**
 * How a stored reference says which slot its content is in: `<template slot="<name>"
 * data-doop-slot-key="<part key>">` (`slotFill`, shared/componentEngine.ts). The key stays the
 * slot's when it is renamed, so it decides; the name is for reading. References stored before there were keys have the name alone and are
 * not rewritten for it, so stored text is compared here with either form taken for the other.
 */

/* a quote, in markup or in the markup an overrides attribute holds at any depth: JSON, then escaped */
const QUOTE = String.raw`\\*(?:"|&(?:amp;)*quot;)`
const KEY = ` ${DOOP_ATTR.slotKey}=${QUOTE}([^"&\\\\]*)${QUOTE}`
const KEYS = new RegExp(KEY, 'g')
const FILLS = new RegExp(` slot=${QUOTE}(.*?)${QUOTE}(?:${KEY})?`, 'g')

/** Are these the attributes of a slot's content as references write it: its name, then its key
 *  when stored, and nothing else? */
export function isSlotFill(attrs: ArrayLike<{ name: string }>): boolean {
  return (
    attrs[0]?.name === 'slot' && (attrs.length === 1 || (attrs.length === 2 && attrs[1]?.name === DOOP_ATTR.slotKey))
  )
}

export function withoutSlotKeys(markup: string): string {
  return markup.includes(DOOP_ATTR.slotKey) ? markup.replace(KEYS, '') : markup
}

/** Stored markup as someone edited it from `before`. Content they gave another slot's name goes to
 *  that slot: the key left beside the name is dropped. */
export function slotsAsEdited(markup: string, before: string): string {
  return markup.replace(FILLS, (fill) => (before.includes(fill) ? fill : withoutSlotKeys(fill)))
}

/** Do two stored texts say the same? Each slot is told by its key where both have one, else by
 *  its name; the rest is compared as it stands. */
export function sameStored(a: string, b: string): boolean {
  if (a === b) return true
  if (a.replace(FILLS, '') !== b.replace(FILLS, '')) return false
  const others = [...b.matchAll(FILLS)]
  const slots = [...a.matchAll(FILLS)]
  return (
    slots.length === others.length &&
    slots.every(([, name, key], at) => {
      const [, otherName, otherKey] = others[at]!
      return key !== undefined && otherKey !== undefined ? key === otherKey : name === otherName
    })
  )
}

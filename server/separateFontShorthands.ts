import { parentPort, workerData } from 'node:worker_threads'
import postcss, { type Container } from 'postcss'

/* Chromium serialises variable and system font shorthands as empty longhands if a later
   declaration overrides part of it. Split the source at the shorthand so the
   declarations keep their cascade order in two rules with the same selector. */
const css = workerData as string
const isConditional = (name: string) => /^(?:media|supports|container|layer|starting-style)$/i.test(name)
const sheet = postcss.parse(css)
// Index each block once so repeated shorthands do not rescan all later declarations.
const lastOverride = new Map<Container, number>()
sheet.walkDecls(/^(?:font-|line-height$)/i, (decl) => {
  const offset = decl.source?.start?.offset
  if (decl.parent && offset !== undefined) lastOverride.set(decl.parent, offset)
})

const parts: string[] = []
let start = 0
let repeated = 0
sheet.walkDecls(/^font$/i, (font) => {
  const rule = font.parent
  const from = font.source?.start?.offset
  const end = font.source?.end?.offset
  if (!rule || from === undefined || end === undefined || css[end - 1] !== ';') return
  if (!/var\(/i.test(font.value) && !/^[-\w]+$/.test(font.value)) return
  if ((lastOverride.get(rule) ?? -1) < end) return
  if (rule.type === 'rule' || (rule.type === 'atrule' && rule.name.toLowerCase() === 'scope')) {
    // Bare declarations in @scope target its root. Reopen it just like a selector.
    const header = rule.type === 'rule' ? rule.selector : `@scope ${rule.params}`
    // A single long selector with many shorthands must not multiply the input size.
    repeated += header.length
    if (repeated > css.length) return false
    parts.push(css.slice(start, end), '}', header, '{')
  } else {
    let enclosing = rule.parent
    if (rule.type !== 'atrule' || !isConditional(rule.name)) return
    while (enclosing?.type === 'atrule' && isConditional(enclosing.name)) enclosing = enclosing.parent
    if (enclosing?.type !== 'rule') return
    // A nested conditional inherits the enclosing selector, including its pseudo-element.
    parts.push(css.slice(start, from), '@media all{', css.slice(from, end), '}')
  }
  start = end
})
parts.push(css.slice(start))
parentPort?.postMessage(parts.join(''))

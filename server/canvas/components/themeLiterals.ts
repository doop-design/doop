import type { DefaultTreeAdapterTypes as Tree } from 'parse5'
import type { Container, Rule } from 'postcss'
import safeParse from 'postcss-safe-parser'
import { parseTemplateRoot } from '../../../shared/componentEngine.ts'
import { DOOP_ATTR } from '../../../shared/doopAttrs.ts'
import { elementIs } from '../../../shared/parse5Select.ts'
import { authoredValue, COLOR_CALL, COLORLESS, spelled, withoutCalls } from './tokenLiterals.ts'

/**
 * The colors some CSS writes out that stay as they are when a frame switches to a theme. A color
 * follows the theme when it comes from a token, or when the CSS sets the same property on the same
 * element again under `[data-doop-theme="…"]`: a rule with the same selector, or for a style attribute an
 * important rule that matches its element.
 */

export interface ThemelessColor {
  property: string
  value: string
}

const THEME_ATTRIBUTE = new RegExp(`\\[\\s*${DOOP_ATTR.theme}\\s*(?:=\\s*["']?([\\w-]*)["']?\\s*)?\\]`, 'gi')
const COLOR = new RegExp(`#[0-9a-f]{3,8}\\b|(?<![\\w-])(?:white|black)(?![\\w-])|${COLOR_CALL.source}`, 'gi')
const UNSEEN = /^#(?:[0-9a-f]{3}0|[0-9a-f]{6}00)$|\/ ?0(?:\.0*)?%? ?\)$|^(?:rgb|hsl)a\((?:[^,]*,){3} ?0(?:\.0*)?%? ?\)$/

/** The theme a canvas calls dark: `dark`, or a name with that word in it (`brand-dark`). */
export function darkThemeOf(themes: readonly string[]): string | undefined {
  return themes.find((theme) => theme === 'dark') ?? themes.find((theme) => theme.split('-').includes('dark'))
}

/** Colors a mixture or a relative color takes from the theme or the text around it; a var() has lost
 *  its name's brackets by then (`authoredValue`). */
const FOLLOWS = /\b(?:var|light-dark|currentcolor)\b/i
/** A state holds some of the time: a rule for it does not change the element at rest. */
const STATE = /:(?:hover|active|visited|focus|focus-within|focus-visible|target)\b/i

/** What the declarations of a block are about. Nested rules are named by the block around them,
 *  never written out in full: lists nested in lists would double at every level. */
interface Block {
  /** the element `&` stands for in this block, the same number for the same selectors under another theme */
  scope: number
  /** each selector without its theme condition, by name and as written, with its themes */
  targets: { name: string; plain: string; themes: readonly string[] }[]
  /** themes that hold for the whole block */
  themes: readonly string[]
  /** the at-rules around it, as a number: 0 when there are none */
  condition: number
  /** inside `@media (prefers-color-scheme: …)`, which a canvas theme does not switch */
  scheme: boolean
}

const TOP: Block = { scope: 0, targets: [], themes: [], condition: 0, scheme: false }
/** Selectors read per rule: a longer list is generated, and its first ones tell enough. */
const MAX_SELECTORS = 50
/** Important dark rules tried on an element with a style attribute. */
const MAX_IMPORTANT = 50

/** A selector without its theme condition, spelled one way: `html[data-doop-theme="dark"]  .a>.b` is `.a>.b`. */
function withoutTheme(selector: string): string {
  return selector
    .replace(THEME_ATTRIBUTE, '')
    .replace(/:(?:is|where)\(\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?([>+~]) ?/g, '$1')
    .trim()
    .replace(/^(?::root|html|body)(?=[ >])/i, '')
    .replace(/^[ >]/, '')
}

function ruleBlock(rule: Rule, outer: Block, numbered: (name: string) => number): Block {
  const targets = rule.selectors.slice(0, MAX_SELECTORS).map((selector) => {
    const plain = withoutTheme(selector)
    const themes = [...selector.matchAll(THEME_ATTRIBUTE)].map((match) => match[1] ?? '')
    return {
      name: plain === '&' ? `&${outer.scope}` : `${outer.scope} ${plain}`,
      plain,
      themes: [...outer.themes, ...themes],
    }
  })
  const names = targets.map(({ plain }) => plain).join()
  return {
    scope: names === '&' ? outer.scope : numbered(`${outer.scope} ${names}`),
    targets,
    themes: targets.find(({ themes }) => themes.length === outer.themes.length)?.themes ?? targets[0]?.themes ?? [],
    condition: outer.condition,
    scheme: outer.scheme,
  }
}

const BORDER = /^border(?:-(top|right|bottom|left|(?:inline|block)(?:-(?:start|end))?))?(?:-color)?$/
/** The sides of a border each name stands for, the logical ones as in a page read left to right. */
const SIDES: Record<string, string[]> = {
  '': ['top', 'right', 'bottom', 'left'],
  inline: ['left', 'right'],
  'inline-start': ['left'],
  'inline-end': ['right'],
  block: ['top', 'bottom'],
  'block-start': ['top'],
  'block-end': ['bottom'],
}

/** The colors a property sets: `border-top` sets one of the four `border` does, `border-radius` none of them. */
function colorsSetBy(property: string): string[] {
  const border = BORDER.exec(property)
  if (border) {
    const side = border[1] ?? ''
    return (SIDES[side] ?? [side]).map((each) => `border-${each}`)
  }
  if (property === 'background') return ['background', 'background-image']
  return [property.startsWith('--') ? property : property.replace(/-color$/, '')]
}

/** The colors a declaration has to have replaced for none of its own to show. */
function colorsShownBy(property: string, value: string): string[] {
  if (property === 'background') return [/gradient\(/i.test(value) ? 'background-image' : 'background']
  return colorsSetBy(property)
}

/** The fixed colors a declaration's value names. */
function fixedColors(authored: string): string[] {
  const value = withoutCalls(
    withoutCalls(
      authored,
      (name) => /\bcolor-mix$/i.test(name),
      (inside) => !FOLLOWS.test(inside),
    ),
    (name) => /\blight-dark$/i.test(name),
  )
  return [...value.matchAll(COLOR)]
    .filter(([literal]) => !FOLLOWS.test(literal))
    .map(([literal]) => spelled(literal))
    .filter((color) => !UNSEEN.test(color))
}

/** Every element of a template that carries a style attribute. */
function styledElements(template: string): { el: Tree.Element; style: string }[] {
  const found: { el: Tree.Element; style: string }[] = []
  const root = parseTemplateRoot(template)
  const next: Tree.Node[] = root ? [root] : []
  for (let node = next.pop(); node; node = next.pop()) {
    if ('attrs' in node) {
      const style = node.attrs.find(({ name }) => name === 'style')?.value
      if (style) found.push({ el: node, style })
    }
    const children = 'content' in node ? node.content.childNodes : 'childNodes' in node ? node.childNodes : []
    for (let at = children.length - 1; at >= 0; at--) next.push(children[at]!)
  }
  return found
}

/** Each color a component's CSS and style attributes hardcode that no rule of it changes under
 *  `theme`, once per property. */
export function themelessColors(css: string, template: string, theme: string): ThemelessColor[] {
  const numbers = new Map<string, number>()
  const numbered = (name: string) => numbers.get(name) ?? numbers.set(name, numbers.size + 1).size
  const blocks = new Map<unknown, Block>()
  /* what the theme's own rules set, by selector, at-rules, weight and color */
  const covered = new Set<string>()
  const keyOf = (name: string, condition: number, important: boolean, color: string) =>
    `${condition}${important ? '!' : ' '}${color} ${name}`
  const important: { selector: string; colors: string[] }[] = []
  const written: (ThemelessColor & {
    names: string[]
    self: string
    colors: string[]
    block: Block
    heavy: boolean
  })[] = []
  safeParse(css).walk((node) => {
    const block = blocks.get(node.parent) ?? TOP
    if (node.type === 'rule') blocks.set(node, ruleBlock(node, block, numbered))
    if (node.type === 'atrule' && (node as Container).nodes)
      blocks.set(node, {
        ...block,
        condition: /^layer$/i.test(node.name)
          ? block.condition
          : numbered(`${block.condition} @${node.name} ${node.params}`),
        scheme: block.scheme || /prefers-color-scheme/i.test(node.params),
      })
    if (node.type !== 'decl') return
    const property = node.prop.toLowerCase()
    if (COLORLESS.test(property)) return
    const heavy = !!node.important
    for (const { name, plain, themes } of block.targets) {
      if (!themes.includes(theme)) continue
      const colors = colorsSetBy(property)
      for (const color of colors) {
        covered.add(keyOf(name, block.condition, heavy, color))
        /* an important rule beats one that is not, too */
        if (heavy) covered.add(keyOf(name, block.condition, false, color))
      }
      const whole = name.startsWith('0 ') && !STATE.test(plain)
      if (heavy && whole && !block.condition && important.length < MAX_IMPORTANT)
        important.push({ selector: plain || '*', colors })
    }
    const names = block.targets.filter(({ themes }) => !themes.length).map(({ name }) => name)
    if (!names.length || block.scheme) return
    const value = authoredValue(node.value)
    for (const color of fixedColors(value))
      written.push({
        property,
        value: color,
        names,
        self: `&${block.scope}`,
        colors: colorsShownBy(property, value),
        block,
        heavy,
      })
  })
  const found = new Map<string, ThemelessColor>()
  const add = (property: string, value: string) => found.set(`${property} ${value}`, { property, value })
  for (const { property, value, names, self, colors, block, heavy } of written) {
    const changed = (name: string) =>
      colors.every((color) =>
        [0, block.condition].some((condition) => covered.has(keyOf(name, condition, heavy, color))),
      )
    if (!changed(self) && !names.every(changed)) add(property, value)
  }
  for (const { el, style } of styledElements(template))
    safeParse(style).walkDecls((decl) => {
      const property = decl.prop.toLowerCase()
      if (COLORLESS.test(property)) return
      const value = authoredValue(decl.value)
      const fixed = fixedColors(value).filter((color) => !found.has(`${property} ${color}`))
      if (!fixed.length) return
      const beaten = (color: string) =>
        important.some(({ selector, colors }) => colors.includes(color) && elementIs(el, selector))
      if (decl.important || !colorsShownBy(property, value).every(beaten))
        for (const color of fixed) add(property, color)
    })
  return [...found.values()]
}

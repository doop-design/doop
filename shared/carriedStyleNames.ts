const VAR = /var\(\s*(--[\w-]+)/g
const KEYFRAMES = /@(-webkit-)?keyframes\s+([\w-]+)/g

function renameAnimations(text: string, renamed: Map<string, string>, animationVars: Set<string>): string {
  const swap = (value: string) => value.replace(/[\w-]+/g, (token) => renamed.get(token) ?? token)
  return text
    .replace(KEYFRAMES, (hit, prefix: string, name: string) =>
      renamed.has(name) ? `@${prefix ?? ''}keyframes ${renamed.get(name)}` : hit,
    )
    .replace(ANIMATION_DECLARATION, (_, head: string, value: string) => `${head}${swap(value)}`)
    .replace(/((--[\w-]+)\s*:\s*)([^;}]*)/g, (hit, head: string, name: string, value: string) =>
      animationVars.has(name) ? `${head}${swap(value)}` : hit,
    )
}

const ANIMATION_DECLARATION = /((?<![\w-])(?:-webkit-)?animation(?:-name)?\s*:\s*)([^;}]*)/g

function fontFaceFamilies(css: string): string[] {
  const out: string[] = []
  for (const face of css.matchAll(/@font-face\s*\{[^}]*\}/g)) {
    const m = /font-family\s*:\s*(["']?)([^;"']+)\1/i.exec(face[0])
    if (m) out.push(m[2]!.trim())
  }
  return out
}

function fontVariables(text: string): Set<string> {
  return variablesReadIn(text, /font(?:-family)?\s*:\s*([^;}]*)/gi)
}

function animationVariables(text: string): Set<string> {
  return variablesReadIn(text, ANIMATION_DECLARATION)
}

function variablesReadIn(text: string, declaration: RegExp): Set<string> {
  const vars = new Set<string>()
  for (const m of text.matchAll(declaration)) for (const v of m[m.length - 1]!.matchAll(VAR)) vars.add(v[1]!)
  let grew = true
  while (grew) {
    grew = false
    for (const m of text.matchAll(/(--[\w-]+)\s*:\s*([^;}]*)/g))
      if (vars.has(m[1]!))
        for (const v of m[2]!.matchAll(VAR))
          if (!vars.has(v[1]!)) {
            vars.add(v[1]!)
            grew = true
          }
  }
  return vars
}

function renameFamilies(text: string, renamed: Map<string, string>, fontVars: Set<string>): string {
  const lower = new Map([...renamed].map(([k, v]) => [k.toLowerCase(), v]))
  const swapList = (value: string) =>
    value
      .split(',')
      .map((item) => {
        const bare = item.trim().replace(/^["']|["']$/g, '')
        const next = lower.get(bare.toLowerCase())
        return next ? item.replace(bare, next) : item
      })
      .join(',')
  return text
    .replace(/(font-family\s*:\s*)([^;}]*)/gi, (_, head: string, value: string) => `${head}${swapList(value)}`)
    .replace(/((--[\w-]+)\s*:\s*)([^;}]*)/g, (hit, head: string, name: string, value: string) =>
      fontVars.has(name) ? `${head}${swapList(value)}` : hit,
    )
    .replace(/(\bfont\s*:\s*)([^;}]*)/gi, (_, head: string, value: string) => {
      const m = /^(.*?[\d.]+[a-z%]*(?:\s*\/\s*[\w.%-]+)?\s+)(.+)$/i.exec(value)
      return m ? `${head}${m[1]}${swapList(m[2]!)}` : `${head}${value}`
    })
}

export function carriedStyleRenamer(existing: string, css: string, suffix: string, inlineStyles: string) {
  const fresh = (name: string, taken: Set<string>) => {
    let next = `${name}-${suffix}`
    for (let n = 2; taken.has(next); n++) next = `${name}-${suffix}-${n}`
    taken.add(next)
    return next
  }
  const animations = new Set([...existing.matchAll(KEYFRAMES)].map((m) => m[2]!))
  const renamedAnimations = new Map<string, string>()
  for (const m of css.matchAll(KEYFRAMES)) {
    const name = m[2]!
    if (animations.has(name) && !renamedAnimations.has(name)) renamedAnimations.set(name, fresh(name, animations))
  }
  const families = new Set(fontFaceFamilies(existing).map((f) => f.toLowerCase()))
  const renamedFamilies = new Map<string, string>()
  for (const family of fontFaceFamilies(css))
    if (families.has(family.toLowerCase()) && !renamedFamilies.has(family))
      renamedFamilies.set(family, fresh(family, families))
  if (!renamedAnimations.size && !renamedFamilies.size) return
  const fontVars = fontVariables(`${css}\n${inlineStyles}`)
  const animationVars = animationVariables(`${css}\n${inlineStyles}`)
  return (text: string) => {
    if (renamedAnimations.size) text = renameAnimations(text, renamedAnimations, animationVars)
    if (renamedFamilies.size) text = renameFamilies(text, renamedFamilies, fontVars)
    return text
  }
}

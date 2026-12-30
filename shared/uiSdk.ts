import { allThemes, themeSelector, type DesignToken } from './designTokens.ts'
import { DOOP_ATTR } from './doopAttrs.ts'
import { withoutBlocks } from './htmlBlocks.ts'

/**
 * The UI SDK (`@ui-sdk/web`, vercel-labs/ui): around 60 unstyled, light-DOM Web Components
 * that carry behaviour, keyboard handling and ARIA — `<ui-switch>`, `<ui-select>`,
 * `<ui-dialog>`, `<ui-tabs>`. A frame builds with the tags and keeps owning the look:
 * the components ship no design of their own, and the canvas's tokens are what they
 * are told to paint with.
 *
 * What a document using them needs is composed in from here, the way a component's
 * stylesheet is (`shared/frameCompose.ts`):
 *
 *  - `<link data-doop-ui-sdk="css">` — the SDK's stylesheet, a token layer plus the
 *    `[data-slot]` display rules its behaviour assumes
 *  - `<style data-doop-ui-sdk="tokens">` — the canvas's design tokens mapped onto the
 *    SDK's `--ui-*` custom properties, so a component looks designed by default
 *  - `<script type="module" data-doop-ui-sdk="elements">` — imports exactly the element
 *    modules the document writes tags for
 *
 * and `stripUiSdkBlocks` takes them out again. A document with no `ui-*` tag gets
 * nothing at all. The tags are upgraded synchronously by those imports, which is what
 * makes a frame screenshot show them rendered rather than as plain text: the SDK's own
 * loader (`web.js`) discovers tags and fetches their module lazily, which loses every
 * race against a capture.
 */

/** Pinned in `package.json`; the version is part of what a frame renders. */
export const UI_SDK_VERSION = '0.1.0-beta.24'

/** Where `server/index.ts` mounts `node_modules/@ui-sdk/web/browser`. */
export const UI_SDK_BASE = '/ui-sdk'

/** `browser/web/`, one module per tag family, exactly the SDK's loader's own list —
 *  `ui-select-item` is part of `select`, and `core.js` is brought by them. */
const UI_SDK_MODULES = [
  'accordion',
  'alert-dialog',
  'autocomplete',
  'avatar',
  'button',
  'calendar',
  'carousel',
  'checkbox',
  'collapsible',
  'color-picker',
  'combobox',
  'command',
  'date-input',
  'date-picker',
  'dialog',
  'drawer',
  'field',
  'file-input',
  'hover-card',
  'image-cropper',
  'input',
  'label',
  'listbox',
  'menu',
  'menubar',
  'meter',
  'navigation-menu',
  'number-input',
  'otp-input',
  'overlays',
  'pagination',
  'password-input',
  'popover',
  'preferences',
  'progress',
  'radio',
  'rating',
  'resizable',
  'scroll-area',
  'segmented-control',
  'select',
  'separator',
  'slider',
  'switch',
  'tabs',
  'textarea',
  'time-input',
  'timeline',
  'toast',
  'toggle',
  'token-input',
  'toolbar',
  'tooltip',
  'tree',
  'trigger-menu',
  'waterfall',
] as const

/** The SDK's own rule: a tag belongs to the longest family it starts with, so
 *  `ui-select-item` loads `select` and `ui-alert-dialog-title` loads `alert-dialog`.
 *  The family's plural form is the module's file name (`ui-tab` → `tabs.js`). */
function moduleOf(tag: string): string | undefined {
  let bestForm = ''
  let best: string | undefined
  for (const name of UI_SDK_MODULES) {
    for (const form of [name, name.replace(/s$/, '')]) {
      if (tag !== form && !tag.startsWith(`${form}-`)) continue
      if (form.length <= bestForm.length) continue
      bestForm = form
      best = name
    }
  }
  return best
}

/** The element modules this document's tags need, in the order they sort. HTML tag names
 *  are read case-insensitively, so `<UI-SWITCH>` is the switch the browser sees. */
export function uiSdkTagsUsed(html: string): string[] {
  if (!/<ui-/i.test(html)) return []
  const used = new Set<string>()
  for (const match of html.matchAll(/<(ui-[a-z0-9]+(?:-[a-z0-9]+)*)/gi)) {
    const name = moduleOf(match[1]!.toLowerCase().slice(3))
    if (name) used.add(name)
  }
  return [...used].sort()
}

/**
 * The canvas token each `--ui-*` role is filled from, best name first. An alias, not a
 * copy of the value: `var(--accent)` is substituted where it is declared, so the bridge is
 * declared on the root and again on every theme selector (`tokensCss` does the same for
 * the canvas's own aliases). A canvas that already names the SDK's property wins.
 */
const TOKEN_ROLES: readonly (readonly [string, ...string[]])[] = [
  ['--ui-background', '--surface', '--background', '--bg', '--canvas'],
  ['--ui-foreground', '--ink', '--foreground', '--text', '--fg'],
  ['--ui-muted', '--surface-sunken', '--surface-muted', '--muted', '--bg-muted'],
  ['--ui-muted-foreground', '--ink-muted', '--muted-foreground', '--text-muted'],
  ['--ui-border', '--line', '--border', '--border-color'],
  ['--ui-input', '--line', '--input', '--border'],
  ['--ui-primary', '--accent', '--primary', '--brand'],
  ['--ui-primary-foreground', '--accent-ink', '--on-accent', '--primary-foreground'],
  ['--ui-destructive', '--danger', '--destructive', '--error', '--red'],
  ['--ui-ring', '--focus-ring', '--ring', '--accent'],
  ['--ui-radius', '--radius-control', '--radius', '--radius-md'],
  ['--ui-spacing', '--space-1', '--spacing'],
  ['--ui-font-sans', '--font-ui', '--font-sans', '--font-body'],
  ['--ui-font-mono', '--font-mono', '--font-code'],
  ['--ui-font-size', '--text-sm', '--font-size'],
  ['--ui-line-height', '--leading', '--line-height'],
]

/** Every canvas token the bridge can read, role names included: what a legacy connection
 *  has to be sent a frame again for, though the frame's source names none of them. */
export const UI_SDK_BRIDGE_NAMES: ReadonlySet<string> = new Set(
  TOKEN_ROLES.flatMap(([role, ...sources]) => [role, ...sources]),
)

interface Bridge {
  css: string
  /** canvas tokens whose values the linked stylesheet reads through the bridge */
  tokens: string[]
  /** every canvas token that would change the bridge, made or not */
  candidates: string[]
}

function tokenBridge(tokens: readonly DesignToken[], themes: readonly string[]): Bridge {
  const names = new Set(tokens.map((token) => token.name))
  const aliases: string[] = []
  const reads: string[] = []
  const candidates: string[] = []
  for (const [role, ...sources] of TOKEN_ROLES) {
    candidates.push(role)
    /* a canvas that names the SDK's property itself wins: no alias, and its own value is
       what the linked stylesheet reads, so it has to reach the token block */
    if (names.has(role)) {
      reads.push(role)
      continue
    }
    const source = sources.find((name) => names.has(name))
    /* only a name ahead of the winner can change the bridge: one after it would lose
       again, so creating it is no reason to compose the frame anew */
    candidates.push(...sources.slice(0, source ? sources.indexOf(source) + 1 : sources.length))
    if (!source) continue
    reads.push(source)
    aliases.push(`${role}:var(${source})`)
  }
  if (!aliases.length) return { css: '', tokens: reads, candidates }
  const body = aliases.join(';')
  return {
    css: [`:root{${body}}`, ...allThemes(tokens, themes).map((theme) => `${themeSelector(theme)}{${body}}`)].join('\n'),
    tokens: reads,
    candidates,
  }
}

export interface UiSdkHead {
  /** the blocks for the document's head; '' when it names no `ui-*` tag */
  html: string
  /** canvas tokens the SDK's stylesheet reads: their values must be in the token block */
  tokens: string[]
  /** every canvas token whose appearance would change these blocks, made or not, so a
   *  render that used them goes stale when one is created */
  candidates: string[]
}

export interface UiSdkOptions {
  /** the canvas's themes, for the bridge's per-theme blocks */
  themes?: readonly string[]
  /** an exported document's origin: its links and imports are absolute, so a saved file
   *  loads them from the server rather than from `file://` */
  origin?: string
}

/** The SDK's blocks for this document. `frameCompose` strips first, so stale blocks never
 *  double. */
export function uiSdkHead(html: string, tokens: readonly DesignToken[], options: UiSdkOptions = {}): UiSdkHead {
  const tags = uiSdkTagsUsed(stripUiSdkBlocks(html))
  if (!tags.length) return { html: '', tokens: [], candidates: [] }
  const bridge = tokenBridge(tokens, options.themes ?? [])
  const base = options.origin ? `${options.origin.replace(/\/+$/, '')}${UI_SDK_BASE}` : UI_SDK_BASE
  /* the version is in every URL: a pinned SDK upgrade is a new cache key, so a
     frame cannot be served a stylesheet or module from the one before it */
  const blocks = [
    `<link rel="stylesheet" ${DOOP_ATTR.uiSdk}="css" href="${base}/web.css?v=${UI_SDK_VERSION}">`,
    ...(bridge.css ? [`<style ${DOOP_ATTR.uiSdk}="tokens">\n${bridge.css}\n</style>`] : []),
    `<script type="module" ${DOOP_ATTR.uiSdk}="elements">\n${tags
      .map((tag) => `import '${base}/web/${tag}.js?v=${UI_SDK_VERSION}'`)
      .join('\n')}\n</script>`,
  ]
  return { html: blocks.join('\n'), tokens: bridge.tokens, candidates: bridge.candidates }
}

const UI_SDK_MARK = new RegExp(`\\s${DOOP_ATTR.uiSdk}(?:="[^"]*")?`, 'i')

/** The document without the SDK's blocks: its source, as a canvas stores it. */
export function stripUiSdkBlocks(html: string): string {
  if (!html.includes(DOOP_ATTR.uiSdk)) return html
  const linked = withoutBlocks(html, 'link', UI_SDK_MARK, { line: true })
  const styled = withoutBlocks(linked, 'style', UI_SDK_MARK, { line: true })
  return withoutBlocks(styled, 'script', UI_SDK_MARK, { line: true })
}

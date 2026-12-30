import type { DefaultTreeAdapterTypes as Tree } from 'parse5'
import { parse } from '../../canvas/workBudget.ts'
import { DOOP_ATTR } from '../../../shared/doopAttrs.ts'

/* Attribute values that are copy, navigation or metadata: changing only one does not ask for a
   fresh visual review. Every other attribute is treated as visual, so a rendering attribute this
   list does not know about (an input's type, SVG stroke-dashoffset, …) still asks for review. */
const COPY_ATTRS = new Set([
  'placeholder',
  'value',
  'alt',
  'title',
  'aria-label',
  'aria-description',
  'aria-valuetext',
  'aria-roledescription',
  'target',
  'rel',
  'download',
  'ping',
  'hreflang',
  'referrerpolicy',
  'autocomplete',
  'autocapitalize',
  'spellcheck',
  'inputmode',
  'enterkeyhint',
  'tabindex',
  'accesskey',
  'draggable',
  'contenteditable',
  'id',
  'name',
  'for',
  'form',
])

const NON_VISUAL_DOOP_ATTRS = new Set<string>([DOOP_ATTR.id, DOOP_ATTR.name, DOOP_ATTR.locked])

/** Text in these elements is code or styles, not copy: a change there can change the look. */
const RAW_TEXT = new Set(['style', 'script'])

function visualValue(name: string, tag?: string): boolean {
  const attr = name.toLowerCase()
  if (attr.startsWith('data-doop-')) return !NON_VISUAL_DOOP_ATTRS.has(attr)
  if (attr.startsWith('data-')) return false
  /* an anchor's href is navigation; a stylesheet link, use or image href changes the render */
  if (attr === 'href') return tag === 'link' || tag === 'use' || tag === 'image' || tag === 'feimage'
  return !COPY_ATTRS.has(attr)
}

function signature(html: string): string {
  const parts: string[] = []
  const walk = (node: Tree.Node, parentTag?: string) => {
    if (node.nodeName === '#text') {
      /* ordinary text is copy: replacing a label does not change structure or style */
      if (parentTag && RAW_TEXT.has(parentTag)) parts.push('text', JSON.stringify((node as Tree.TextNode).value))
      return
    }
    if (node.nodeName === '#comment' || node.nodeName === '#documentType') return
    const element = node as Tree.Element
    if (element.tagName) {
      parts.push('<', element.tagName)
      const attrs = [...(element.attrs ?? [])].sort((a, b) => a.name.localeCompare(b.name))
      for (const attr of attrs) {
        parts.push(' ', attr.name)
        if (visualValue(attr.name, element.tagName)) parts.push('=', JSON.stringify(attr.value))
      }
      parts.push('>')
    }
    const children =
      node.nodeName === 'template'
        ? ((node as Tree.Template).content?.childNodes ?? [])
        : 'childNodes' in node
          ? (node as Tree.Document).childNodes
          : []
    for (const child of children) walk(child, element.tagName)
    if (element.tagName) parts.push('</', element.tagName, '>')
  }
  walk(parse(html))
  return parts.join('')
}

/**
 * Does an edit between these two frame documents need a fresh visual review? Only structural
 * changes (elements or attributes added, removed or replaced) and style changes (stylesheets,
 * inline styles, classes, layout/visual attributes) do. Changing text content or the values of
 * ordinary attributes (href, data-* metadata, a component prop label) does not.
 */
/* Parsing both full documents synchronously in the MCP handler is fine for ordinary frames but
   would stall unrelated requests on a very large one (whose edit itself already runs on a
   worker). Above this size the answer is conservatively yes, without parsing. */
const MAX_SYNC_SIGNATURE_CHARS = 64 * 1024

export function editNeedsReview(beforeHtml: string, afterHtml: string): boolean {
  if (beforeHtml === afterHtml) return false
  if (beforeHtml.length > MAX_SYNC_SIGNATURE_CHARS || afterHtml.length > MAX_SYNC_SIGNATURE_CHARS) return true
  try {
    return signature(beforeHtml) !== signature(afterHtml)
  } catch {
    /* parsing is already charged to the operation; if that budget is spent, ask for the review
       rather than fail an edit that has already landed */
    return true
  }
}

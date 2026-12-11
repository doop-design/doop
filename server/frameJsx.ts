import { createHash } from 'node:crypto'
import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import postcss from 'postcss'
import { find, hastToReact, html, svg } from 'property-information'
import { DOOP_ATTR } from '../shared/doopAttrs.ts'

const attribute = (el: Tree.Element, name: string) => el.attrs.find((a) => a.name === name)?.value
const isElement = (node: Tree.ChildNode): node is Tree.Element => 'tagName' in node
const textOf = (el: Tree.Element) => el.childNodes.map((n) => ('value' in n ? n.value : '')).join('')
const indent = (depth: number) => '  '.repeat(depth)

// Mark the generated sheet with its content hash. If a designer edits the CSS
// directly, export those changes as authored CSS on the next round trip.
export function utilitySheetHash(css: string): string {
  return createHash('sha256').update(css).digest('hex').slice(0, 20)
}

function propValue(value: string) {
  return /["&<>\r\n\t]/.test(value) ? `{${JSON.stringify(value)}}` : `"${value}"`
}

function styleProps(value: string) {
  const declarations = postcss.parse(`x{${value}}`).first
  if (declarations?.type !== 'rule') throw new Error('Could not read the inline style.')
  const props: Record<string, string> = Object.create(null)
  for (const decl of declarations.nodes) {
    if (decl.type !== 'decl') continue
    const name = decl.prop.startsWith('--')
      ? decl.prop
      : decl.prop.replace(/^-ms-/, 'ms-').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
    props[name] = decl.value + (decl.important ? ' !important' : '')
  }
  return `style={${JSON.stringify(props)}}`
}

function propsOf(el: Tree.Element) {
  const schema = el.namespaceURI === 'http://www.w3.org/2000/svg' ? svg : html
  const props: string[] = []
  for (const attr of el.attrs) {
    const key = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name
    if (/^on/i.test(key) || ['srcdoc', 'key', 'ref', 'children', 'dangerouslysetinnerhtml'].includes(key.toLowerCase()))
      continue
    if (key === 'style') {
      props.push(styleProps(attr.value))
      continue
    }
    const info = find(schema, key)
    let name = /^(aria|data)-/.test(key)
      ? key
      : Object.hasOwn(hastToReact, info.property)
        ? hastToReact[info.property]!
        : info.property
    if (el.tagName === 'input' && name === 'checked') name = 'defaultChecked'
    if (el.tagName === 'input' && name === 'value') name = 'defaultValue'
    if (!/^[A-Za-z_][\w-]*$/.test(name)) throw new Error(`The attribute "${key}" cannot be represented as a JSX prop.`)
    props.push(
      info.boolean && !(name === 'hidden' && attr.value === 'until-found') ? name : `${name}=${propValue(attr.value)}`,
    )
  }
  if (el.tagName === 'textarea') props.push(`defaultValue=${propValue(textOf(el))}`)
  return props.length ? ' ' + props.join(' ') : ''
}

function jsxNode(node: Tree.ChildNode, depth: number): string {
  const pad = indent(depth)
  if ('value' in node) {
    // Expressions preserve leading spaces and newlines even in preformatted text.
    return (
      pad +
      (/^[^\s&<>{}][^\r\n&<>{}]*$/.test(node.value) && node.value === node.value.trim()
        ? node.value
        : `{${JSON.stringify(node.value)}}`)
    )
  }
  if (!isElement(node) || ['script', 'noscript', 'meta', 'base', 'template'].includes(node.tagName)) return ''
  const tag = node.tagName
  if (!/^[a-z][\w-]*$/.test(tag) || ['iframe', 'object', 'embed'].includes(tag))
    throw new Error(`Cannot export <${tag}> as a static JSX element.`)
  const open = pad + '<' + tag + propsOf(node)
  if (tag === 'textarea' || !node.childNodes.length) return open + ' />'
  if (node.childNodes.length === 1 && 'value' in node.childNodes[0]!) {
    return open + '>' + jsxNode(node.childNodes[0]!, 0) + `</${tag}>`
  }
  const children = node.childNodes.map((n) => jsxNode(n, depth + 1)).filter(Boolean)
  return [open + '>', ...children, pad + `</${tag}>`].join('\n')
}

export function exportFrameJsx(documentHtml: string) {
  const root = parse(documentHtml).childNodes.find(isElement)!
  const head = root.childNodes.filter(isElement).find((el) => el.tagName === 'head')!
  const body = root.childNodes.filter(isElement).find((el) => el.tagName === 'body')!
  if (documentHtml.includes('<div data-doop-react-root'))
    throw new Error('This live React frame has no saved visual markup. Capture it with set_jsx first.')
  const sheets: string[] = []
  const headNodes: string[] = []
  let hasAuthoredHead = false
  for (const el of head.childNodes.filter(isElement)) {
    if (el.tagName === 'link' && attribute(el, 'rel')?.toLowerCase() === 'stylesheet') {
      headNodes.push(jsxNode(el, 4))
      hasAuthoredHead = true
    }
    if (el.tagName !== 'style') continue
    const css = textOf(el)
    if (attribute(el, 'data-doop-jsx-utilities') === utilitySheetHash(css)) {
      sheets.push(css)
      headNodes.push(indent(4) + '<style data-doop-utility-slot="" />')
    } else if (attribute(el, DOOP_ATTR.tokens) !== undefined) {
      sheets.push(css)
    } else {
      headNodes.push(jsxNode(el, 4))
      hasAuthoredHead = true
    }
  }
  const theme = attribute(root, DOOP_ATTR.theme)
  const document = hasAuthoredHead || root.attrs.length > 0 || head.attrs.length > 0 || body.attrs.length > 0
  const children = body.childNodes.map((n) => jsxNode(n, document ? 4 : 3)).filter(Boolean)
  const jsx = document
    ? [
        indent(2) + '<html' + propsOf(root) + '>',
        indent(3) + '<head' + propsOf(head) + '>',
        ...headNodes,
        indent(3) + '</head>',
        indent(3) + '<body' + propsOf(body) + '>',
        ...children,
        indent(3) + '</body>',
        indent(2) + '</html>',
      ]
    : [indent(2) + '<>', ...children, indent(2) + '</>']
  return {
    jsx: ['export default function Frame() {', '  return (', ...jsx, '  )', '}'].join('\n'),
    css: sheets.join('\n'),
    ...(theme ? { theme } : {}),
  }
}

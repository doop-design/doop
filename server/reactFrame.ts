import { utilitySheetHash } from './frameJsx.ts'
import { jsxSourceMeta } from '../shared/reactFrame.ts'
import { openIsolatedPage } from './screenshot.ts'
import { withDeadline } from './renderBrowser.ts'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { Scanner } from '@tailwindcss/oxide'
import { build, type BuildOptions } from 'esbuild'
import { compile } from 'tailwindcss'
import { parse, parseFragment, serializeOuter, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { tailwindName, type DesignToken } from '../shared/designTokens.ts'

// A single ESM dependency for all screens. A sandboxed iframe has its own
// module instance, while every frame requests the same cacheable file.
const runtimeSource = `
import React from 'react'
import * as jsx from 'react/jsx-runtime'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
export { React, jsx, createRoot, flushSync }
`
const browserBuild: BuildOptions = {
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  minify: true,
  tsconfigRaw: {},
  legalComments: 'inline',
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
}
let runtime: Promise<string> | undefined
export function reactFrameRuntime(): Promise<string> {
  runtime ??= build({ ...browserBuild, stdin: { contents: runtimeSource, resolveDir: import.meta.dirname } })
    .then((result) => result.outputFiles![0]!.text)
    .catch((error: unknown) => {
      runtime = undefined
      throw error
    })
  return runtime
}

// Render the submitted module only in an offline browser worker. The server
// compiles it, and the canvas receives the initial markup and styles.
const MAX_SNAPSHOT_BYTES = 256 * 1024
const workerEntry = `
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server.browser'
import Screen from 'doop:screen'
const html = renderToStaticMarkup(React.createElement(Screen))
if (html.length > ${MAX_SNAPSHOT_BYTES}) throw new Error('JSX snapshot exceeds 256 KiB')
self.postMessage(html)
`

async function screenScript(source: string) {
  const built = await build({
    ...browserBuild,
    format: 'iife',
    stdin: { contents: workerEntry, resolveDir: import.meta.dirname, sourcefile: 'render.js' },
    jsx: 'automatic',
    plugins: [
      {
        name: 'doop-jsx',
        setup(builder) {
          builder.onResolve({ filter: /^doop:screen$/, namespace: 'file' }, () => ({
            path: 'App.tsx',
            namespace: 'screen',
          }))
          builder.onLoad({ filter: /.*/, namespace: 'screen' }, () => ({ contents: source, loader: 'tsx' }))
          builder.onResolve({ filter: /.*/, namespace: 'screen' }, ({ path }) =>
            ['react', 'react/jsx-runtime', 'lucide-react'].includes(path)
              ? builder.resolve(path, { kind: 'import-statement', resolveDir: import.meta.dirname })
              : { errors: [{ text: `Unsupported import "${path}". The preset provides react and lucide-react.` }] },
          )
        },
      },
    ],
  })
  return built.outputFiles![0]!.text
}

async function initialMarkup(script: string): Promise<string> {
  const { page, close } = await openIsolatedPage()
  try {
    await page.setOfflineMode(true)
    await page.setContent(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; worker-src blob:">`,
    )
    await page.addScriptTag({ path: fileURLToPath(import.meta.resolve('dompurify/purify.min.js')) })
    return await withDeadline(
      page.evaluate(
        async (code, limit) => {
          const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
          const worker = new Worker(url)
          try {
            const html = await new Promise<string>((resolve, reject) => {
              worker.onmessage = ({ data }) => {
                if (typeof data !== 'string' || data.length > limit)
                  reject(new Error('Invalid or oversized JSX snapshot'))
                else resolve(data)
              }
              worker.onerror = (error) => reject(new Error(error.message || 'JSX render failed'))
            })
            const purifier = (window as unknown as { DOMPurify: typeof import('dompurify').default }).DOMPurify
            // Only ordinary web stylesheets survive capture. The worker and
            // this page remain offline while opening and sanitizing the document.
            purifier.addHook('afterSanitizeAttributes', (element) => {
              if (element.localName !== 'link') return
              const href = element.getAttribute('href')
              const url = href && URL.parse(href, 'https://frame.invalid/')
              if (
                element.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
                element.getAttribute('rel')?.toLowerCase() !== 'stylesheet' ||
                !url ||
                !['https:', 'http:'].includes(url.protocol)
              )
                element.remove()
            })
            // Fragment captures keep leading styles in the body. An exported
            // document keeps its actual head, html attributes and body attributes.
            const document = /^(?:<!doctype html>\s*)?<html[\s>]/i.test(html.trimStart())
              ? html
              : '<html><head></head><body>' + html + '</body></html>'
            return purifier.sanitize(document, {
              WHOLE_DOCUMENT: true,
              ADD_TAGS: ['link'],
              FORBID_TAGS: ['template', 'meta', 'base', 'animate', 'animateMotion', 'animateTransform', 'set'],
              FORBID_ATTR: ['action', 'formaction', 'ping', 'srcdoc'],
            })
          } finally {
            worker.terminate()
            URL.revokeObjectURL(url)
          }
        },
        script,
        MAX_SNAPSHOT_BYTES,
      ),
      8000,
      'rendering the initial JSX screen',
    )
  } finally {
    await close()
  }
}

async function screenStyles(markup: string, tokens: readonly DesignToken[]) {
  const base = await readFile(new URL(import.meta.resolve('tailwindcss/index.css')), 'utf8')
  // Reference the canvas variables at runtime so a palette or theme change
  // goes through the normal token stylesheet without remounting the screen.
  const bindings = tokens.map((t) => `${tailwindName(t)}: var(${t.name});`).join('\n')
  const compiler = await compile(`${base}\n@theme inline { ${bindings} }`)
  return compiler.build(new Scanner({ sources: [] }).scanFiles([{ content: markup, extension: 'html' }]))
}

export async function buildReactFrame(source: string, tokens: readonly DesignToken[]): Promise<string> {
  const markup = await initialMarkup(await screenScript(source))
  const css = await screenStyles(markup, tokens)
  const document = parse(markup)
  const root = document.childNodes.find((el): el is Tree.Element => 'tagName' in el && el.tagName === 'html')!
  const head = root.childNodes.find((el): el is Tree.Element => 'tagName' in el && el.tagName === 'head')!
  const sheet = parseFragment(
    `<style data-doop-jsx-utilities="${utilitySheetHash(css)}">${css.replace(/<\/style/gi, '<\\/style')}</style>`,
  ).childNodes[0]!
  const slot = head.childNodes.findIndex(
    (el) => 'tagName' in el && el.tagName === 'style' && el.attrs.some((a) => a.name === 'data-doop-utility-slot'),
  )
  head.childNodes.splice(Math.max(slot, 0), slot < 0 ? 0 : 1, sheet)
  head.childNodes.unshift(...parseFragment(`<meta charset="utf-8">${jsxSourceMeta(source)}`).childNodes)
  const html = '<!doctype html>' + serializeOuter(root)
  if (Buffer.byteLength(html) > MAX_SNAPSHOT_BYTES)
    throw new Error('JSX snapshot exceeds 256 KiB including source and CSS')
  return html
}

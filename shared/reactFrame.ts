export const REACT_RUNTIME_PATH = '/frame-runtime/react-19-v1.mjs'
export const REACT_SOURCE_TAG = '<script type="application/json" id="doop-react-source">'

/** An ordinary metadata element keeps native text editing available on the frame. */
export function jsxSourceMeta(source: string): string {
  return `<meta name="doop-jsx-source" content="${encodeURIComponent(source)}">`
}

export function reactFrameSource(html: string): string | undefined {
  const meta = /<meta name="doop-jsx-source" content="([^"]*)"[^>]*>/.exec(html)
  if (meta) {
    try {
      return decodeURIComponent(meta[1]!)
    } catch {
      return undefined
    }
  }
  // Runnable frames from the first PoC stored their source as inert JSON.
  const match = /<script type="application\/json" id="doop-react-source"[^>]*>([^<]*)<\/script>/.exec(html)
  if (!match) return undefined
  try {
    const source: unknown = JSON.parse(match[1]!)
    return typeof source === 'string' ? source : undefined
  } catch {
    return undefined
  }
}

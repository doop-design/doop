import { parse as parseDocument, parseFragment as parseDocumentFragment } from 'parse5'
import { normalizeDoopIcons } from '../iconTag.ts'

let parse: typeof parseDocument = parseDocument

let parseFragment: typeof parseDocumentFragment = parseDocumentFragment

export interface EngineParsers {
  parse: typeof parseDocument
  parseFragment: typeof parseDocumentFragment
}

let host: EngineParsers | undefined

/** Keep one parser pair per process so another host cannot silently replace the active work budget. */
export function setEngineParsers(parsers: EngineParsers) {
  if (host && (host.parse !== parsers.parse || host.parseFragment !== parsers.parseFragment))
    throw new Error(
      'The component engine already parses through another host’s parsers: two hosts (the server and a canvas actor) were loaded into one process',
    )
  host = parsers
  parse = parsers.parse
  parseFragment = parsers.parseFragment
}

/** Resolve the host parsers at call time because the host can register after this module loads. */
export const parseHtml: typeof parseDocument = ((html: string, options?: never) =>
  parse(normalizeDoopIcons(html), options)) as typeof parseDocument

export const parseHtmlFragment: typeof parseDocumentFragment = (...args: unknown[]) => {
  const normalized = args.slice()
  if (typeof normalized[0] === 'string') normalized[0] = normalizeDoopIcons(normalized[0])
  else if (typeof normalized[1] === 'string') normalized[1] = normalizeDoopIcons(normalized[1])
  return (parseFragment as (...forwarded: unknown[]) => unknown)(...normalized)
}

export const hostParsers = { parse: parseHtml, parseFragment: parseHtmlFragment }

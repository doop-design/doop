import { env } from './env.ts'

/* One turn may write out about what one answer carries (`viewPage` in server/frameViews.ts stops at
   2 MB, one frame over at most). A pass over a page or a canvas goes far past it. */
const MAX_CHARS_A_TURN = 4_000_000

let turn: { frames: number; chars: number } | undefined
const reported = new Set<string>()

/** Called with the HTML of every frame written out on this thread because something read it
 *  (server/frameHtml.ts). Many in one turn of the event loop is a pass that should have had them
 *  written out ahead (server/writeOut.ts): nobody else is served until it is through. It is logged
 *  once per place that does it, or with DOOP_WRITE_OUT_GUARD=throw (the test harness) refused. */
export function noteWriteOut(html: string): string {
  if (!turn) {
    turn = { frames: 0, chars: 0 }
    setImmediate(() => (turn = undefined))
  }
  turn.frames++
  turn.chars += html.length
  if (turn.frames < 2 || turn.chars <= MAX_CHARS_A_TURN) return html
  const error = new Error(
    `${turn.frames} frames (${turn.chars} characters) were written out in one turn of the event loop: have them written out ahead with writtenFrames (server/writeOut.ts)`,
  )
  if (env.DOOP_WRITE_OUT_GUARD === 'throw') throw error
  /* the calls that led here, without how Node came to run them: that differs from turn to turn */
  const [, ...calls] = (error.stack ?? '').split('\n').filter((line) => !/ at async | \(node:/.test(line))
  const where = calls.join('\n')
  if (!reported.has(where)) {
    reported.add(where)
    console.error('[frames]', error)
  }
  return html
}

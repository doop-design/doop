import {
  newQuickJSWASMModule,
  type QuickJSContext,
  type QuickJSDeferredPromise,
  type QuickJSHandle,
} from 'quickjs-emscripten'

/**
 * The sandbox behind MCP code mode (`run_code`, server/mcp/tools/codeMode.ts): an agent's
 * JavaScript runs in QuickJS, compiled to WebAssembly, with no access to Node, the network,
 * the file system or timers. The one door out is `tools.<name>(args)`, which the host
 * answers through `call`; everything crosses as JSON text, so no host object ever reaches
 * the script. A run is bounded by wall time, the time the script itself computes, memory,
 * stack, the number of tool calls and how many run at once.
 */

/** What a tool call answered, as the script sees it: its value, or the error it throws. */
export type CallOutcome = { ok: true; value: unknown } | { ok: false; error: string }

type SandboxLimits = {
  /** the whole run, tool calls included */
  wallMs: number
  /** the time the script itself runs, summed over every turn it gets */
  cpuMs: number
  /** the longest one turn may run: the script runs on the server's main thread, so a turn
   *  blocks every other request until it yields (awaits a tool call or finishes) */
  turnMs: number
  memoryBytes: number
  stackBytes: number
  /** tool calls in one run */
  maxCalls: number
  /** tool calls running at once; the rest wait their turn */
  maxConcurrentCalls: number
  /** characters of console output kept */
  maxLogChars: number
}

const DEFAULT_SANDBOX_LIMITS: SandboxLimits = {
  wallMs: 5 * 60_000,
  cpuMs: 10_000,
  turnMs: 250,
  memoryBytes: 64 * 1024 * 1024,
  stackBytes: 1024 * 1024,
  maxCalls: 100,
  maxConcurrentCalls: 4,
  maxLogChars: 20_000,
}

export type SandboxOptions = {
  /** the tool names the script may call */
  tools: readonly string[]
  call: (name: string, args: unknown) => Promise<CallOutcome>
  /** a tool's input as JSON Schema, for `describeTool(name)`; undefined for one that is not there */
  describe: (name: string) => unknown
  limits?: Partial<SandboxLimits>
  signal?: AbortSignal
}

export type SandboxResult = {
  ok: boolean
  /** what the script returned, JSON round-tripped (undefined when it returned nothing) */
  result?: unknown
  error?: string
  logs: string[]
  calls: number
}

/* Runs before the agent's code, in the same context. It takes the host functions off the
   global object, so the script reaches the host only through `tools`. */
const PRELUDE = `(() => {
  'use strict'
  const call = globalThis.__doop_call
  const describe = globalThis.__doop_describe
  const log = globalThis.__doop_log
  const names = JSON.parse(globalThis.__doop_names)
  delete globalThis.__doop_call
  delete globalThis.__doop_describe
  delete globalThis.__doop_log
  delete globalThis.__doop_names
  const tools = {}
  for (const name of names) {
    tools[name] = async (args) => {
      const json = args === undefined ? '{}' : JSON.stringify(args)
      if (json === undefined) throw new TypeError(name + ': arguments must be a JSON object')
      const answer = JSON.parse(await call(name, json))
      if (!answer.ok) {
        const error = new Error(name + ': ' + answer.error)
        error.tool = name
        throw error
      }
      return answer.value
    }
  }
  const show = (value) => {
    if (typeof value === 'string') return value
    if (value instanceof Error) return value.stack || String(value)
    try {
      const json = JSON.stringify(value)
      return json === undefined ? String(value) : json
    } catch {
      return String(value)
    }
  }
  const line = (level) => (...values) => log(level, values.map(show).join(' '))
  globalThis.tools = Object.freeze(tools)
  globalThis.describeTool = (name) => {
    const schema = describe(String(name))
    return schema === undefined ? undefined : JSON.parse(schema)
  }
  globalThis.console = Object.freeze({ log: line('log'), info: line('info'), warn: line('warn'), error: line('error') })
})()`

const MAX_LOG_LINES = 1000

class Interrupted extends Error {}

/** Run `code` as the body of an async function, so it may `await` and `return`. */
export async function runInSandbox(code: string, options: SandboxOptions): Promise<SandboxResult> {
  const limits = { ...DEFAULT_SANDBOX_LIMITS, ...options.limits }
  if (options.signal?.aborted) return { ok: false, error: 'the run was cancelled', logs: [], calls: 0 }
  /* a module of its own per run (a few ms): one stopped part way is dropped whole, unfreed */
  const quickjs = await newQuickJSWASMModule()
  const runtime = quickjs.newRuntime()
  runtime.setMemoryLimit(limits.memoryBytes)
  runtime.setMaxStackSize(limits.stackBytes)
  const vm = runtime.newContext()

  const logs: string[] = []
  let logChars = 0
  let logsCut = false
  let calls = 0
  let disposed = false
  let settledCleanly = false
  let cpuUsed = 0
  let turnStartedAt = 0
  const pending = new Set<QuickJSDeferredPromise>()

  /* the script computes only inside these turns; the interrupt handler counts their time */
  let interruptedFor: string | undefined
  runtime.setInterruptHandler(() => {
    const elapsed = Date.now() - turnStartedAt
    if (options.signal?.aborted) interruptedFor = 'the run was cancelled'
    else if (elapsed > limits.turnMs)
      interruptedFor = `the script computed for ${seconds(limits.turnMs)} without awaiting and was stopped: keep heavy work out of run_code`
    else if (cpuUsed + elapsed > limits.cpuMs)
      interruptedFor = `the script computed for longer than ${seconds(limits.cpuMs)} and was stopped`
    return interruptedFor !== undefined
  })
  const turn = <T>(work: () => T): T => {
    turnStartedAt = Date.now()
    try {
      return work()
    } finally {
      cpuUsed += Date.now() - turnStartedAt
    }
  }
  const drain = () => {
    if (disposed) return
    const jobs = turn(() => runtime.executePendingJobs())
    /* a job that threw rejects the promise it belonged to; only its handle is ours to free */
    if ('error' in jobs && jobs.error) jobs.error.dispose()
  }

  /* calls past maxConcurrentCalls wait here, in order */
  let running = 0
  const waiting: (() => void)[] = []
  const slot = async () => {
    if (running >= limits.maxConcurrentCalls) await new Promise<void>((resolve) => waiting.push(resolve))
    running++
  }
  const release = () => {
    running--
    waiting.shift()?.()
  }

  const answer = async (name: string, json: string): Promise<CallOutcome> => {
    if (disposed || options.signal?.aborted) return { ok: false, error: 'the run had stopped before this call started' }
    if (++calls > limits.maxCalls) return { ok: false, error: `more than ${limits.maxCalls} tool calls in one run` }
    if (!options.tools.includes(name)) return { ok: false, error: `there is no tool named ${name}` }
    let args: unknown
    try {
      args = JSON.parse(json)
    } catch {
      return { ok: false, error: 'arguments must be JSON' }
    }
    await slot()
    /* a call queued behind the concurrency cap while the run was stopped (cancelled, timed
       out, finished without awaiting it) never starts: the agent was told the run is over */
    if (disposed || options.signal?.aborted) {
      release()
      return { ok: false, error: 'the run had stopped before this call started' }
    }
    try {
      return await options.call(name, args)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    } finally {
      release()
    }
  }

  const define = (name: string, value: QuickJSHandle) => {
    vm.setProp(vm.global, name, value)
    value.dispose()
  }

  define(
    '__doop_call',
    vm.newFunction('__doop_call', (nameHandle, jsonHandle) => {
      const name = vm.getString(nameHandle)
      const json = vm.getString(jsonHandle)
      const deferred = vm.newPromise()
      pending.add(deferred)
      void answer(name, json).then((outcome) => {
        if (disposed) return
        const reply = vm.newString(JSON.stringify(outcome))
        deferred.resolve(reply)
        reply.dispose()
        pending.delete(deferred)
        deferred.dispose()
        drain()
      })
      return deferred.handle
    }),
  )
  define(
    '__doop_describe',
    vm.newFunction('__doop_describe', (nameHandle) => {
      const schema = options.describe(vm.getString(nameHandle))
      return schema === undefined ? vm.undefined : vm.newString(JSON.stringify(schema))
    }),
  )
  define(
    '__doop_log',
    vm.newFunction('__doop_log', (levelHandle, textHandle) => {
      if (logsCut) return
      const level = vm.getString(levelHandle)
      const text = vm.getString(textHandle)
      const entry = level === 'log' || level === 'info' ? text : `[${level}] ${text}`
      /* a line costs its length plus one, so empty lines count against the budget too */
      if (logChars + entry.length + 1 > limits.maxLogChars || logs.length >= MAX_LOG_LINES) {
        logs.push(`… console output cut at ${limits.maxLogChars} characters or ${MAX_LOG_LINES} lines`)
        logsCut = true
        return
      }
      logChars += entry.length + 1
      logs.push(entry)
    }),
  )
  define('__doop_names', vm.newString(JSON.stringify(options.tools)))

  const finish = (outcome: Omit<SandboxResult, 'logs' | 'calls'>): SandboxResult => ({ ...outcome, logs, calls })

  try {
    const prelude = turn(() => vm.evalCode(PRELUDE, 'prelude.js'))
    vm.unwrapResult(prelude).dispose()

    /* `{` on the first line keeps the agent's line numbers in its stack traces */
    const evaluated = turn(() => vm.evalCode(`(async () => {${code}\n})()`, 'code.js'))
    if ('error' in evaluated && evaluated.error) {
      const error = interruptedFor ?? errorText(vm, evaluated.error)
      evaluated.error.dispose()
      return finish({ ok: false, error })
    }
    const promise = evaluated.value
    const settled = vm.resolvePromise(promise)
    promise.dispose()
    drain()

    const outcome = await raceLimits(settled, limits, () => cpuUsed, options.signal)
    settledCleanly = true
    if ('error' in outcome && outcome.error) {
      const error = interruptedFor ?? errorText(vm, outcome.error)
      outcome.error.dispose()
      return finish({ ok: false, error })
    }
    const value = outcome.value
    const json = vm.dump(value) as unknown
    value.dispose()
    return finish({ ok: true, result: json })
  } catch (error) {
    if (error instanceof Interrupted) return finish({ ok: false, error: error.message })
    return finish({ ok: false, error: interruptedFor ?? (error instanceof Error ? error.message : String(error)) })
  } finally {
    disposed = true
    /* calls the script never awaited still run on the host; their answers are dropped */
    if (settledCleanly && pending.size === 0) {
      vm.dispose()
      runtime.dispose()
    }
    pending.clear()
  }
}

/** Wait for the script's promise, or stop at the first limit it passes. */
function raceLimits<T>(
  settled: Promise<T>,
  limits: SandboxLimits,
  cpuUsed: () => number,
  signal: AbortSignal | undefined,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Interrupted(`the run took longer than ${seconds(limits.wallMs)} and was stopped`)),
      limits.wallMs,
    )
    const onAbort = () => reject(new Interrupted('the run was cancelled'))
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) onAbort()
    settled.then(
      (value) => {
        if (cpuUsed() > limits.cpuMs)
          reject(new Interrupted(`the script computed for longer than ${seconds(limits.cpuMs)} and was stopped`))
        else resolve(value)
      },
      (error: unknown) => reject(error instanceof Error ? error : new Error(String(error))),
    )
    void settled.finally(() => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    })
  })
}

const seconds = (ms: number) => (ms < 1000 ? `${ms}ms` : `${Math.round(ms / 100) / 10}s`)

function errorText(vm: QuickJSContext, handle: QuickJSHandle): string {
  const error = vm.dump(handle) as unknown
  if (error && typeof error === 'object') {
    const { name, message, stack } = error as { name?: unknown; message?: unknown; stack?: unknown }
    if (typeof message === 'string') {
      if (message === 'interrupted') return 'the script computed for too long and was stopped'
      const head = `${typeof name === 'string' ? name : 'Error'}: ${message}`
      return typeof stack === 'string' && stack.trim() ? `${head}\n${stack.trimEnd()}` : head
    }
  }
  return typeof error === 'string' ? error : JSON.stringify(error)
}

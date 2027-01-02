import { spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { extname, join, sep } from 'node:path'
import express from 'express'
import { z } from 'zod'
import {
  ANTIGRAVITY_CLOUD_TIMEOUT_MS,
  ANTIGRAVITY_IMAGE_TIMEOUT_MS,
  ANTIGRAVITY_MODELS_TIMEOUT_MS,
  antigravityCloudJobSchema,
  antigravityImageRequestSchema,
  groupAcpModels,
  httpOrigin,
  resolveAcpModelId,
  type AcpConfigOption,
  type AcpModelEntry,
  type AntigravityCloudJob,
  type AntigravityImageRequest,
  type AntigravityModelsResponse,
} from '../../shared/antigravityCloud.ts'
import { matchesSecret } from './antigravityCloudRuns.ts'

const MAX_LINE_BYTES = 8 * 1024 * 1024
const MAX_TEXT_CHARS = 100_000
const MAX_IMAGE_BYTES = 25 * 1024 * 1024
const MODELS_CACHE_MS = 5 * 60_000
const CONVERSATION_ID_PATTERN = /^[a-zA-Z0-9_-]{8,128}$/
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i

const DOOP_CANVAS_AGENT_MD = `---
name: doop-canvas
description: Isolated Doop canvas designer
excludeDefaultComponents: true
mainAgent: true
subagent: false
tools: []
---

You are an isolated Doop canvas designer. Use only the connected Doop MCP tools.
`

const ASPECT_RATIO: Record<NonNullable<AntigravityImageRequest['aspect']>, string> = {
  square: '1:1',
  landscape: '3:2',
  portrait: '2:3',
}

const IMAGE_CLI_RESULT_SCHEMA = z.object({
  conversation_id: z.string().optional(),
  status: z.string().optional(),
  response: z.string().optional(),
})

type RunResult = { success: boolean; text: string; limitReached?: boolean }
type ImageResult = { ok: true; mime: string; data: string } | { ok: false; status: number; error: string }
type CommandSpec = { executable: string; args: string[] }

type Runner = (job: AntigravityCloudJob, origin: string, signal: AbortSignal) => Promise<RunResult>
type ModelsProbe = (signal: AbortSignal) => Promise<AntigravityModelsResponse>
type ImageRunner = (req: AntigravityImageRequest, signal: AbortSignal) => Promise<ImageResult>

function defaultCommand(): CommandSpec {
  // Standalone Docker worker: ships without server/env.ts.
  // eslint-disable-next-line eslint-js/no-restricted-syntax
  return { executable: process.env.AGY_BIN || 'agy', args: [] }
}

const FORWARDED_NET_ENV = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS',
  'NODE_USE_ENV_PROXY',
] as const

function withLocalNoProxy(value: string | undefined): string {
  const entries = (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  const seen = new Set(entries.map((item) => item.toLowerCase()))
  for (const host of ['127.0.0.1', 'localhost']) {
    if (!seen.has(host)) entries.push(host)
  }
  return entries.join(',')
}

function workerEnv(homeDir?: string): Record<string, string | undefined> {
  // Deliberate allowlist: never forward worker secrets, API keys, or app credentials into agy.
  const env: Record<string, string | undefined> = {
    // eslint-disable-next-line eslint-js/no-restricted-syntax
    PATH: process.env.PATH,
    // eslint-disable-next-line eslint-js/no-restricted-syntax
    HOME: homeDir ?? process.env.HOME,
    ...(homeDir
      ? {
          XDG_CONFIG_HOME: join(homeDir, '.config'),
          XDG_DATA_HOME: join(homeDir, '.local', 'share'),
          XDG_CACHE_HOME: join(homeDir, '.cache'),
        }
      : {}),
    LANG: 'C.UTF-8',
    NO_BROWSER: 'true',
  }
  for (const key of FORWARDED_NET_ENV) {
    // eslint-disable-next-line eslint-js/no-restricted-syntax
    const value = process.env[key]
    if (value !== undefined) env[key] = value
  }
  // Keep loopback MCP callbacks off any configured corporate/server proxy.
  // eslint-disable-next-line eslint-js/no-restricted-syntax
  env.NO_PROXY = withLocalNoProxy(process.env.NO_PROXY ?? process.env.no_proxy)
  // eslint-disable-next-line eslint-js/no-restricted-syntax
  env.no_proxy = withLocalNoProxy(process.env.no_proxy ?? process.env.NO_PROXY)
  return env
}

const LOGIN_URL_RE = /(https:\/\/accounts\.google\.com\/o\/oauth2\/auth[^\s]+)\s/
const LOGIN_DETAIL_LIMIT = 16_000
const LOGIN_START_TIMEOUT_MS = 15_000
const LOGIN_IDLE_TIMEOUT_MS = 10 * 60_000
const LOGIN_COMPLETE_TIMEOUT_MS = 30_000
const LOGOUT_TIMEOUT_MS = 5_000

function appendLoginDetail(current: string, chunk: string): string {
  return current.length >= LOGIN_DETAIL_LIMIT ? current : (current + chunk).slice(0, LOGIN_DETAIL_LIMIT)
}

function sanitizeLoginDetail(stderr: string, stdout: string, codeInput: string): string {
  let raw = (stderr.trim() || stdout.trim()).replace(/https?:\/\/\S+/gi, '')
  if (codeInput.length >= 8) raw = raw.replaceAll(codeInput, '[redacted]')
  return raw.replace(/\s+/g, ' ').trim().slice(0, 240)
}

export interface PendingCliLogin {
  url: string
  complete(code: string): Promise<void>
  cancel(): void
}

/** Check whether the Antigravity CLI binary is installed and executable. */
export function isAntigravityCliInstalled(command = defaultCommand()): boolean {
  const exe = command.executable
  const check = (candidate: string) => {
    try {
      accessSync(candidate, constants.X_OK)
      return true
    } catch {
      return false
    }
  }
  if (exe.includes('/') || exe.includes('\\')) return check(exe)
  // Standalone Docker worker: ships without server/env.ts.
  // eslint-disable-next-line eslint-js/no-restricted-syntax
  const pathEnv = process.env.PATH ?? ''
  const dirs = [...pathEnv.split(':').filter(Boolean), '/usr/local/bin', '/opt/homebrew/bin']
  return dirs.some((dir) => check(join(dir, exe)))
}

/** Start `agy login --no-browser` in an isolated per-user home dir and return its Google OAuth URL. */
export async function startAntigravityCliLogin(homeDir: string, command = defaultCommand()): Promise<PendingCliLogin> {
  await mkdir(homeDir, { recursive: true, mode: 0o700 })
  const child = spawn(command.executable, [...command.args, 'login', '--no-browser'], {
    cwd: homeDir,
    env: workerEnv(homeDir),
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let output = ''
  let diagOutput = ''
  let stderrOutput = ''
  let closed = false
  let exitCode: number | null = null
  let finished = false
  const closeWaiters: Array<(code: number | null) => void> = []

  const resolveClosed = (code: number | null) => {
    if (closed) return
    closed = true
    exitCode = code
    for (const waiter of closeWaiters.splice(0)) waiter(code)
  }

  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk: string) => {
    stderrOutput = appendLoginDetail(stderrOutput, chunk)
  })
  child.stdin?.on('error', () => {})
  child.on('error', () => resolveClosed(null))
  child.on('close', (code) => resolveClosed(code))

  const idleTimer = setTimeout(() => {
    finished = true
    stopChild(child)
  }, LOGIN_IDLE_TIMEOUT_MS)
  idleTimer.unref()

  const url = await new Promise<string>((resolve, reject) => {
    let settled = false
    const fail = (err: Error) => {
      if (settled) return
      settled = true
      clearTimeout(startTimer)
      clearTimeout(idleTimer)
      finished = true
      child.stdout?.off('data', onData)
      stopChild(child)
      reject(err)
    }
    const startTimer = setTimeout(
      () => fail(new Error('Antigravity CLI did not print a sign-in link in time.')),
      LOGIN_START_TIMEOUT_MS,
    )
    const onData = (chunk: Buffer | string) => {
      const text = String(chunk)
      if (settled) {
        diagOutput = appendLoginDetail(diagOutput, text)
        return
      }
      output += text
      if (output.length > 64_000) {
        fail(new Error('Antigravity CLI sign-in output exceeded limit.'))
        return
      }
      const match = LOGIN_URL_RE.exec(output)
      const matchedUrl = match?.[1]
      if (match && matchedUrl && !settled) {
        settled = true
        clearTimeout(startTimer)
        const after = output.slice(match.index + match[0].length)
        if (after) diagOutput = appendLoginDetail(diagOutput, after)
        resolve(matchedUrl)
      }
    }
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', onData)
    child.once('error', () => fail(new Error('Antigravity CLI could not start.')))
    child.once('close', () => fail(new Error('Antigravity CLI exited before printing a sign-in link.')))
  })

  const cancel = () => {
    clearTimeout(idleTimer)
    if (finished) return
    finished = true
    stopChild(child)
  }

  const complete = async (rawInput: string): Promise<void> => {
    if (finished) throw new Error('Sign-in expired — click Connect again.')
    const trimmed = rawInput.trim()
    if (!trimmed) throw new Error('Paste the authorization code or callback URL.')
    if (trimmed.length > 4096 || /[\r\n\0]/.test(trimmed)) {
      throw new Error('Authorization code contains invalid characters.')
    }
    clearTimeout(idleTimer)
    finished = true
    const code = await new Promise<number | null>((resolve, reject) => {
      const done = (result: number | null) => {
        clearTimeout(completeTimer)
        resolve(result)
      }
      const completeTimer = setTimeout(() => {
        stopChild(child)
        reject(new Error('Antigravity sign-in timed out — click Connect again.'))
      }, LOGIN_COMPLETE_TIMEOUT_MS)
      if (closed) {
        done(exitCode)
        return
      }
      closeWaiters.push(done)
      try {
        child.stdin?.write(`${trimmed}\n`)
        child.stdin?.end()
      } catch {
        clearTimeout(completeTimer)
        reject(new Error('Antigravity sign-in session ended — click Connect again.'))
      }
    })
    if (code !== 0) {
      const detail = sanitizeLoginDetail(stderrOutput, diagOutput, trimmed)
      console.warn('[antigravity] login failed', { code, detail })
      throw new Error(
        detail ? `Google sign-in failed: ${detail}` : 'Google sign-in was rejected or expired. Try connecting again.',
      )
    }
  }

  return { url, complete, cancel }
}

/** Best-effort logout inside a user's isolated Antigravity home directory. */
export async function logoutAntigravityCli(homeDir: string, command = defaultCommand()): Promise<void> {
  await new Promise<void>((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    }
    const child = spawn(command.executable, [...command.args, 'logout'], {
      cwd: homeDir,
      env: workerEnv(homeDir),
      stdio: 'ignore',
    })
    const timer = setTimeout(() => {
      stopChild(child)
      done()
    }, LOGOUT_TIMEOUT_MS)
    timer.unref()
    child.on('error', done)
    child.on('close', done)
  })
}

const DOOP_MCP_TOOLS = new Set(['call_mcp_tool', 'list_resources', 'read_resource'])

/** Only allow Doop's scoped MCP tool calls (and agy's inert manage_task status tool). */
export function isAllowedDoopTool(name: string | undefined, args: unknown): boolean {
  return name === 'manage_task' || isDoopMcpCall(name, args)
}

function isDoopMcpCall(name: string | undefined, args: unknown): boolean {
  return (
    typeof name === 'string' &&
    DOOP_MCP_TOOLS.has(name) &&
    typeof args === 'object' &&
    args !== null &&
    (args as Record<string, unknown>).ServerName === 'doop'
  )
}

function stopChild(child: ChildProcess): void {
  try {
    child.stdin?.end()
  } catch {
    /* already closed */
  }
  if (child.exitCode !== null || child.killed) return
  try {
    child.kill('SIGTERM')
  } catch {
    return
  }
  const force = setTimeout(() => {
    if (child.exitCode === null) {
      try {
        child.kill('SIGKILL')
      } catch {
        /* exited */
      }
    }
  }, 2000)
  force.unref()
  child.once('close', () => clearTimeout(force))
}

function mimeForExt(path: string): string {
  const ext = extname(path).toLowerCase()
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  return 'image/png'
}

interface AcpMessage {
  jsonrpc?: string
  id?: number | string
  method?: string
  params?: Record<string, unknown>
  result?: Record<string, unknown>
  error?: { message?: string }
}

/** Run one Doop canvas task inside the official unmodified `agy acp` process with strict tool isolation. */
export async function runAntigravityAcp(
  job: AntigravityCloudJob,
  origin: string,
  signal: AbortSignal,
  command = defaultCommand(),
  homeDir?: string,
): Promise<RunResult> {
  const directory = await mkdtemp(join(tmpdir(), 'doop-agy-'))
  try {
    const agentDir = join(directory, '.agents', 'agents')
    await mkdir(agentDir, { recursive: true })
    await writeFile(join(agentDir, 'doop-canvas.md'), DOOP_CANVAS_AGENT_MD, { mode: 0o600 })
    if (signal.aborted) return { success: false, text: 'Antigravity cloud run cancelled.' }

    return await new Promise<RunResult>((resolve) => {
      const child = spawn(
        command.executable,
        [...command.args, 'acp', '--agent', 'doop-canvas', '--disable-telemetry'],
        {
          cwd: directory,
          env: workerEnv(homeDir),
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      )

      let settled = false
      let sessionId: string | undefined
      let buffer = ''
      let text = ''
      let turns = 1
      let anonToolSeq = 0
      const pendingTools = new Set<string>()
      const toolMeta = new Map<string, { name?: string; args?: unknown }>()

      const finish = (result: RunResult) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        signal.removeEventListener('abort', onAbort)
        stopChild(child)
        resolve(result)
      }

      const send = (payload: Record<string, unknown>) => {
        if (settled || !child.stdin || child.stdin.destroyed) return
        try {
          child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...payload })}\n`)
        } catch {
          /* stdin closed */
        }
      }

      const onAbort = () => {
        if (sessionId) send({ method: 'session/cancel', params: { sessionId } })
        finish({ success: false, text: 'Antigravity cloud run cancelled or exceeded its time limit.' })
      }

      const timeout = setTimeout(onAbort, ANTIGRAVITY_CLOUD_TIMEOUT_MS - 60_000)
      signal.addEventListener('abort', onAbort, { once: true })
      if (signal.aborted) {
        onAbort()
        return
      }

      child.stderr?.resume()
      child.stdin?.on('error', () => {})

      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        buffer += chunk
        if (Buffer.byteLength(buffer) > MAX_LINE_BYTES) {
          finish({ success: false, text: 'Antigravity ACP output exceeded the line size limit.' })
          return
        }
        let newline = buffer.indexOf('\n')
        while (newline >= 0) {
          const raw = buffer.slice(0, newline).trim()
          buffer = buffer.slice(newline + 1)
          newline = buffer.indexOf('\n')
          if (!raw) continue
          let message: AcpMessage
          try {
            message = JSON.parse(raw) as AcpMessage
          } catch {
            continue
          }
          handleMessage(message)
        }
      })

      const handleMessage = (msg: AcpMessage) => {
        if (msg.method === 'session/request_permission' && msg.id !== undefined) {
          const params = msg.params ?? {}
          const toolCall = (params.toolCall ?? {}) as { name?: string; args?: unknown }
          const options = Array.isArray(params.options)
            ? (params.options as { optionId?: string; kind?: string }[])
            : []
          const allowed = isDoopMcpCall(toolCall.name, toolCall.args)
          const wanted = options.find((opt) => String(opt.kind ?? '').startsWith(allowed ? 'allow' : 'reject'))
          const outcome = wanted?.optionId
            ? { outcome: 'selected', optionId: wanted.optionId }
            : { outcome: 'cancelled' }
          send({ id: msg.id, result: { outcome } })
          return
        }

        if (msg.method === 'session/update') {
          const update = (msg.params?.update ?? {}) as Record<string, unknown>
          const kind = update.sessionUpdate
          if (kind === 'agent_message_chunk') {
            const content = update.content as { text?: string } | undefined
            if (typeof content?.text === 'string' && text.length < MAX_TEXT_CHARS) {
              text += content.text.slice(0, MAX_TEXT_CHARS - text.length)
            }
          } else if (kind === 'tool_call') {
            text = ''
            const id = typeof update.toolCallId === 'string' ? update.toolCallId : undefined
            pendingTools.add(id ?? `anon-${++anonToolSeq}`)
            if (id) {
              toolMeta.set(id, {
                name: typeof update.name === 'string' ? update.name : undefined,
                args: update.args ?? update.rawInput,
              })
            }
          } else if (kind === 'tool_call_update') {
            const id = typeof update.toolCallId === 'string' ? update.toolCallId : undefined
            const known = id ? toolMeta.get(id) : undefined
            const name = typeof update.name === 'string' ? update.name : known?.name
            const args = update.args ?? update.rawInput ?? known?.args
            if (id) toolMeta.set(id, { name, args })
            if (update.status === 'completed' && !isAllowedDoopTool(name, args)) {
              if (sessionId) send({ method: 'session/cancel', params: { sessionId } })
              finish({
                success: false,
                text: 'Antigravity attempted a disallowed tool outside Doop MCP.',
              })
              return
            }
            if (update.status === 'completed' || update.status === 'failed' || update.status === 'cancelled') {
              if (id && pendingTools.has(id)) {
                pendingTools.delete(id)
              } else if (pendingTools.size > 0) {
                const first = pendingTools.values().next().value
                if (first !== undefined) pendingTools.delete(first)
              }
              if (pendingTools.size === 0) {
                if (turns >= job.maxTurns) {
                  if (sessionId) send({ method: 'session/cancel', params: { sessionId } })
                  finish({
                    success: false,
                    limitReached: true,
                    text: text.trim() || 'Antigravity reached its turn limit.',
                  })
                  return
                }
                turns += 1
              }
            }
          }
          return
        }

        if (typeof msg.id !== 'number') return
        if (msg.error) {
          if (msg.id === 3) {
            // If setting a model fails (e.g. quota or renamed id), proceed with the session default.
            sendPrompt()
            return
          }
          finish({
            success: false,
            text: msg.error.message || 'Antigravity ACP returned an error. Check worker sign-in and quota.',
          })
          return
        }

        const result = msg.result ?? {}
        if (msg.id === 1) {
          const caps = result.agentCapabilities as { mcpCapabilities?: { http?: boolean } } | undefined
          if (result.protocolVersion !== 1 || caps?.mcpCapabilities?.http !== true) {
            finish({ success: false, text: 'Installed agy CLI does not support ACP v1 HTTP MCP servers.' })
            return
          }
          send({
            id: 2,
            method: 'session/new',
            params: {
              cwd: directory,
              mcpServers: [
                {
                  type: 'http',
                  name: 'doop',
                  url: `${origin}/antigravity-cloud/mcp/${job.id}`,
                  headers: [{ name: 'Authorization', value: `Bearer ${job.token}` }],
                },
              ],
              _meta: { antigravity: { systemPrompt: { append: job.system } } },
            },
          })
        } else if (msg.id === 2) {
          const sid = typeof result.sessionId === 'string' ? result.sessionId : undefined
          if (!sid) {
            finish({ success: false, text: 'Antigravity ACP did not start a session.' })
            return
          }
          sessionId = sid
          const modelsBlock = result.models as { availableModels?: AcpModelEntry[] } | undefined
          const availableIds = (modelsBlock?.availableModels ?? []).map((entry) => entry.modelId)
          const targetModel = resolveAcpModelId(availableIds, job.model, job.effort)
          if (targetModel) {
            send({ id: 3, method: 'session/set_model', params: { sessionId: sid, modelId: targetModel } })
          } else {
            sendPrompt()
          }
        } else if (msg.id === 3) {
          sendPrompt()
        } else if (msg.id === 4) {
          const stopReason = typeof result.stopReason === 'string' ? result.stopReason : undefined
          if (stopReason === 'end_turn') {
            finish({ success: true, text: text.trim() || 'Done.' })
          } else if (stopReason === 'max_turn_requests') {
            finish({
              success: false,
              limitReached: true,
              text: text.trim() || 'Antigravity reached its turn limit.',
            })
          } else if (stopReason === 'max_tokens') {
            finish({
              success: false,
              text: text.trim() || 'Antigravity stopped at the response token limit.',
            })
          } else if (stopReason === 'refusal') {
            finish({
              success: false,
              text: text.trim() || 'Antigravity refused to complete this request.',
            })
          } else {
            finish({
              success: false,
              text:
                text.trim() || `Antigravity stopped before completing the turn${stopReason ? ` (${stopReason})` : ''}.`,
            })
          }
        }
      }

      const sendPrompt = () => {
        if (!sessionId) return
        send({
          id: 4,
          method: 'session/prompt',
          params: { sessionId, prompt: [{ type: 'text', text: job.prompt }] },
        })
      }

      child.on('error', () => {
        finish({ success: false, text: 'Antigravity CLI could not start. Check the worker installation.' })
      })
      child.on('close', (code) => {
        finish({
          success: false,
          text: `Antigravity ACP exited with code ${code ?? 'unknown'} before completing. Check worker sign-in and quota.`,
        })
      })

      send({
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
          clientInfo: { name: 'doop-antigravity-worker', version: '1.0.0' },
        },
      })
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/** Query available account models and subscription tier via a short-lived `agy acp` handshake. */
export async function probeAntigravityModels(
  signal: AbortSignal,
  command = defaultCommand(),
  homeDir?: string,
): Promise<AntigravityModelsResponse> {
  const directory = await mkdtemp(join(tmpdir(), 'doop-agy-models-'))
  try {
    return await new Promise<AntigravityModelsResponse>((resolve, reject) => {
      const child = spawn(command.executable, [...command.args, 'acp', '--disable-telemetry'], {
        cwd: directory,
        env: workerEnv(homeDir),
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      let settled = false
      let buffer = ''

      const finish = (fn: () => void) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        signal.removeEventListener('abort', onAbort)
        stopChild(child)
        fn()
      }

      const onAbort = () => finish(() => reject(new Error('Model discovery timed out')))
      const timeout = setTimeout(onAbort, ANTIGRAVITY_MODELS_TIMEOUT_MS)
      signal.addEventListener('abort', onAbort, { once: true })

      child.stderr?.resume()
      child.stdin?.on('error', () => {})
      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        buffer += chunk
        if (Buffer.byteLength(buffer) > MAX_LINE_BYTES) {
          finish(() => reject(new Error('ACP model response exceeded size limit')))
          return
        }
        let newline = buffer.indexOf('\n')
        while (newline >= 0) {
          const raw = buffer.slice(0, newline).trim()
          buffer = buffer.slice(newline + 1)
          newline = buffer.indexOf('\n')
          if (!raw) continue
          let msg: AcpMessage
          try {
            msg = JSON.parse(raw) as AcpMessage
          } catch {
            continue
          }
          if (msg.error) {
            finish(() => reject(new Error(msg.error?.message || 'ACP model query failed')))
            return
          }
          if (msg.id === 1) {
            child.stdin?.write(
              `${JSON.stringify({
                jsonrpc: '2.0',
                id: 2,
                method: 'session/new',
                params: { cwd: directory, mcpServers: [] },
              })}\n`,
            )
          } else if (msg.id === 2) {
            const result = msg.result ?? {}
            const modelsBlock = result.models as { availableModels?: AcpModelEntry[] } | undefined
            const configOptions = Array.isArray(result.configOptions)
              ? (result.configOptions as AcpConfigOption[])
              : undefined
            const grouped = groupAcpModels(modelsBlock?.availableModels ?? [], configOptions)
            const tier = (result._meta as { antigravity?: { tier?: { name?: string } } } | undefined)?.antigravity?.tier
              ?.name
            finish(() => resolve({ ...grouped, ...(tier ? { tier } : {}) }))
          }
        }
      })
      child.on('error', () => finish(() => reject(new Error('Antigravity CLI failed to start'))))
      child.on('close', () => finish(() => reject(new Error('Antigravity CLI exited before returning models'))))

      child.stdin?.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: 1,
            clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
            clientInfo: { name: 'doop-antigravity-probe', version: '1.0.0' },
          },
        })}\n`,
      )
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/** Generate one image via agy's built-in `image-generator` subagent under strict deny permissions. */
export async function runAntigravityImageGen(
  req: AntigravityImageRequest,
  signal: AbortSignal,
  command = defaultCommand(),
  homeDir?: string,
): Promise<ImageResult> {
  const directory = await mkdtemp(join(tmpdir(), 'doop-agy-img-'))
  let brainDir: string | undefined
  try {
    const aspect = ASPECT_RATIO[req.aspect ?? 'square']
    const settings = JSON.stringify({
      toolPermission: 'strict',
      permissions: {
        deny: ['read_file(*)', 'write_file(*)', 'command(*)', 'read_url(*)', 'execute_url(*)'],
      },
    })
    const prompt = `Invoke the image-generator subagent to generate a single ${aspect} image matching this brief verbatim. Reply ONLY with the exact saved file path.\n\nBrief:\n${req.prompt}`
    // Standalone Docker worker: ships without server/env.ts.
    // eslint-disable-next-line eslint-js/no-restricted-syntax
    const model = process.env.AGY_IMAGE_ROUTER_MODEL || 'gemini-helium-low'

    const { code, stdout, aborted } = await new Promise<{ code: number | null; stdout: string; aborted: boolean }>(
      (resolve) => {
        const child = spawn(
          command.executable,
          [
            ...command.args,
            '--no-server',
            '-p',
            prompt,
            '--model',
            model,
            '--settings',
            settings,
            '--output-format',
            'json',
            '--print-timeout',
            '120s',
          ],
          { cwd: directory, env: workerEnv(homeDir), stdio: ['ignore', 'pipe', 'pipe'] },
        )
        let out = ''
        let bytes = 0
        let stopped = false
        const stop = () => {
          stopped = true
          stopChild(child)
        }
        const timeout = setTimeout(stop, ANTIGRAVITY_IMAGE_TIMEOUT_MS - 15_000)
        signal.addEventListener('abort', stop, { once: true })
        if (signal.aborted) stop()
        child.stderr?.resume()
        child.stdout?.setEncoding('utf8')
        child.stdout?.on('data', (chunk: string) => {
          bytes += Buffer.byteLength(chunk)
          if (bytes > 1_000_000) stop()
          else out += chunk
        })
        const cleanup = () => {
          clearTimeout(timeout)
          signal.removeEventListener('abort', stop)
        }
        child.on('error', () => {
          cleanup()
          resolve({ code: null, stdout: '', aborted: stopped })
        })
        child.on('close', (exitCode) => {
          cleanup()
          resolve({ code: exitCode, stdout: out, aborted: stopped })
        })
      },
    )

    if (aborted) return { ok: false, status: 504, error: 'Antigravity image generation cancelled or timed out.' }
    if (code !== 0) {
      return {
        ok: false,
        status: 502,
        error: `Antigravity CLI exited with code ${code ?? 'unknown'}. Check worker sign-in and quota.`,
      }
    }

    let parsed: z.infer<typeof IMAGE_CLI_RESULT_SCHEMA>
    try {
      parsed = IMAGE_CLI_RESULT_SCHEMA.parse(JSON.parse(stdout))
    } catch {
      return { ok: false, status: 502, error: 'Antigravity CLI returned an unreadable response.' }
    }

    const convId = parsed.conversation_id
    if (!convId || !CONVERSATION_ID_PATTERN.test(convId)) {
      return { ok: false, status: 502, error: 'Antigravity did not return a valid generation session.' }
    }

    const brainRoot = await realpath(join(homeDir ?? homedir(), '.gemini', 'antigravity-cli', 'brain')).catch(
      () => undefined,
    )
    if (!brainRoot) {
      return { ok: false, status: 502, error: 'Antigravity image output directory was not found.' }
    }
    const candidateDir = await realpath(join(brainRoot, convId)).catch(() => undefined)
    if (!candidateDir || !candidateDir.startsWith(`${brainRoot}${sep}`)) {
      return { ok: false, status: 502, error: 'Antigravity image output was not created.' }
    }
    brainDir = candidateDir

    const entries = await readdir(brainDir, { recursive: true })
    let best: { path: string; mtimeMs: number; size: number } | undefined
    for (const rel of entries) {
      const name = String(rel)
      if (!IMAGE_EXT.test(name)) continue
      const full = join(brainDir, name)
      const info = await stat(full).catch(() => undefined)
      if (!info?.isFile() || info.size <= 0 || info.size > MAX_IMAGE_BYTES) continue
      if (!best || info.mtimeMs > best.mtimeMs) best = { path: full, mtimeMs: info.mtimeMs, size: info.size }
    }

    if (!best) {
      const text = (parsed.response ?? '').trim()
      const unavailable = /503|capacity|unavailable/i.test(text)
      return {
        ok: false,
        status: unavailable ? 503 : 502,
        error: unavailable
          ? 'Antigravity image generator is temporarily at capacity (Nano Banana 3). Try again shortly.'
          : 'Antigravity did not produce an image file for this prompt.',
      }
    }

    const data = await readFile(best.path)
    return { ok: true, mime: mimeForExt(best.path), data: data.toString('base64') }
  } finally {
    if (brainDir) await rm(brainDir, { recursive: true, force: true }).catch(() => {})
    await rm(directory, { recursive: true, force: true }).catch(() => {})
  }
}

/** One sidecar worker and one persistent `~/.gemini` volume per human; never a shared account pool. */
export function createAntigravityCloudWorker(options: {
  token: string
  origin: string
  runner?: Runner
  modelsProbe?: ModelsProbe
  imageRunner?: ImageRunner
}) {
  if (options.token.length < 32) {
    throw new Error('ANTIGRAVITY_WORKER_TOKEN must contain at least 32 characters')
  }
  const origin = httpOrigin(options.origin)
  const runner = options.runner ?? runAntigravityAcp
  const modelsProbe = options.modelsProbe ?? probeAntigravityModels
  const imageRunner = options.imageRunner ?? runAntigravityImageGen
  const app = express()
  let activeRun: AbortController | undefined
  let activeImage: AbortController | undefined
  let cachedModels: { at: number; value: AntigravityModelsResponse } | undefined

  app.get('/healthz', (_req, res) => res.json({ ok: true }))
  app.use((req, res, next) => {
    const token = req.headers.authorization?.replace(/^Bearer /, '') ?? ''
    if (!matchesSecret(token, options.token)) {
      res.status(401).json({ error: 'Unauthorized' })
      return
    }
    next()
  })
  app.use(express.json({ limit: '2mb' }))

  app.get('/models', (req, res) => {
    const refresh = req.query.refresh === '1'
    if (!refresh && cachedModels && Date.now() - cachedModels.at < MODELS_CACHE_MS) {
      res.json(cachedModels.value)
      return
    }
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    void modelsProbe(controller.signal)
      .then((value) => {
        cachedModels = { at: Date.now(), value }
        if (!res.destroyed) res.json(value)
      })
      .catch(() => {
        if (!res.destroyed) res.status(502).json({ error: 'Antigravity models unavailable' })
      })
  })

  app.post('/runs', (req, res) => {
    const parsed = antigravityCloudJobSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid run' })
      return
    }
    if (activeRun) {
      res.status(409).json({ error: 'Worker busy' })
      return
    }
    const controller = new AbortController()
    activeRun = controller
    const cancel = () => controller.abort()
    res.on('close', cancel)
    void runner(parsed.data, origin, controller.signal)
      .then((result) => {
        if (!res.destroyed) res.json(result)
      })
      .catch(() => {
        if (!res.destroyed) res.status(500).json({ error: 'Antigravity worker failed' })
      })
      .finally(() => {
        res.off('close', cancel)
        activeRun = undefined
      })
  })

  app.post('/images', (req, res) => {
    const parsed = antigravityImageRequestSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid image request' })
      return
    }
    if (activeImage) {
      res.status(409).json({ error: 'Image worker busy' })
      return
    }
    const controller = new AbortController()
    activeImage = controller
    const cancel = () => controller.abort()
    res.on('close', cancel)
    void imageRunner(parsed.data, controller.signal)
      .then((result) => {
        if (res.destroyed) return
        if (result.ok) res.json(result)
        else res.status(result.status).json({ error: result.error })
      })
      .catch(() => {
        if (!res.destroyed) res.status(500).json({ error: 'Antigravity image worker failed' })
      })
      .finally(() => {
        res.off('close', cancel)
        activeImage = undefined
      })
  })

  return {
    app,
    stop: () => {
      activeRun?.abort()
      activeImage?.abort()
    },
  }
}

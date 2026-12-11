import { ShaderMount, getShaderColorFromString, type ShaderMountUniforms } from '@paper-design/shaders'
import {
  CUSTOM_SHADER_TYPE,
  countUniform,
  customShaderInfo,
  customUniforms,
  parseShaderMeta,
  uniformName,
  type ShaderReport,
} from '../../shared/customShaders'
import { DOOP_ATTR } from '../../shared/doopAttrs'
import type { ShaderParams } from '../../shared/shaders'
import { SHADER_HOST_TAGS } from '../../shared/shaderHosts'

/*
 * Draws the shader fills of a frame (.context/specs/shaders.md). A frame holding a shader links this script
 * (`<script data-doop-shaders src="/shaders/doop-shaders.js">`, added by withShaderScript), so it runs wherever the
 * frame does: the canvas, the prototype player, the server's renders. It owns nothing in the light DOM: each
 * element with `data-doop-shader` gets an open shadow root holding the canvas, so the design as written is what the
 * editor saves, lists and hit-tests. A custom shader an agent wrote (create_shader) is defined in the frame's head
 * (shared/customShaders.ts) and drawn by the same mount; one whose GLSL does not compile or link is reported by
 * report() and never mounted again until it changes.
 */

/** What Paper's React wrapper for a shader hands its ShaderMount (scripts/paperShaders.mjs). */
interface Described {
  fragmentShader: string
  uniforms: Record<string, unknown>
  speed?: number
  frame?: number
  mipmaps?: string[]
}
type Wrapper = (params: Record<string, unknown>) => Described

interface Host {
  el: HTMLElement
  root: ShadowRoot
  layer: HTMLDivElement
  still: HTMLImageElement
  mount: ShaderMount | null
  /** the shader the mount runs, which a still drawn since may not be */
  mountedId: string
  /** the GLSL the mount runs: a custom shader's definition may change under the same id */
  mountedSource: string
  /** the attributes last drawn, `id\nparams` */
  drawnKey: string
  /** the shader last drawn: a new one starts from its own frame */
  drawnId: string
  /** the `frame` parameter last drawn, so a change to it reaches a mount that is kept */
  drawnFrame: number
  /** its speed is not 0: it moves while it has room to (MAX_MOVING) */
  wantsMotion: boolean
  /** where an animation was when its context was released, so it resumes there */
  resumeFrame: number | null
  visible: boolean
  /** bumped by every configure: async work for an older one drops its result */
  generation: number
  /** the latest configure, which settle() waits for */
  pending: Promise<void>
  releaseTimer: ReturnType<typeof setTimeout> | null
  losses: number[]
  /** why the last configure drew nothing, or null when it drew */
  problem: string | null
  /** what a custom shader's uniforms say about its parameters, from its last mount */
  notes: string[]
}

interface Settle {
  /** hold every shader at its `frame` parameter, so a render is the same every time */
  freeze?: boolean
}

export interface DoopShaders {
  settle(options?: Settle): Promise<void>
  pixels(el: Element): string | null
  pause(paused: boolean): void
  /** each shader element's state after its last draw */
  report(): ShaderReport[]
}

declare global {
  interface Window {
    __doopShaderModules?: Record<string, Wrapper>
    doopShaders?: DoopShaders
    /** the editor's last `doop:shaders-paused`, kept by the frame runtime for a loader that was not there yet */
    __doopShadersPaused?: boolean
  }
}

const SHADER = DOOP_ATTR.shader
const PARAMS = DOOP_ATTR.shaderParams
const DEF = DOOP_ATTR.shaderDef
const META = DOOP_ATTR.shaderMeta
/** a moving shader off screen this long gives its WebGL context back */
const RELEASE_AFTER_MS = 3000
/** shaders of one document moving at once; the rest show a still of their frame until one stops. Chrome keeps
 *  16 live WebGL contexts per process and loses the oldest past that, and every frame of a canvas shares one. */
const MAX_MOVING = 2
/** stills drawn at once */
const MAX_DRAWING = 2
/** lost contexts mounted again in a minute, at most */
const MAX_LOSSES_PER_MIN = 3
const SHADOW_STYLE = `
:host { position: relative; isolation: isolate; }
.layer { position: absolute; inset: 0; z-index: -1; border-radius: inherit; overflow: hidden; pointer-events: none; }
.layer > canvas, .layer > img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.layer > img { z-index: 0; }
.layer > canvas { z-index: 1; contain: strict; }
:host(body) .layer { min-height: 100vh; }
`
const HOSTS = new Set(SHADER_HOST_TAGS.map((tag) => tag.toUpperCase()))

const TRANSPARENT =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

/* Paper's React mount gives a small image a larger size before it becomes a texture, for its mipmaps */
function sized(img: HTMLImageElement): HTMLImageElement {
  const { naturalWidth: w, naturalHeight: h } = img
  if (w >= 1 && h >= 1 && w < 1024 && h < 1024) {
    const aspect = w / h
    img.width = Math.round(aspect > 1 ? 1024 * aspect : 1024)
    img.height = Math.round(aspect > 1 ? 1024 : 1024 / aspect)
  }
  return img
}

function decoded(img: HTMLImageElement): Promise<HTMLImageElement> {
  return img.decode().then(
    () => sized(img),
    () => img,
  )
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    if (!/^(?:data|blob):/i.test(url)) img.crossOrigin = 'anonymous'
    img.onload = () => resolve(sized(img))
    img.onerror = () => reject(new Error(`the image ${url.slice(0, 120)} did not load`))
    img.src = url
  })
}

function install(): void {
  if (window.doopShaders) return
  const own = document.currentScript as HTMLScriptElement | null
  const base = new URL('.', own?.src || location.href).href
  const hosts = new Map<HTMLElement, Host>()
  const byLayer = new WeakMap<Element, Host>()
  /** shadow roots this loader attached, which it may fill again once their shader comes back */
  const ownRoots = new WeakSet<ShadowRoot>()
  const modules = new Map<string, Promise<Wrapper>>()
  const moving = new Set<Host>()
  const drawQueue: Array<() => void> = []
  let drawing = 0
  let frozen = false
  let paused = window.__doopShadersPaused === true
  /** custom GLSL that would not compile or link, by its source, with the compiler's words: never mounted again */
  const badPrograms = new Map<string, string>()

  /* ---- shader scripts ---- */

  function loadModule(id: string): Promise<Wrapper> {
    const known = modules.get(id)
    if (known) return known
    const loading = new Promise<Wrapper>((resolve, reject) => {
      const ready = window.__doopShaderModules?.[id]
      if (ready) return resolve(ready)
      const script = document.createElement('script')
      script.src = new URL(`${id}.js`, base).href
      /* outside the head and body the runtime morphs in step with the design, and dropped by its serializer */
      script.setAttribute('data-v-shader-module', '')
      script.onload = () => {
        script.remove()
        const wrapper = window.__doopShaderModules?.[id]
        if (wrapper) resolve(wrapper)
        else reject(new Error(`no shader named "${id}"`))
      }
      script.onerror = () => {
        script.remove()
        reject(new Error(`no shader named "${id}"`))
      }
      document.documentElement.appendChild(script)
    })
    /* a failed one stays failed until the page loads again, rather than being asked for again on every change */
    modules.set(id, loading)
    loading.catch(() => {})
    return loading
  }

  /** A custom shader's tag in the head (create_shader), by its id. The id is an element's attribute, which a
   *  person or an edit can set to anything, so it is escaped. */
  function defTag(id: string): HTMLScriptElement | null {
    return document.head.querySelector<HTMLScriptElement>(
      `script[type="${CUSTOM_SHADER_TYPE}"][${DEF}="${CSS.escape(id)}"]`,
    )
  }

  /** What a custom shader draws from: its meta and GLSL, so a changed definition draws again. */
  const defKey = (id: string) => {
    const tag = defTag(id)
    return tag ? `${tag.getAttribute(META) ?? ''}\n${tag.text}` : ''
  }

  /** A custom shader as the wrapper the catalog's scripts register: parameters in, the mount's arguments out. */
  function customWrapper(tag: HTMLScriptElement, id: string): Wrapper {
    const meta = parseShaderMeta(tag.getAttribute(META))
    if (!meta) throw new Error(`the definition of "${id}" has no readable ${META}`)
    const info = customShaderInfo(id, meta, tag.text)
    return (params) => {
      const { uniforms, speed, frame } = customUniforms(info, params as ShaderParams, (color) =>
        getShaderColorFromString(color),
      )
      return { fragmentShader: info.fragment ?? '', uniforms, speed, frame }
    }
  }

  const isThenable = (value: unknown): value is PromiseLike<unknown> =>
    !!value && typeof (value as { then?: unknown }).then === 'function'

  /** The wrapper's answer; one that prepares an image first throws the promise of it until it is ready. */
  async function describe(wrapper: Wrapper, params: Record<string, unknown>): Promise<Described> {
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        return wrapper({ ...params, suspendWhenProcessingImage: true })
      } catch (thrown) {
        if (isThenable(thrown)) await thrown
        else throw thrown
      }
    }
    throw new Error('the shader did not finish preparing its image')
  }

  /* ---- parameters ---- */

  const swatch = document.createElement('canvas')
  swatch.width = swatch.height = 1
  const paint = swatch.getContext('2d', { willReadFrequently: true })

  /** Any CSS colour as hex or `rgb()` / `rgba()` with commas, which Paper reads; `var(--token)` and `currentColor`
   *  as the element has them. The computed style keeps an sRGB colour exact; only another space goes through a
   *  pixel. */
  function resolveColor(value: string, host: Host): string {
    if (/^\s*#[0-9a-f]{3,8}\s*$/i.test(value)) return value
    const probe = document.createElement('span')
    probe.style.color = value
    host.root.appendChild(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    if (/^rgba?\(\s*[\d.]+\s*,/i.test(color)) return color
    if (!paint) return color
    paint.clearRect(0, 0, 1, 1)
    paint.fillStyle = '#000'
    paint.fillStyle = color
    paint.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data
    return `rgba(${r}, ${g}, ${b}, ${(a ?? 255) / 255})`
  }

  function isColorText(value: string): boolean {
    return value !== '' && !/^(?:[a-z]+:|\/|\.)/i.test(value) && CSS.supports('color', value)
  }

  function resolveParams(params: Record<string, unknown>, host: Host): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(params)) {
      if (key === 'image') out[key] = value
      else if (typeof value === 'string' && isColorText(value)) out[key] = resolveColor(value, host)
      else if (Array.isArray(value))
        out[key] = value.map((item) =>
          typeof item === 'string' && isColorText(item) ? resolveColor(item, host) : item,
        )
      else out[key] = value
    }
    return out
  }

  function readParams(el: HTMLElement): Record<string, unknown> {
    const text = el.getAttribute(PARAMS)
    if (!text) return {}
    try {
      const parsed: unknown = JSON.parse(text)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  }

  /** Image uniforms (a URL) as loaded images. A frame is an opaque origin, so every image is cross-origin. */
  async function withImages(uniforms: Record<string, unknown>): Promise<ShaderMountUniforms> {
    const out: Record<string, unknown> = {}
    await Promise.all(
      Object.entries(uniforms).map(async ([key, value]) => {
        if (typeof value === 'string') out[key] = await loadImage(value || TRANSPARENT)
        else out[key] = value instanceof HTMLImageElement && !value.complete ? await decoded(value) : value
      }),
    )
    return out as ShaderMountUniforms
  }

  /* ---- mounting ---- */

  function warn(el: HTMLElement, why: string): null {
    console.warn(`Doop shader on <${el.tagName.toLowerCase()}> not drawn: ${why}`)
    const host = hosts.get(el)
    if (host) host.problem = why
    return null
  }

  function hostFor(el: HTMLElement): Host | null {
    const known = hosts.get(el)
    if (known) return known
    if (!HOSTS.has(el.tagName)) return warn(el, 'a shader needs a box element (div, section, header, …)')
    let root = el.shadowRoot
    if (root && !ownRoots.has(root)) return warn(el, 'the element already has a shadow root')
    if (!root) {
      root = el.attachShadow({ mode: 'open' })
      ownRoots.add(root)
    }
    const style = document.createElement('style')
    style.textContent = SHADOW_STYLE
    const layer = document.createElement('div')
    layer.className = 'layer'
    layer.setAttribute('part', 'shader')
    const still = document.createElement('img')
    still.alt = ''
    still.hidden = true
    layer.appendChild(still)
    root.replaceChildren(style, layer, document.createElement('slot'))
    const host: Host = {
      el,
      root,
      layer,
      still,
      mount: null,
      mountedId: '',
      mountedSource: '',
      drawnKey: '',
      drawnId: '',
      drawnFrame: 0,
      wantsMotion: false,
      resumeFrame: null,
      visible: true,
      generation: 0,
      pending: Promise.resolve(),
      releaseTimer: null,
      losses: [],
      problem: null,
      notes: [],
    }
    hosts.set(el, host)
    byLayer.set(host.layer, host)
    seen.observe(el)
    /* the layer, not the element: a body's layer is at least the viewport's height (SHADOW_STYLE) */
    resized.observe(host.layer)
    return host
  }

  function unmount(host: Host): void {
    if (!host.mount) return
    host.mount.dispose()
    host.mount = null
  }

  /** The current picture, kept as an image under the canvas: what shows once the context is released. */
  function keepStill(host: Host): void {
    const canvas = host.mount?.canvasElement
    if (!canvas || !canvas.width || !canvas.height) return
    try {
      host.still.src = canvas.toDataURL()
      host.still.hidden = false
    } catch {
      /* a tainted canvas keeps no picture */
    }
  }

  /** A moving shader stops moving: its last picture stays, its context goes, and another may move instead. */
  function stopMoving(host: Host): void {
    if (host.mount) {
      host.resumeFrame = host.mount.getCurrentFrame()
      keepStill(host)
      unmount(host)
    }
    if (moving.delete(host)) promote()
  }

  /** The shaders waiting to move, as many as there is room for. */
  function promote(): void {
    if (paused || frozen) return
    let room = MAX_MOVING - moving.size
    for (const host of hosts.values()) {
      if (room <= 0) return
      if (host.wantsMotion && !moving.has(host) && host.visible && !host.mount) {
        redraw(host)
        room--
      }
    }
  }

  function forget(host: Host): void {
    host.generation++
    stopMoving(host)
    unmount(host)
    if (host.releaseTimer) clearTimeout(host.releaseTimer)
    seen.unobserve(host.el)
    resized.unobserve(host.layer)
    host.root.replaceChildren(document.createElement('slot'))
    hosts.delete(host.el)
  }

  const isCustom = (id: string) => defTag(id) !== null

  /** What the linked program's uniforms say about a custom shader's parameters: one it never reads (the compiler
   *  drops an unused uniform), or one declared as another type than its parameter sets, which draws wrong. */
  function uniformNotes(mount: ShaderMount, id: string): string[] {
    const tag = defTag(id)
    const meta = tag ? parseShaderMeta(tag.getAttribute(META)) : null
    const { gl, program } = mount as unknown as { gl: WebGL2RenderingContext; program?: WebGLProgram }
    if (!meta || !program) return []
    const active = new Map<string, { type: number; size: number }>()
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i)
      if (info) active.set(info.name.replace(/\[0\]$/, ''), { type: info.type, size: info.size })
    }
    const want: Record<string, [number, string]> = {
      number: [gl.FLOAT, 'float'],
      enum: [gl.FLOAT, 'float'],
      color: [gl.FLOAT_VEC4, 'vec4'],
      colors: [gl.FLOAT_VEC4, 'vec4[]'],
      boolean: [gl.BOOL, 'bool'],
    }
    const notes: string[] = []
    for (const param of meta.params) {
      const expected = want[param.type]
      if (!expected) continue
      const name = uniformName(param.name)
      const found = active.get(name)
      if (!found) {
        notes.push(`${param.name}: the shader never reads ${name}, so changing it changes nothing`)
        continue
      }
      if (found.type !== expected[0]) notes.push(`!${param.name}: ${name} must be declared as ${expected[1]}`)
      if (param.type === 'colors') {
        if (found.size < param.max)
          notes.push(`${param.name}: ${name} holds ${found.size} colours, fewer than its max of ${param.max}`)
        const counter = active.get(countUniform(param.name))
        if (counter && counter.type !== gl.FLOAT)
          notes.push(`!${param.name}: ${countUniform(param.name)} must be a float`)
      }
    }
    return notes
  }

  function mountFor(
    host: Host,
    id: string,
    described: Described,
    uniforms: ShaderMountUniforms,
    speed: number,
    frame: number,
  ) {
    unmount(host)
    const known = badPrograms.get(described.fragmentShader)
    if (known) throw new Error(known)
    /* the library logs a compile or link failure and then throws on the missing program, leaving its canvas and
       context behind: the log is the reason, and the canvas goes */
    const logged: string[] = []
    const log = console.error
    console.error = (...args: unknown[]) => {
      logged.push(args.map(String).join(' '))
      log.apply(console, args)
    }
    let mount: ShaderMount
    try {
      mount = new ShaderMount(
        host.layer,
        described.fragmentShader,
        uniforms,
        { preserveDrawingBuffer: true },
        speed,
        frame,
        undefined,
        undefined,
        described.mipmaps,
      )
    } catch (error) {
      for (const canvas of host.layer.querySelectorAll(':scope > canvas')) {
        ;(canvas as HTMLCanvasElement).getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext()
        canvas.remove()
      }
      const why = logged.length ? logged.join('\n') : error instanceof Error ? error.message : String(error)
      if (logged.length) badPrograms.set(described.fragmentShader, why)
      throw new Error(why, { cause: error })
    } finally {
      console.error = log
    }
    host.notes = isCustom(id) ? uniformNotes(mount, id) : []
    host.mount = mount
    host.mountedId = id
    host.mountedSource = described.fragmentShader
    /* Paper's mount styles its canvas from the head; ours is styled in the shadow root */
    document.head.querySelector(':scope > style[data-paper-shader]')?.remove()
    watchLoss(host, mount.canvasElement)
    return mount
  }

  /** A turn to draw a still: a few at a time, so a page of shaders never holds many WebGL contexts at once. */
  function drawTurn(): Promise<() => void> {
    return new Promise((resolve) => {
      const take = () => {
        drawing++
        let done = false
        resolve(() => {
          if (done) return
          done = true
          drawing--
          drawQueue.shift()?.()
        })
      }
      if (drawing < MAX_DRAWING) take()
      else drawQueue.push(take)
    })
  }

  async function configure(host: Host): Promise<void> {
    const generation = ++host.generation
    const id = host.el.getAttribute(SHADER) ?? ''
    const key = `${id}\n${host.el.getAttribute(PARAMS) ?? ''}\n${defKey(id)}`
    const current = () => generation === host.generation && hosts.get(host.el) === host
    if (!/^[a-z0-9-]{1,40}$/.test(id)) {
      warn(host.el, `no shader named "${id}"`)
      return
    }
    try {
      const tag = defTag(id)
      const wrapper = tag ? customWrapper(tag, id) : await loadModule(id)
      const described = await describe(wrapper, resolveParams(readParams(host.el), host))
      const uniforms = await withImages(described.uniforms)
      if (!current()) return
      const speed = described.speed ?? 0
      const authored = described.frame ?? 0
      /* another shader is another program, which starts from its own frame */
      const sameShader = host.drawnId === id
      const frameMoved = sameShader && authored !== host.drawnFrame
      /* a new frame parameter, like a new shader, starts there rather than where the last one stopped */
      if (!sameShader || frameMoved) host.resumeFrame = null
      const frame = frozen ? authored : (host.resumeFrame ?? authored)
      host.wantsMotion = speed !== 0
      host.drawnKey = key
      host.drawnId = id
      host.drawnFrame = authored
      if (host.wantsMotion && !frozen && !paused && host.visible && (moving.has(host) || moving.size < MAX_MOVING)) {
        moving.add(host)
        if (host.mount && host.mountedId === id && host.mountedSource === described.fragmentShader) {
          host.mount.setUniforms(uniforms)
          host.mount.setSpeed(speed)
          if (frameMoved) host.mount.setFrame(authored)
        } else mountFor(host, id, described, uniforms, speed, frame)
        refuseMistyped(host)
        await drawn(host)
        if (current()) host.problem = null
        return
      }
      /* drawn once and kept as a still: a still shader, a moving one with no room to move, or a frozen render */
      if (moving.delete(host)) promote()
      const done = await drawTurn()
      try {
        if (!current()) return
        mountFor(host, id, described, uniforms, 0, frame)
        refuseMistyped(host)
        await drawn(host)
        if (!current()) return
        host.problem = null
        keepStill(host)
        host.resumeFrame = host.wantsMotion ? frame : null
        unmount(host)
      } finally {
        done()
      }
    } catch (error) {
      if (current()) warn(host.el, error instanceof Error ? error.message : String(error))
    }
  }

  /** A uniform declared as another type than its parameter sets: drawn wrong, so not drawn at all. */
  function refuseMistyped(host: Host): void {
    const mistyped = host.notes.filter((note) => note.startsWith('!')).map((note) => note.slice(1))
    if (!mistyped.length) return
    unmount(host)
    host.notes = host.notes.filter((note) => !note.startsWith('!'))
    throw new Error(mistyped.join('; '))
  }

  function redraw(host: Host): void {
    host.pending = configure(host)
  }

  /** Two frames after the canvas has its size: ShaderMount draws from its ResizeObserver, before the next frame. */
  async function drawn(host: Host): Promise<void> {
    for (let i = 0; i < 30; i++) {
      await nextFrame()
      const canvas = host.mount?.canvasElement
      if (!canvas || (canvas.width > 0 && canvas.height > 0)) break
    }
    await nextFrame()
  }

  /* A context lost to the browser's limit (another frame's shaders took it): the shader stops moving, and is drawn
     again later, a few times a minute at most. */
  function watchLoss(host: Host, canvas: HTMLCanvasElement): void {
    canvas.addEventListener('webglcontextlost', () => {
      if (host.mount?.canvasElement !== canvas) return
      host.resumeFrame = host.mount.getCurrentFrame()
      unmount(host)
      if (moving.delete(host)) promote()
      const now = Date.now()
      host.losses = host.losses.filter((at) => now - at < 60_000)
      host.losses.push(now)
      if (host.losses.length > MAX_LOSSES_PER_MIN) return
      setTimeout(() => {
        if (hosts.get(host.el) === host && !host.mount) redraw(host)
      }, 1000 * host.losses.length)
    })
  }

  /* ---- watching ---- */

  const seen = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const host = hosts.get(entry.target as HTMLElement)
      if (!host) continue
      host.visible = entry.isIntersecting
      if (host.visible) {
        if (host.releaseTimer) clearTimeout(host.releaseTimer)
        host.releaseTimer = null
        if (host.wantsMotion && !host.mount && moving.size < MAX_MOVING && !paused && !frozen) redraw(host)
      } else if (moving.has(host) && !host.releaseTimer) {
        host.releaseTimer = setTimeout(() => {
          host.releaseTimer = null
          if (!host.visible) stopMoving(host)
        }, RELEASE_AFTER_MS)
      }
    }
  })

  const resizeTimers = new WeakMap<Host, ReturnType<typeof setTimeout>>()
  const resized = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const host = byLayer.get(entry.target)
      /* a still is drawn again at the new size; a mounted canvas follows by itself */
      if (!host || host.mount || !host.drawnKey) continue
      clearTimeout(resizeTimers.get(host))
      /* a render resizes once and captures right after: no waiting there */
      if (frozen) {
        redraw(host)
        continue
      }
      resizeTimers.set(
        host,
        setTimeout(() => redraw(host), 150),
      )
    }
  })

  function scan(): void {
    for (const host of [...hosts.values()]) {
      if (!host.el.isConnected || !host.el.hasAttribute(SHADER)) forget(host)
    }
    for (const el of document.querySelectorAll<HTMLElement>(`[${SHADER}]`)) {
      const host = hostFor(el)
      if (!host) continue
      const id = el.getAttribute(SHADER) ?? ''
      const key = `${id}\n${el.getAttribute(PARAMS) ?? ''}\n${/^[a-z0-9-]{1,40}$/.test(id) ? defKey(id) : ''}`
      if (key !== host.drawnKey) redraw(host)
    }
  }

  /** The shaders naming a token again, for a change to the token values in the head. */
  function recolor(): void {
    for (const host of hosts.values()) {
      if (/var\(|currentcolor/i.test(host.el.getAttribute(PARAMS) ?? '')) {
        host.drawnKey = ''
        redraw(host)
      }
    }
  }

  /** what the loader and Paper's mount add and take out themselves: a shader's script, Paper's head style */
  const ownNode = (node: Node) =>
    node instanceof Element && node.matches('script[data-v-shader-module], style[data-paper-shader]')
  const ownRecord = (record: MutationRecord) =>
    record.type === 'childList' &&
    [...record.addedNodes, ...record.removedNodes].every(ownNode) &&
    record.addedNodes.length + record.removedNodes.length > 0

  let queued = false
  let tokensChanged = false
  const changes = new MutationObserver((all) => {
    const records = all.filter((record) => !ownRecord(record))
    if (!records.length) return
    for (const record of records) if (document.head.contains(record.target)) tokensChanged = true
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      scan()
      if (tokensChanged) recolor()
      tokensChanged = false
    })
  })

  function start(): void {
    changes.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [SHADER, PARAMS],
    })
    scan()
  }

  window.doopShaders = {
    async settle(options: Settle = {}) {
      /* a resize just made reaches the observers on the next frames */
      await nextFrame()
      await nextFrame()
      if (options.freeze && !frozen) {
        frozen = true
        for (const host of [...moving]) stopMoving(host)
        for (const host of hosts.values()) redraw(host)
      }
      scan()
      await Promise.all([...hosts.values()].map((host) => host.pending))
    },
    pixels(el) {
      const host = hosts.get(el as HTMLElement)
      if (!host) return null
      if (host.mount) {
        const canvas = host.mount.canvasElement
        try {
          return canvas.width && canvas.height ? canvas.toDataURL() : null
        } catch {
          return null
        }
      }
      return host.still.hidden ? null : host.still.src
    },
    report() {
      return [...hosts.values()].map((host) => ({
        shader: host.el.getAttribute(SHADER) ?? '',
        ok: host.problem === null && host.drawnKey !== '',
        ...(host.problem !== null ? { error: host.problem } : {}),
        notes: host.notes,
      }))
    },
    pause(on) {
      if (paused === on) return
      paused = on
      if (on) for (const host of [...moving]) stopMoving(host)
      else promote()
    },
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
}

install()

# Shaders

A shader fill paints a box with a GPU shader: a mesh gradient, grain, god rays, a halftone of a
picture. Figma (Config 2026) and Paper both have them. Doop's are Paper's: the thirty shaders of
[Paper Shaders](https://github.com/paper-design/shaders) (`@paper-design/shaders`, Apache-2.0,
WebGL2), the same set Paper Desktop's picker lists, with the same parameter names and presets, so a
design moves between Paper, Doop and the person's code without translation.

## Why Paper's and not Figma's

- **Runs everywhere Doop runs.** WebGL2 works in Chrome, Safari, Firefox and the Linux desktop app.
  Figma's shaders need WebGPU outside compatibility mode, which Firefox and WebKitGTK do not give.
- **Open, with exportable source.** Paper Shaders is a published library; a shader in code is
  `<MeshGradient colors={…} distortion={0.8} />` from `@paper-design/shaders-react`. Figma's runtime
  is closed and its plugin API reads no source.
- **A fixed, named set with typed parameters.** Agents set a name and values the catalog checks.
- **And a mount for anything else.** When none of the thirty fits, an agent writes its own fragment
  shader (Custom shaders, below), as Figma's agents do: Paper's `ShaderMount` draws it with the same
  vertex shader, sizing and motion, so it exports as `<ShaderMount fragmentShader={…} uniforms={…} />`.

## In a frame

A shader is two attributes on the element it fills and one script tag in the head:

```html
<head>
  …
  <script data-doop-shaders defer src="/shaders/doop-shaders.js"></script>
</head>
<section
  data-doop-shader="mesh-gradient"
  data-doop-shader-params='{"colors":["#e0eaff","#241d9a","var(--brand)"],"distortion":0.8,"speed":0.4}'
  style="background:#241d9a"
>
  <h1>Content sits on top</h1>
</section>
```

- `data-doop-shader` is the shader's id (`mesh-gradient`, `grain-gradient`, `god-rays`, … the
  kebab-case of Paper's name).
- `data-doop-shader-params` is a JSON object of Paper's own parameter names and values (its React
  props): `colors`, `distortion`, `speed`, `frame`, `fit`, `scale`, `rotation`, `image`, …
  Parameters left out take the shader's default preset. A colour is any CSS colour or
  `var(--token)`, resolved on the element, so a shader follows the canvas's tokens and themes.
  `image` (the image shaders) is a picture Doop hosts: an uploaded `/a/` asset or a `/photos/`
  stock photo, which every render and export can load (another host's picture would need CORS and
  could vanish).
- The element keeps its own CSS. The shader paints above the element's background and below its
  content, clipped to its border radius, so a `background` on the element is the fallback where
  WebGL is missing.
- The element becomes a positioning context (`position: relative`, `isolation: isolate`, set in its
  shadow root's `:host`, which any author rule outranks), as Paper's mount does.
- Shaders go on boxes that can hold a shadow root: `div`, `section`, `article`, `aside`, `header`,
  `footer`, `main`, `nav` and `body` (`SHADER_HOST_TAGS`, `shared/shaderHosts.ts`). Text elements
  could hold one but a shader behind a line of text is never what was meant; anything else (`img`,
  `button`, `a`, `li`, `p`, `h1`) is refused by the tools and reported by the write notes. An
  element inside a component instance is refused too: the shader goes on the component's main, so
  every instance gets it.
- `withShaderScript` (`shared/shaderMarkup.ts`) adds the script tag when a document holds a shader and
  takes it out when none is left, on every server write (`withCanvasFaces`) and the editor's save
  path, as `withWebFontLinks` does for hosted fonts. Nobody writes it by hand; agents are told to
  keep it.

## The catalog (`shared/shaderCatalog.ts`, `shared/shaders.ts`)

Generated, then committed: `node scripts/generate-shader-catalog.mjs` reads Paper's parameter
definitions (`docs/src/shader-defs/*-def.ts` in paper-design/shaders at the commit that published
the pinned version, `COMMIT` in the script) and the presets of the pinned
`@paper-design/shaders-react`, and writes each shader's id, name, React component name, one-line
description, whether it animates, whether it takes an image, and its parameters (type, hard
`min`/`max`, `range` (Paper's recommended one), `step`, enum `options`, colour lists and their
maximum, default) and presets (stored as what each sets apart from the default). Regenerate it after
bumping the two packages, which are pinned exactly. `shaderCatalog.test.ts` checks the file against
the installed package (version, components, preset names, defaults), so a bump that forgets to
regenerate fails.

`shared/shaders.ts` is the one reading of it: `shaderById`, `resolvedParams` (defaults, then a
preset, then given values), `presetNamed`, `changedParams` (what differs from the default: what an
attribute keeps), `checkShaderParams` (types, enum options, colour counts, hosted images, finite
numbers within the hard limits; unknown names refused), `shaderParamsText` / `parseShaderParams`,
`shaderCode` and `shaderNotes`. What needs no catalog is in `shared/shaderMarkup.ts`
(`shaderElements`, `withShaderScript`) and `shared/shaderHosts.ts`, so the editor's bundle and every
server write read markup without the catalog's 160 KB; the editor's Shader section loads the catalog
when it first shows.

## Drawing it (`src/frame-shaders/`, `scripts/build-shaders.mjs`)

`bun run build:shaders` (part of `dev`, `build` and `bun run local up`) bundles, with esbuild, into `public/shaders/`
(ignored by git, copied into `dist/` by Vite):

- `doop-shaders.js`, the loader: Paper's `ShaderMount` and Doop's lifecycle, about 26 KB.
- `<id>.js`, one per shader: Paper's React wrapper for it, run without React. The build stands in
  for `react` (`memo` is the function, `useState` its initial value, effects nothing,
  `useMemo` the call) and `react/jsx-runtime` (`jsx` returns the props), so calling the wrapper
  returns the `fragmentShader`, `uniforms`, `speed`, `frame` and `mipmaps` Paper's own component
  would hand `ShaderMount`: Doop maps parameters to uniforms exactly as Paper does, for every
  shader, with no copy of the mapping to drift. The three wrappers that prepare their image
  first (Liquid Metal, Gem Smoke, Heatmap) are called with `suspendWhenProcessingImage`, whose
  thrown promise the loader awaits before calling again. 5 to 45 KB each.

Every file opens with Paper Shaders' Apache-2.0 notice (an esbuild banner).

The server serves `/shaders/` from `public/` (`dist/` in production) with open CORS, an hour's
cache and a day's stale-while-revalidate; the URLs carry no version, since frames store them.

The loader (`window.doopShaders`):

- Finds `[data-doop-shader]` elements at load and as the document changes (a `MutationObserver` on
  the tree, the two attributes and the head's stylesheets, which carry the token values), so the
  runtime's morph of a new version updates a shader in place.
- Gives each element an open shadow root holding a style, a layer for the canvas and a `<slot>`;
  `ShaderMount` mounts in the layer, and the `<style data-paper-shader>` it adds to the head is
  taken out again. Nothing it adds is in the light DOM, so nothing it adds is saved: the runtime's
  serializer, layers, hit testing and element paths see the design as written.
- Loads each shader's script once, appended to `<html>` (outside the head and body the morph keeps
  in step) and marked `data-v-shader-module`, removed when it has run; the runtime's serializer
  drops one still loading.
- Loads image parameters with `crossOrigin = "anonymous"` (a frame is an opaque origin, so every
  image is cross-origin and a texture would otherwise be tainted).
- Keeps few WebGL contexts alive. Chrome keeps a limited number of live WebGL contexts per process
  and loses the oldest past it (30 shaders mounted at once lost contexts in a loop when tried), and
  the frames of a canvas can share one process. So: a still shader (`speed` 0) is drawn
  once, kept as an image and its context released, at most two drawing at a time (`MAX_DRAWING`);
  at most two shaders of a document move at once (`MAX_MOVING`), the rest shown as a still of their
  frame until one stops; a moving one three seconds off screen is kept as an image of its last
  frame and released, and mounted again from that frame when it comes back. A lost context is
  mounted again, at most three times a minute.
- **Across frames.** The frames of a canvas can draw in one renderer process, so the per-document cap
  is not enough: 24 frames with one moving shader each lost contexts over and over (Tested in
  Chromium, `shaderContexts.browser.test.ts` before the budget). The editor lets at most
  `MOVING_FRAMES` (6) frames move their shaders, in the order they asked (`src/lib/shaderMotion.ts`,
  fed by `FrameView`), and pauses the rest (`doop:shaders-paused`); with it the same page keeps 6 moving, 18 as stills and loses none.
  A `doop:shaders-paused` that arrives before the loader is kept by the runtime (`__doopShadersPaused`),
  so a frame paused as it mounts never starts moving.
- `pause(true)` stops every moving shader of the document as stills and `pause(false)` lets them
  move again.
- `settle({ freeze })` resolves once every shader has drawn (or failed), for renders; `freeze`
  holds each at its `frame` so a render is the same every time. `pixels(el)` is the element's
  current picture as a PNG data URL, for exports.
- Contexts ask for `preserveDrawingBuffer`, so the picture can be read at any time.

## Editor

- **Design panel → Shader** (`src/components/ShaderSection.tsx`), under Fill for one picked
  element that can hold one (not a multi-pick or a vector). Empty, it is its title and a +, which
  sets a Mesh Gradient; the − takes the shader off. Set, it shows a shader menu (the thirty, fills
  first, then image filters), a preset menu ("Custom" when the parameters match none) and a control
  per parameter in Paper's order: colour lists (add and remove up to the shader's maximum), number
  fields with a slider over Paper's recommended range (a parameter between small bounds, 0-1 or
  -1-1, is shown in percent, since the panel's fields step by 1), a select for an option, a switch
  for a boolean, an image URL field. "Copy React code" copies `shaderCode`.
- A shader on the frame's `body` fills the whole frame: its layer is at least the viewport's height
  (`:host(body) .layer { min-height: 100vh }`), so a short page is filled to the frame's bottom, in
  exports too.
- Every change is one undo step (`setLayerShader` in `src/lib/layerEdits.ts`: `setElementShader` in
  `src/lib/layers.ts`, then `withShaderScript`, through `saveFrameHtml`); the morph of the new
  version updates the shader in place. The loader's own script tag does not count as a script of the
  document (`withoutShaderScript`, unless a `<base>` could send its path elsewhere), so a frame with a shader
  is still edited as text. A colour being picked is previewed in the frame first
  (`doop:shader` sets the attributes on the live element) and put back if the picker closes
  without committing.
- A frame scrolled or panned off screen needs nothing: the loader's own visibility check (an
  `IntersectionObserver`) sees it.

## Agents

- **`list_shaders`** (MCP and the Doop Agent, shared handler): the catalog, every shader's id, name,
  description and parameters, or one shader's in full with its presets (`shader`).
- **`set_shader`** (MCP and the Doop Agent, shared handler): on one element, named by `element_id`
  (its `data-doop-id`) or `selector`, set a shader (`shader`, `preset`, `params`, which merge over
  what the element has unless `replace`), or take it off (`shader: null`). Checked against the
  catalog before anything is written; the attributes are written into the start tag by source
  offset (nothing else in the frame is re-serialized), the script tag added, through
  `runCanvasWrite` `write-frame` at the version read (`ifUpdatedAt`; a frame changed meanwhile is
  refused with "call set_shader again"). Only what differs from the shader's default is stored.
  Answers the element's shader as stored and the `code` for the person's codebase
  (`<MeshGradient … />`). The logic is `server/shaderTools.ts` (`editShader`, parse5 by source
  offset), the handlers `server/sharedToolHandlers.ts`. A Doop Agent run counts the frame as changed
  (`changedFrames` on the shared outcome), so it must look at it before it finishes.
  `shader_set` goes to PostHog through `captureFeature`.
- **Writes report shaders they cannot draw.** `componentWriteNotes` (every frame write's notes on
  both surfaces, `edit_frame_html` and stream ends included) adds `shaderNotes`, one `SHADERS:` line:
  an unknown shader, parameters that do not parse or check, a shader on an element that cannot hold
  one, an image filter without its picture.
- **Guide topic `shaders`** (`server/guide.ts`): when a shader suits (a hero, a card's ground, a
  texture over a photo), how to set one, the fallback background, the cost of many moving shaders
  on one page, the attributes, and the export to code. MCP `create_frame`'s description, the main
  guide's topic list and the images topic point at it. The Doop Agent has no guide, so its two
  tools' descriptions carry the advice.
- **Not on snapshots.** A frame whose content policy runs no scripts (a website import, a live app's
  or GitHub screen's snapshot: `scriptsBlocked`, a `Content-Security-Policy` meta whose `script-src`, or `default-src`, is `'none'`) cannot draw a
  shader: `set_shader` refuses it and the Design panel shows no Shader section there.

## Custom shaders

An agent writes a shader when the catalog has nothing near what it needs (`create_shader`, MCP and the
Doop Agent, shared handler). `shared/customShaders.ts` reads one; `server/shaderTools.ts`
(`checkShaderDef`) checks it; `server/shaderCheck.ts` compiles it.

- **In the frame.** The definition lives in the head of each frame that uses it, so a frame stays
  self-contained (exports, the server's renders, copies, the CLI's files):
  `<script type="x-shader/x-fragment" data-doop-shader-def="aurora-bands"
data-doop-shader-meta='{"name","description","moves","params":[…]}'>GLSL</script>`. No browser runs
  that type. An element names it as it names a catalog shader (`data-doop-shader="aurora-bands"`), with
  the same parameter attribute. `shaderDefTags` reads definitions with the HTML tokenizer (a comment or
  a script of another type is not one), `withShaderDef` writes one in place or at the end of the head,
  and `withoutShaderScript` leaves definitions out of a check for the design's own scripts.
- **The contract.** GLSL ES 3.00 (`#version 300 es` first, a `void main()`, at most 16,000
  characters, no `</script` or `<!--`). Paper's vertex shader hands it `v_objectUV` (the box,
  -0.5 to 0.5), `v_patternUV` (px / 100) and `v_responsiveUV`; the mount sets `u_time`,
  `u_resolution` and `u_pixelRatio`, and the standard sizing parameters set `u_fit`, `u_scale`,
  `u_rotation`, `u_offsetX/Y`, `u_originX/Y` and `u_worldWidth/Height`. Every custom shader takes
  the standard parameters (speed, frame and the sizing ones); a parameter may not reuse their names.
- **Parameters to uniforms.** At most 16, camelCase. `number` sets `float u_<name>`; `color` a
  `vec4` (Paper's colour reader, so `var(--token)` works); `colors` a `vec4 u_<name>[max]`
  (max 1 to 10) and `float u_<name>Count`; `enum` a float, the option's index; `boolean` a `bool`.
  Each default is checked as `set_shader` checks a value. `moves` follows whether the GLSL reads
  `u_time`; a still one's speed defaults to 0.
- **Compiled before it is written.** `checkShaderInChrome` loads a 256 px document holding the
  definition and one element drawing it through `loadFramePage` (the renderer every screenshot uses),
  waits on `settleShaders` and reads `doopShaders.report()`: the compiler's own words when it fails,
  and notes on a parameter whose uniform the GLSL never declares. A server with no renderer, or a
  renderer without WebGL, accepts it unchecked and says so; the frame's loader reports the failure in
  the browser either way.
- **Ids.** Kebab-case, 2 to 40 characters, never a catalog id, one definition per id on a canvas.
  The same definition again changes nothing (compared by meaning, since a browser save respells the
  tag). Another one under a taken id is refused unless `replace: true`, which rewrites every frame
  carrying it, each at the version it was read (a frame changed meanwhile is skipped and named).
- **Using it elsewhere.** `set_shader` on a frame without the definition copies it in from the frame
  that has it (`canvasShaders`). `list_shaders` lists the canvas's custom shaders beside the catalog,
  and one in full with the frames carrying it.
- **Drawing.** The loader (`customWrapper`) builds the mount's arguments from the definition, so it
  shares the budget, stills, parking and freeze of the catalog's shaders. A program that fails to
  compile or link is remembered by its source and never mounted again until the source changes; its
  canvas and context are let go.
- **Editor.** The Design panel's shader menu lists the frame's own shaders first ("Written for this
  frame"), and their parameters get the same controls.
- **Code.** `shaderCode` answers `ShaderMount` with the GLSL and each uniform.
- `shader_created` goes to PostHog through `captureFeature`.

## Renders and exports

- **Server renders** (screenshots, thumbnails, `/i/`, `export_layer`, PDF): `/shaders/` is one of
  the renderer's own asset paths, and `settleShaders` waits up to
  4 s after the fonts for `doopShaders.settle({ freeze: true })`.
- **WebGL in the server's Chrome.** On a machine with a GPU, Chrome draws WebGL itself. Without one
  it falls back to SwiftShader: headless Chromium 156 in a GPU-less Linux container (Docker,
  `node:26-trixie`, arm64) gave a WebGL2 context and drew every shader with the server's own launch
  flags and no others (Tested, 2026-12-10). Should a later Chrome stop falling back, a server render
  shows the element's own background, which is why every shader keeps one.
- **Client exports** (PNG, JPG, SVG, Copy as PNG): `exportSnapshot` asks the loader for each
  element's picture and puts it in the copy as an `<img>` placed where the canvas is, so the
  inlined document carries it. A shader with no picture yet (still loading, or a script that did not
  load) makes the snapshot `null`, and a frame off screen holding a shader is not drawn from its
  saved HTML: a PNG or JPG export goes to the server, whose render waits for it. An SVG has no server
  render, so it fails there rather than leaving the shader out.

## Tests

- `shaders.test.ts`: parameter checks, colours, presets, the attribute's JSON, code, finding shader
  elements, `withShaderScript`, notes.
- `shaderCatalog.test.ts`: the catalog against the installed package (version, components, presets,
  defaults) and the build (loader and one script per shader, each with the licence notice).
- `shaderTools.test.ts`: `editShader`'s start-tag edits and refusals, `list_shaders` and
  `set_shader` over MCP, the `SHADERS:` note on a frame write.
- `renderShaders.test.ts`: a server render captures the shader rather than the fallback background,
  and a moving one the same frame every time.
- `shaderMotion.test.ts`: the cross-frame budget's order.
- `shaderContexts.browser.test.ts`: 24 frames on one page, 6 moving, the rest stills, no context
  lost.
- `shaderSection.test.tsx`: the Design panel section (add, show, remove, a preset).
- `shaders.browser.test.ts` (fixture `tests/fixtures/shaders.html`): the real loader in Chromium,
  inside the frame runtime: pixels drawn under the content, a still shader released to an image, a
  parameter change redrawn in place, the light DOM untouched, the export snapshot carrying the
  pictures, a moving shader switched to another getting the new program, a shader taken off and put
  back, a frozen token shader drawn once (Paper's head style is not a token change), a missing shader
  script asked for once (and its export sent to the server), both moving shaders back after a pause.
  `tests/browser.ts` builds the shader scripts into the fixtures it serves. Custom shaders there: a
  frame's own GLSL drawn in its colour and kept by the serializer, and GLSL that does not compile
  reported with the compiler's words, settled, with no canvas left.
- `customShaders.test.ts`: `checkShaderDef`, definitions in a frame, uniforms and code, `set_shader`
  copying a definition, and `create_shader` over MCP (written, used on another frame, an id clash and
  `replace`, the same definition again, a compile error writing nothing).
- `shaderCheck.test.ts`: the server's Chrome compiles good GLSL and notes an undeclared uniform,
  answers the compiler's words for bad GLSL, and a render draws a frame's own definition.

## Not yet

- **Shader effects** that take the layer's own pixels (Figma's effects). Paper's image filters
  take a picture by URL, not what the element draws.
- **Custom shaders that take a picture** (an `image` parameter for agent-written filters) or a
  `vec4` array past ten colours.
- **A frame's own shader fill from the frame Inspector** (an agent's `set_shader` with `selector: "body"` sets one today).
- **Paper import**: `doop import paper` mapping Paper's shader nodes to the attributes.
- **Scrubbing a parameter live**: number fields save on commit; only a colour being picked is
  previewed before it is saved.
- **Pointer-reactive shaders** and keyframed parameters in prototypes.
- **Shaders on snapshots**: allowing the shader scripts under an import's content policy, and its
  `<base>`.
- **One context budget across frames' still draws.** The per-frame stills (two at a time) do not
  count against the cross-frame budget, so a canvas loading many frames of shaders at once can pass
  Chrome's limit for a moment; a context lost that way is drawn again (`watchLoss`, also during a
  still's draw).

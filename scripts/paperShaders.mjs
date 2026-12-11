import { fileURLToPath } from 'node:url'

/* What the shader build (build-shaders.mjs) and the catalog generator (generate-shader-catalog.mjs) share about
   Paper Shaders (.context/specs/shaders.md). */

/** The thirty shaders, by their React component's name, in the order Paper Desktop's picker lists them. */
export const PAPER_SHADERS = [
  'PaperTexture',
  'FlutedGlass',
  'Water',
  'ImageDithering',
  'HalftoneDots',
  'HalftoneCmyk',
  'LensDistortion',
  'Heatmap',
  'LiquidMetal',
  'GemSmoke',
  'MeshGradient',
  'StaticMeshGradient',
  'StaticRadialGradient',
  'Dithering',
  'GrainGradient',
  'DotOrbit',
  'DotGrid',
  'Warp',
  'Spiral',
  'Swirl',
  'Waves',
  'NeuroNoise',
  'PerlinNoise',
  'SimplexNoise',
  'Voronoi',
  'PulsingBorder',
  'Metaballs',
  'ColorPanels',
  'SmokeRing',
  'GodRays',
]

/** `MeshGradient` → `mesh-gradient`: the id a frame names a shader by, and its script's file name. */
export function shaderId(component) {
  return component.replace(/[A-Z]/g, (letter, at) => (at ? '-' : '') + letter.toLowerCase())
}

/** `MeshGradient` → `meshGradientPresets`, the React package's export of its presets. */
export function presetsExport(component) {
  return component[0].toLowerCase() + component.slice(1) + 'Presets'
}

/* the package's exports name only its index, so it is found by its place in node_modules */
const reactPackage = fileURLToPath(new URL('../node_modules/@paper-design/shaders-react/', import.meta.url))

/* Paper's React wrappers turn a shader's parameters into the uniforms its ShaderMount takes. They are run here
   without React: `memo` is the function itself, `useState` its first value, effects never run, `useMemo` is the
   call, and `jsx` returns the props, so calling a wrapper returns { fragmentShader, uniforms, speed, frame,
   mipmaps } exactly as Paper's component would hand them on. The wrappers that prepare an image first
   (`suspendWhenProcessingImage`) throw the promise of it, which the loader awaits before calling again. */
const REACT = `
const memo = (fn) => fn
const forwardRef = (fn) => fn
const useState = (initial) => [typeof initial === 'function' ? initial() : initial, () => {}]
const useEffect = () => {}
const useLayoutEffect = () => {}
const useMemo = (make) => make()
const useCallback = (fn) => fn
const useRef = (current) => ({ current })
const React = { memo, forwardRef, useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef }
export default React
export { memo, forwardRef, useState, useEffect, useLayoutEffect, useMemo, useCallback, useRef }
`
const JSX = `
export const jsx = (_type, props) => props
export const jsxs = jsx
export const Fragment = 'Fragment'
`

/** The esbuild plugin that stands in for React, and for the React package's own mount, which only names it. */
export const reactStandIn = {
  name: 'paper-shaders-react-stand-in',
  setup(build) {
    build.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, (args) => ({
      path: args.path,
      namespace: 'react-stand-in',
    }))
    build.onResolve({ filter: /(^|\/)shader-mount\.js$/ }, (args) =>
      args.importer.startsWith(reactPackage) ? { path: 'mount', namespace: 'react-stand-in' } : undefined,
    )
    build.onLoad({ filter: /.*/, namespace: 'react-stand-in' }, (args) => ({
      contents:
        args.path === 'react' ? REACT : args.path === 'react/jsx-runtime' ? JSX : `export const ShaderMount = 'mount'`,
      loader: 'js',
    }))
  },
}

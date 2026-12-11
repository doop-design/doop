import type { Plugin } from 'esbuild'

/* the types of paperShaders.mjs, for the tests that read it */
export const PAPER_SHADERS: string[]
export function shaderId(component: string): string
export function presetsExport(component: string): string
export const reactStandIn: Plugin

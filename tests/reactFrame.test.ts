import { expect, it } from 'vitest'
import { buildReactFrame } from '../server/reactFrame.ts'
it('rejects unsupported imports and broken TSX before a frame can be written', async () => {
  await expect(buildReactFrame("import Widget from './Widget'; export default Widget", [])).rejects.toThrow(
    'Unsupported import',
  )
  await expect(buildReactFrame('export default () => <', [])).rejects.toThrow('App.tsx')
})

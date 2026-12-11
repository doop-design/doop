import { afterEach, expect, it } from 'vitest'
import { MOVING_FRAMES, mayMoveShaders, wantShaderMotion } from '../src/lib/shaderMotion'

const ids = Array.from({ length: MOVING_FRAMES + 3 }, (_, i) => `f${i}`)
const moving = () => ids.filter(mayMoveShaders)

afterEach(() => {
  for (const id of ids) wantShaderMotion(id, false)
})

it('lets the first frames move their shaders, and passes a turn on', () => {
  for (const id of ids) wantShaderMotion(id, true)
  expect(moving()).toEqual(ids.slice(0, MOVING_FRAMES))

  /* one stops holding a shader: the next in line moves */
  wantShaderMotion('f0', false)
  expect(moving()).toEqual(ids.slice(1, MOVING_FRAMES + 1))

  /* back again, it joins the end of the line rather than taking a moving frame's turn */
  wantShaderMotion('f0', true)
  expect(moving()).toEqual(ids.slice(1, MOVING_FRAMES + 1))
  wantShaderMotion('f1', false)
  expect(moving()).toEqual(ids.slice(2, MOVING_FRAMES + 2))
})

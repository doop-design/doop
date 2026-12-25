import { afterEach, describe, expect, it, vi } from 'vitest'
import { randomId } from '../src/lib/randomId'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('randomId', () => {
  it('makes a version 4 UUID where crypto.randomUUID is missing, as over plain HTTP', () => {
    const real = globalThis.crypto
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) })
    const ids = [randomId(), randomId()]
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(ids[0]).not.toBe(ids[1])
  })
})

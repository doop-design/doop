import { describe, expect, it } from 'vitest'
import { canvaDesignId } from '../server/canva/cli.ts'

describe('Canva design references', () => {
  it.each(['DAexample9-Z', 'https://www.canva.com/design/DAexample9-Z/other/edit?utm_medium=share'])(
    'extracts the ID from %s',
    (value) => expect(canvaDesignId(value)).toBe('DAexample9-Z'),
  )
  it.each([
    'https://www.canva.com.example.test/design/DAexample9-Z/edit',
    'https://www.canva.com@localhost/design/DAexample9-Z/edit',
    'https://example.test/path?design=DAexample9-Z',
    'https://www.canva.com:3777/design/DAexample9-Z/edit',
    'http://www.canva.com/design/DAexample9-Z/edit',
    '--profile=default',
  ])('does not fetch or forward an untrusted input %s', (value) => {
    expect(() => canvaDesignId(value)).toThrow('Enter a Canva design ID')
  })
})

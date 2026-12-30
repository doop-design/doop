import { expect, it } from 'vitest'
import { editNeedsReview } from '../server/agents/mcp/editReview.ts'

const page = (body: string) =>
  `<!doctype html><html><head><style>.lead { color: red }</style></head><body>${body}</body></html>`

it('does not ask for a review when only text or ordinary attribute values change', () => {
  expect(editNeedsReview(page('<h1>Launch</h1>'), page('<h1>Summer sale</h1>'))).toBe(false)
  expect(
    editNeedsReview(
      page('<a href="/old-slug" data-doop-id="abc123" placeholder="Your name">Go</a>'),
      page('<a href="/new-slug" data-doop-id="def456" placeholder="Full name">Go</a>'),
    ),
  ).toBe(false)
  expect(editNeedsReview(page('<input value="Ada Lovelace">'), page('<input value="Ada Byron">'))).toBe(false)
})

it('asks for a review when a rendering attribute not in an allowlist changes', () => {
  expect(
    editNeedsReview(
      page('<svg viewBox="0 0 100 100"><path d="M0 0 L10 10" stroke-dashoffset="0"></path></svg>'),
      page('<svg viewBox="0 0 100 100"><path d="M0 0 L10 10" stroke-dashoffset="5"></path></svg>'),
    ),
  ).toBe(true)
  expect(editNeedsReview(page('<input type="text" name="email">'), page('<input type="email" name="email">'))).toBe(
    true,
  )
  expect(
    editNeedsReview(page('<link rel="stylesheet" href="/a.css">'), page('<link rel="stylesheet" href="/b.css">')),
  ).toBe(true)
})

it('asks for review without parsing a frame above the synchronous size limit', () => {
  const large = page(`<p>${'a'.repeat(70 * 1024)}</p>`)
  expect(editNeedsReview(large, large.replace('a', 'b'))).toBe(true)
})

it('asks for a review for structural and style changes', () => {
  expect(editNeedsReview(page('<h1>Launch</h1>'), page('<section><h1>Launch</h1></section>'))).toBe(true)
  expect(editNeedsReview(page('<h1 class="a">Launch</h1>'), page('<h1 class="b">Launch</h1>'))).toBe(true)
  expect(editNeedsReview(page('<h1 style="color:red">Launch</h1>'), page('<h1 style="color:blue">Launch</h1>'))).toBe(
    true,
  )
  expect(
    editNeedsReview(page('<h1 data-doop-theme="dark">Launch</h1>'), page('<h1 data-doop-theme="light">Launch</h1>')),
  ).toBe(true)
  expect(editNeedsReview(page('<h1>Launch</h1>'), page('<h1 hidden>Launch</h1>'))).toBe(true)
  expect(
    editNeedsReview(
      `<!doctype html><style>.lead { color: red }</style><p class="lead">Hi</p>`,
      `<!doctype html><style>.lead { color: blue }</style><p class="lead">Hi</p>`,
    ),
  ).toBe(true)
  expect(editNeedsReview(page('<h1>Launch</h1>'), page('<h1>Launch</h1><p>More</p>'))).toBe(true)
})

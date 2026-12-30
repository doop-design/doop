import { describe, expect, it } from 'vitest'
import { editReach } from '../shared/frameEditReach.ts'

describe('editReach', () => {
  it.each([
    ['Jane Doe', 'Alex Rivera'],
    ['jane@example.com', 'alex@example.com'],
    ['value="Jane"', 'value="Alex"'],
    ['placeholder="Search projects"', 'placeholder="Find a project"'],
    ['alt="Team photo"', 'alt="The team in the loft"'],
    ['$1,200', '$1,450'],
    ['Made by Jane', 'Made by Alex'],
    ['href="/old-slug"', 'href="/new-slug"'],
    /* prose that merely starts with a CSS property name is still prose */
    ['Top stories', 'Latest stories'],
    ['Our content team', 'Our editorial team'],
    ['The right choice', 'The correct choice'],
  ])('%s → %s is a text edit', (find, replace) => {
    expect(editReach(find, replace)).toBe('text')
  })

  it.each([
    ['<h1>', '<h2>'],
    ['</div>', '</section>'],
    ['<span>x</span>', '<strong>x</strong>'],
    ['class="card"', 'class="card card--wide"'],
    ['style="color: red"', 'style="color: blue"'],
    ['color: #ff0000;', 'color: #0000ff;'],
    ['padding: 4px;', 'padding: 12px;'],
    ['margin-inline-start: 0;', 'margin-inline-start: 8px;'],
    ['@media (min-width: 768px) {', '@media (min-width: 1024px) {'],
    ['background: var(--paper);', 'background: var(--ink);'],
    ['content: "—";', 'content: "";'],
    ['display: flex;', 'display: grid;'],
    ['top: 0;', 'top: 8px;'],
  ])('%s → %s is a visual edit', (find, replace) => {
    expect(editReach(find, replace)).toBe('visual')
  })

  it('looks at both sides, so a text-only find that becomes markup is visual', () => {
    expect(editReach('Jane', '<strong>Jane</strong>')).toBe('visual')
    expect(editReach('<strong>Jane</strong>', 'Jane')).toBe('visual')
  })

  it('an empty side is not a signal on its own', () => {
    expect(editReach('Jane', '')).toBe('text')
  })

  it('reads a bare value by where it sits in the document', () => {
    const styled = '<style>.price { color:#111 }</style><p>Jane</p>'
    const inline = '<p style="color:#111">Jane</p>'
    /* the same string is a colour inside CSS and a name inside text */
    expect(editReach('#111', '#c00', styled)).toBe('visual')
    expect(editReach('#111', '#c00', inline)).toBe('visual')
    expect(editReach('Jane', 'Alex', styled)).toBe('text')
    expect(editReach('Jane', 'Alex', inline)).toBe('text')
  })

  it('does not mistake a document value for CSS when it is outside both', () => {
    const html = '<p>Order #111</p><div style="color: red">x</div>'
    expect(editReach('#111', '#112', html)).toBe('text')
  })

  it('looks at where a bare value sits inside a visual attribute', () => {
    /* a unique filename or class token outside CSS still changes the design */
    const img = '<img src="hero.png" alt="Hero" width="600" />'
    expect(editReach('hero.png', 'hero-2.png', img)).toBe('visual')
    const cls = '<div class="hero card">x</div>'
    expect(editReach('hero', 'hero-wide', cls)).toBe('visual')
    /* `alt` and a paragraph are copy even inside the same tag */
    expect(editReach('Hero', 'Team', img)).toBe('text')
  })

  it('falls back to the strings when the match cannot be placed', () => {
    /* a find that no longer matches verbatim still classifies by content */
    expect(editReach('Jane', 'Alex', '<p>Jane&nbsp;Doe</p>')).toBe('text')
    expect(editReach('color:#111', 'color:#c00', '<p>nothing like it</p>')).toBe('visual')
  })
})

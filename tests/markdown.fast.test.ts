import { describe, expect, it } from 'vitest'
import { parseInline, parseMarkdown } from '../src/lib/markdown'

/* Agents answer in the Agents tab chat with light markdown; it renders, it never runs as HTML. */
describe('parseMarkdown', () => {
  it('turns a bullet list with bold labels and inline code into a list', () => {
    const blocks = parseMarkdown(
      "Here's the new set:\n\n- **Kevin:** on `final_v3`.\n- **Calendar:** a review\n  continued here",
    )
    expect(blocks).toEqual([
      { kind: 'paragraph', lines: [[{ kind: 'text', text: "Here's the new set:" }]] },
      {
        kind: 'list',
        ordered: false,
        start: 1,
        items: [
          [
            { kind: 'strong', children: [{ kind: 'text', text: 'Kevin:' }] },
            { kind: 'text', text: ' on ' },
            { kind: 'code', text: 'final_v3' },
            { kind: 'text', text: '.' },
          ],
          [
            { kind: 'strong', children: [{ kind: 'text', text: 'Calendar:' }] },
            { kind: 'text', text: ' a review' },
            { kind: 'text', text: ' ' },
            { kind: 'text', text: 'continued here' },
          ],
        ],
      },
    ])
  })

  it('keeps numbered lists, headings, fenced code and line breaks', () => {
    const blocks = parseMarkdown('## Done\n3. one\n4. two\n\n```\n<div>\n```\nline a\nline b')
    expect(blocks.map((b) => b.kind)).toEqual(['heading', 'list', 'code', 'paragraph'])
    expect(blocks[1]).toMatchObject({ ordered: true, start: 3 })
    expect(blocks[2]).toEqual({ kind: 'code', text: '<div>' })
    expect(blocks[3]).toMatchObject({ lines: [[{ text: 'line a' }], [{ text: 'line b' }]] })
  })
})

describe('parseMarkdown fences', () => {
  it('leaves a fence that never closes as text, so a cut-short reply keeps its shape', () => {
    const blocks = parseMarkdown('```html\n<div>\n\n- still a list')
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'list'])
  })
})

describe('parseInline', () => {
  it('keeps dunder names as written', () => {
    expect(parseInline('edit __init__.py and __main__')).toEqual([
      { kind: 'text', text: 'edit __init__.py and __main__' },
    ])
  })

  it('reads bold italic and bold inside italics', () => {
    expect(parseInline('a ***b*** c')).toEqual([
      { kind: 'text', text: 'a ' },
      { kind: 'strong', children: [{ kind: 'em', children: [{ kind: 'text', text: 'b' }] }] },
      { kind: 'text', text: ' c' },
    ])
    expect(parseInline('*foo **bar** baz*')).toEqual([
      {
        kind: 'em',
        children: [
          { kind: 'text', text: 'foo ' },
          { kind: 'strong', children: [{ kind: 'text', text: 'bar' }] },
          { kind: 'text', text: ' baz' },
        ],
      },
    ])
  })

  it('keeps parentheses inside a link target', () => {
    expect(parseInline('[w](https://en.wikipedia.org/wiki/Foo_(bar)).')).toEqual([
      { kind: 'link', href: 'https://en.wikipedia.org/wiki/Foo_(bar)', children: [{ kind: 'text', text: 'w' }] },
      { kind: 'text', text: '.' },
    ])
  })

  it('leaves snake_case, lone stars and unsafe links as text', () => {
    expect(parseInline('a_b_c 2 * 3')).toEqual([{ kind: 'text', text: 'a_b_c 2 * 3' }])
    expect(parseInline('[x](javascript:alert(1))')).toEqual([{ kind: 'text', text: '[x](javascript:alert(1))' }])
  })

  it('reads italics and http links', () => {
    expect(parseInline('*so* [doop](https://doop.design)')).toEqual([
      { kind: 'em', children: [{ kind: 'text', text: 'so' }] },
      { kind: 'text', text: ' ' },
      { kind: 'link', href: 'https://doop.design', children: [{ kind: 'text', text: 'doop' }] },
    ])
  })

  it('allows safe root-relative Doop links and rejects protocol-relative or unsafe schemes', () => {
    expect(parseInline('See [home](/c/HRIX0Kbwtm?page=WzhCffQIT4) and [el](/c/abc?frame=f1&element=e1).')).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'link', href: '/c/HRIX0Kbwtm?page=WzhCffQIT4', children: [{ kind: 'text', text: 'home' }] },
      { kind: 'text', text: ' and ' },
      { kind: 'link', href: '/c/abc?frame=f1&element=e1', children: [{ kind: 'text', text: 'el' }] },
      { kind: 'text', text: '.' },
    ])
    expect(parseInline('[prefs](/settings)')).toEqual([
      { kind: 'link', href: '/settings', children: [{ kind: 'text', text: 'prefs' }] },
    ])
    expect(parseInline('[a](//evil.com/x)')).toEqual([{ kind: 'text', text: '[a](//evil.com/x)' }])
    expect(parseInline('[b](/\\evil.com)')).toEqual([{ kind: 'text', text: '[b](/\\evil.com)' }])
    expect(parseInline('[c](data:text/html,hi)')).toEqual([{ kind: 'text', text: '[c](data:text/html,hi)' }])
  })

  it('reads bare URL autolinks and angle-bracket autolinks with trailing punctuation trimmed', () => {
    expect(parseInline('Visit https://doop.design/docs, or (https://en.wikipedia.org/wiki/Foo_(bar)).')).toEqual([
      { kind: 'text', text: 'Visit ' },
      {
        kind: 'link',
        href: 'https://doop.design/docs',
        children: [{ kind: 'text', text: 'https://doop.design/docs' }],
      },
      { kind: 'text', text: ', or (' },
      {
        kind: 'link',
        href: 'https://en.wikipedia.org/wiki/Foo_(bar)',
        children: [{ kind: 'text', text: 'https://en.wikipedia.org/wiki/Foo_(bar)' }],
      },
      { kind: 'text', text: ').' },
    ])
    expect(parseInline('Read <https://doop.design> now')).toEqual([
      { kind: 'text', text: 'Read ' },
      { kind: 'link', href: 'https://doop.design', children: [{ kind: 'text', text: 'https://doop.design' }] },
      { kind: 'text', text: ' now' },
    ])
  })

  it('does not create nested links or autolinks inside explicit link labels', () => {
    expect(parseInline('[https://example.com/old](https://example.com/new)')).toEqual([
      {
        kind: 'link',
        href: 'https://example.com/new',
        children: [{ kind: 'text', text: 'https://example.com/old' }],
      },
    ])
    expect(parseInline('[*https://example.com/old*](https://example.com/new)')).toEqual([
      {
        kind: 'link',
        href: 'https://example.com/new',
        children: [{ kind: 'em', children: [{ kind: 'text', text: 'https://example.com/old' }] }],
      },
    ])
    expect(parseInline('[<https://example.com/old>](https://example.com/new)')).toEqual([
      {
        kind: 'link',
        href: 'https://example.com/new',
        children: [{ kind: 'text', text: '<https://example.com/old>' }],
      },
    ])
  })

  it('reads strikethrough spans and skips inline code', () => {
    expect(parseInline('Keep ~~old `~~` text~~ new')).toEqual([
      { kind: 'text', text: 'Keep ' },
      {
        kind: 'del',
        children: [
          { kind: 'text', text: 'old ' },
          { kind: 'code', text: '~~' },
          { kind: 'text', text: ' text' },
        ],
      },
      { kind: 'text', text: ' new' },
    ])
  })

  it('stops table rows before bullet or numbered lists containing pipes', () => {
    expect(parseMarkdown('| A | B |\n| --- | --- |\n- Keep | this')).toEqual([
      {
        kind: 'table',
        alignments: ['left', 'left'],
        headers: [[{ kind: 'text', text: 'A' }], [{ kind: 'text', text: 'B' }]],
        rows: [],
      },
      { kind: 'list', ordered: false, start: 1, items: [[{ kind: 'text', text: 'Keep | this' }]] },
    ])
    expect(parseMarkdown('| Col |\n| --- |\n1. Keep | this')).toEqual([
      {
        kind: 'table',
        alignments: ['left'],
        headers: [[{ kind: 'text', text: 'Col' }]],
        rows: [],
      },
      { kind: 'list', ordered: true, start: 1, items: [[{ kind: 'text', text: 'Keep | this' }]] },
    ])
  })
})

describe('parseMarkdown extended blocks', () => {
  it('parses horizontal rules before bullets', () => {
    for (const rule of ['---', '***', '___', '- - -']) {
      expect(parseMarkdown(rule)).toEqual([{ kind: 'hr' }])
    }
  })

  it('parses blockquotes with nested paragraphs and lists', () => {
    const blocks = parseMarkdown('> First line\n>\n> - Item one\n> - Item two')
    expect(blocks).toEqual([
      {
        kind: 'blockquote',
        blocks: [
          { kind: 'paragraph', lines: [[{ kind: 'text', text: 'First line' }]] },
          {
            kind: 'list',
            ordered: false,
            start: 1,
            items: [[{ kind: 'text', text: 'Item one' }], [{ kind: 'text', text: 'Item two' }]],
          },
        ],
      },
    ])
  })

  it('parses GFM tables with alignments, pipes inside inline code, and links', () => {
    const blocks = parseMarkdown(
      '| Name | Value | Notes |\n| :--- | :---: | ---: |\n| `a | b` | [page](/c/x?page=y) | ok |\n| short | |',
    )
    expect(blocks).toEqual([
      {
        kind: 'table',
        alignments: ['left', 'center', 'right'],
        headers: [
          [{ kind: 'text', text: 'Name' }],
          [{ kind: 'text', text: 'Value' }],
          [{ kind: 'text', text: 'Notes' }],
        ],
        rows: [
          [
            [{ kind: 'code', text: 'a | b' }],
            [{ kind: 'link', href: '/c/x?page=y', children: [{ kind: 'text', text: 'page' }] }],
            [{ kind: 'text', text: 'ok' }],
          ],
          [[{ kind: 'text', text: 'short' }], [], []],
        ],
      },
    ])
  })

  it('stops table rows before bullet or numbered lists containing pipes', () => {
    expect(parseMarkdown('| A | B |\n| --- | --- |\n- Keep | this')).toEqual([
      {
        kind: 'table',
        alignments: ['left', 'left'],
        headers: [[{ kind: 'text', text: 'A' }], [{ kind: 'text', text: 'B' }]],
        rows: [],
      },
      { kind: 'list', ordered: false, start: 1, items: [[{ kind: 'text', text: 'Keep | this' }]] },
    ])
    expect(parseMarkdown('| Col |\n| --- |\n1. Keep | this')).toEqual([
      {
        kind: 'table',
        alignments: ['left'],
        headers: [[{ kind: 'text', text: 'Col' }]],
        rows: [],
      },
      { kind: 'list', ordered: true, start: 1, items: [[{ kind: 'text', text: 'Keep | this' }]] },
    ])
  })
})

import { describe, expect, it } from 'vitest'
import { importFigmaJson, type FigmaNode } from '../src/lib/figmaImport'

describe('importFigmaJson', () => {
  it('converts auto-layout frames, fills, gradients, strokes, radii, shadows, and text styles', () => {
    const tree: FigmaNode = {
      type: 'FRAME',
      name: 'Hero Card',
      width: 400,
      height: 240,
      layoutMode: 'VERTICAL',
      primaryAxisAlignItems: 'SPACE_BETWEEN',
      counterAxisAlignItems: 'CENTER',
      itemSpacing: 16,
      paddingTop: 24,
      paddingRight: 20,
      paddingBottom: 24,
      paddingLeft: 20,
      clipsContent: true,
      topLeftRadius: 16,
      topRightRadius: 16,
      bottomRightRadius: 8,
      bottomLeftRadius: 8,
      opacity: 0.95,
      fills: [
        {
          type: 'GRADIENT_LINEAR',
          gradientHandlePositions: [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
          ],
          gradientStops: [
            { position: 0, color: { r: 1, g: 1, b: 1, a: 1 } },
            { position: 1, color: { r: 0.9, g: 0.95, b: 1, a: 0.8 } },
          ],
        },
      ],
      strokes: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 0.1 }],
      strokeWeight: 1,
      effects: [
        {
          type: 'DROP_SHADOW',
          visible: true,
          color: { r: 0, g: 0, b: 0, a: 0.2 },
          offset: { x: 0, y: 8 },
          radius: 24,
          spread: -4,
        },
      ],
      children: [
        {
          type: 'TEXT',
          name: 'Heading',
          characters: 'Hello\nWorld',
          layoutSizingHorizontal: 'FILL',
          layoutSizingVertical: 'HUG',
          fills: [{ type: 'SOLID', color: { r: 0.067, g: 0.067, b: 0.067 } }],
          fontName: { family: 'Inter', style: 'SemiBold' },
          fontSize: 24,
          lineHeight: { value: 125, unit: 'PERCENT' },
          letterSpacing: { value: -2, unit: 'PERCENT' },
          textAlignHorizontal: 'CENTER',
          textAutoResize: 'HEIGHT',
        },
        {
          type: 'RECTANGLE',
          name: 'Divider',
          visible: false,
          width: 100,
          height: 2,
        },
      ],
    }

    const html = importFigmaJson(tree)
    expect(html).toContain('<!doctype html>')
    expect(html).toContain('<title>Hero Card</title>')
    expect(html).toContain('display: flex')
    expect(html).toContain('flex-direction: column')
    expect(html).toContain('justify-content: space-between')
    expect(html).toContain('align-items: center')
    expect(html).toContain('gap: 16px')
    expect(html).toContain('padding: 24px 20px')
    expect(html).toContain('border-radius: 16px 16px 8px 8px')
    expect(html).toContain('linear-gradient(90deg, #ffffff 0%, rgba(230, 242, 255, 0.8) 100%)')
    expect(html).toContain('border: 1px solid rgba(0, 0, 0, 0.1)')
    expect(html).toContain('box-shadow: 0 8px 24px -4px rgba(0, 0, 0, 0.2)')
    expect(html).toContain('opacity: 0.95')
    expect(html).toContain('overflow: hidden')
    expect(html).toContain('font-weight: 600')
    expect(html).toContain('line-height: 1.25')
    expect(html).toContain('letter-spacing: -0.02em')
    expect(html).toContain('text-align: center')
    expect(html).toContain('Hello<br />World')
    expect(html).not.toContain('Divider')
  })

  it('positions children absolutely in non-auto-layout frames and supports REST API text style & instances', () => {
    const tree: FigmaNode = {
      type: 'SECTION',
      name: 'Board',
      absoluteBoundingBox: { x: 100, y: 200, width: 320, height: 180 },
      children: [
        {
          type: 'INSTANCE',
          name: 'CTA',
          componentId: '12:34',
          absoluteBoundingBox: { x: 120, y: 230, width: 120, height: 40 },
          cornerRadius: 8,
          fills: [{ type: 'SOLID', color: { r: 0, g: 0.467, b: 0.827 } }],
          children: [
            {
              type: 'TEXT',
              name: 'Label',
              characters: 'Click me',
              absoluteBoundingBox: { x: 140, y: 240, width: 80, height: 20 },
              fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }],
              style: {
                fontFamily: 'Inter',
                fontWeight: 500,
                fontSize: 14,
                lineHeightPx: 20,
                textAlignHorizontal: 'CENTER',
              },
            },
          ],
        },
      ],
    }

    const html = importFigmaJson(tree, { fullDocument: false })
    expect(html.startsWith('<div')).toBe(true)
    expect(html).toContain('position: relative')
    expect(html).toContain('data-figma-component="12:34"')
    expect(html).toContain('left: 20px')
    expect(html).toContain('top: 30px')
    expect(html).toContain('line-height: 20px')
    expect(html).toContain('font-weight: 500')
    expect(html).toContain('Click me')
  })

  it('renders inline SVG for VECTOR, LINE, and ELLIPSE with vector geometry, and CSS circle for plain ELLIPSE', () => {
    const tree: FigmaNode = {
      type: 'FRAME',
      name: 'Shapes',
      layoutMode: 'HORIZONTAL',
      itemSpacing: 8,
      children: [
        {
          type: 'VECTOR',
          name: 'Arrow',
          width: 24,
          height: 24,
          fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }],
          vectorPaths: [{ data: 'M4 12 L20 12', windingRule: 'EVENODD' }],
        },
        {
          type: 'LINE',
          name: 'Rule',
          width: 80,
          height: 0,
          strokes: [{ type: 'SOLID', color: { r: 0.5, g: 0.5, b: 0.5 } }],
          strokeWeight: 2,
        },
        {
          type: 'ELLIPSE',
          name: 'Avatar',
          width: 32,
          height: 32,
          fills: [{ type: 'SOLID', color: { r: 0.2, g: 0.6, b: 1 } }],
        },
        {
          type: 'ELLIPSE',
          name: 'Ring',
          width: 20,
          height: 20,
          fillGeometry: [{ path: 'M10 0 A10 10 0 1 0 10 20', windingRule: 'NONZERO' }],
          fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 } }],
        },
      ],
    }

    const html = importFigmaJson(tree, { fullDocument: false })
    expect(html).toContain('<svg viewBox="0 0 24 24" width="24" height="24"')
    expect(html).toContain('<path d="M4 12 L20 12" fill="#000000" fill-rule="evenodd" />')
    expect(html).toContain('<line x1="0" y1="1" x2="80" y2="1" stroke="#808080" stroke-width="2" />')
    expect(html).toContain('data-doop-name="Avatar"')
    expect(html).toContain('border-radius: 50%')
    expect(html).toContain('<path d="M10 0 A10 10 0 1 0 10 20" fill="#ff0000" />')
  })

  it('escapes HTML, attribute quotes, and sanitizes fontFamily against XSS payloads', () => {
    const xss: FigmaNode = {
      type: 'FRAME',
      name: '"><script>alert(1)</script>',
      children: [
        {
          type: 'TEXT',
          name: 'Text',
          characters: '<img src=x onerror="alert(2)"> & "quoted"',
          fontName: { family: 'Inter" onmouseover="alert(3);' },
          fontSize: 16,
        },
      ],
    }

    const html = importFigmaJson(xss)
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('onmouseover="alert(3)')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(2)&quot;&gt; &amp; &quot;quoted&quot;')
  })

  it('keeps fill layer types paired after skipping unsupported paints in mixed fills', () => {
    const node: FigmaNode = {
      type: 'RECTANGLE',
      name: 'Banner',
      width: 300,
      height: 100,
      fills: [
        { type: 'SOLID', color: { r: 1, g: 0, b: 0 } },
        {
          type: 'GRADIENT_LINEAR',
          gradientHandlePositions: [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
          ],
          gradientStops: [
            { position: 0, color: { r: 0, g: 0, b: 1 } },
            { position: 1, color: { r: 0, g: 1, b: 0 } },
          ],
        },
        { type: 'IMAGE' },
      ],
    }

    const html = importFigmaJson(node, { fullDocument: false })
    expect(html).toContain(
      'background: linear-gradient(90deg, #0000ff 0%, #00ff00 100%), linear-gradient(#ff0000, #ff0000)',
    )
    expect(html).not.toContain('linear-gradient(linear-gradient(')

    const imageOverSolid: FigmaNode = {
      type: 'RECTANGLE',
      width: 100,
      height: 100,
      fills: [{ type: 'SOLID', color: { r: 0, g: 0.5, b: 1 } }, { type: 'IMAGE' }],
    }
    expect(importFigmaJson(imageOverSolid, { fullDocument: false })).toContain('background-color: #0080ff')
  })

  it('emits flex-shrink: 0 for fixed children along the flex parent main axis', () => {
    const row: FigmaNode = {
      type: 'FRAME',
      name: 'Row',
      layoutMode: 'HORIZONTAL',
      children: [
        { type: 'RECTANGLE', name: 'FixedIcon', width: 24, height: 24, layoutSizingHorizontal: 'FIXED' },
        { type: 'RECTANGLE', name: 'FillBox', width: 100, height: 24, layoutSizingHorizontal: 'FILL' },
      ],
    }
    const rowHtml = importFigmaJson(row, { fullDocument: false })
    expect(rowHtml).toMatch(/data-doop-name="FixedIcon"[^>]*flex-shrink: 0/)
    expect(rowHtml).not.toMatch(/data-doop-name="FillBox"[^>]*flex-shrink: 0/)

    const col: FigmaNode = {
      type: 'FRAME',
      name: 'Col',
      layoutMode: 'VERTICAL',
      children: [
        { type: 'RECTANGLE', name: 'Header', width: 200, height: 48, layoutSizingVertical: 'FIXED' },
        { type: 'RECTANGLE', name: 'Body', width: 200, height: 100, layoutSizingVertical: 'FILL' },
      ],
    }
    const colHtml = importFigmaJson(col, { fullDocument: false })
    expect(colHtml).toMatch(/data-doop-name="Header"[^>]*flex-shrink: 0/)
    expect(colHtml).not.toMatch(/data-doop-name="Body"[^>]*flex-shrink: 0/)
  })

  it('honors layoutPositioning ABSOLUTE inside auto-layout frames', () => {
    const card: FigmaNode = {
      type: 'FRAME',
      name: 'Card',
      layoutMode: 'VERTICAL',
      absoluteBoundingBox: { x: 100, y: 200, width: 320, height: 180 },
      children: [
        {
          type: 'TEXT',
          name: 'Title',
          characters: 'Hello',
          absoluteBoundingBox: { x: 116, y: 216, width: 100, height: 24 },
        },
        {
          type: 'RECTANGLE',
          name: 'Badge',
          layoutPositioning: 'ABSOLUTE',
          layoutSizingHorizontal: 'FIXED',
          absoluteBoundingBox: { x: 380, y: 208, width: 32, height: 16 },
          fills: [{ type: 'SOLID', color: { r: 1, g: 0.2, b: 0.2 } }],
        },
      ],
    }

    const html = importFigmaJson(card, { fullDocument: false })
    expect(html).toMatch(/data-doop-name="Card"[^>]*position: relative/)
    expect(html).toMatch(/data-doop-name="Badge"[^>]*position: absolute; left: 280px; top: 8px/)
    expect(html).not.toMatch(/data-doop-name="Title"[^>]*position: absolute/)
  })

  it('emits unique SVG gradient defs for GRADIENT_LINEAR and GRADIENT_RADIAL vector fills', () => {
    const group: FigmaNode = {
      type: 'FRAME',
      name: 'Icons',
      layoutMode: 'HORIZONTAL',
      children: [
        {
          type: 'VECTOR',
          name: 'LinearIcon',
          width: 24,
          height: 24,
          vectorPaths: [{ data: 'M0 0 L24 24' }],
          fills: [
            {
              type: 'GRADIENT_LINEAR',
              gradientHandlePositions: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
              ],
              gradientStops: [
                { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                { position: 1, color: { r: 0, g: 0, b: 1, a: 0.5 } },
              ],
            },
          ],
        },
        {
          type: 'ELLIPSE',
          name: 'RadialIcon',
          width: 24,
          height: 24,
          fillGeometry: [{ path: 'M12 0 A12 12 0 1 0 12 24' }],
          fills: [
            {
              type: 'GRADIENT_RADIAL',
              gradientHandlePositions: [
                { x: 0.5, y: 0.5 },
                { x: 1, y: 0.5 },
              ],
              gradientStops: [
                { position: 0, color: { r: 1, g: 1, b: 1 } },
                { position: 1, color: { r: 0, g: 0, b: 0 } },
              ],
            },
          ],
        },
      ],
    }

    const html = importFigmaJson(group, { fullDocument: false })
    expect(html).toContain('<defs><linearGradient id="figma-grad-1" x1="0" y1="0" x2="1" y2="1">')
    expect(html).toContain('<stop offset="0%" stop-color="#ff0000" />')
    expect(html).toContain('<stop offset="100%" stop-color="#0000ff" stop-opacity="0.5" />')
    expect(html).toContain('fill="url(#figma-grad-1)"')
    expect(html).toContain('<defs><radialGradient id="figma-grad-2" cx="0.5" cy="0.5" r="0.5">')
    expect(html).toContain('fill="url(#figma-grad-2)"')
  })

  it('applies DROP_SHADOW and LAYER_BLUR effects to VECTOR, LINE, and geometry ELLIPSE SVGs', () => {
    const effects = [
      {
        type: 'DROP_SHADOW' as const,
        color: { r: 0, g: 0, b: 0, a: 0.25 },
        offset: { x: 0, y: 4 },
        radius: 8,
      },
      { type: 'LAYER_BLUR' as const, radius: 2 },
    ]
    const frame: FigmaNode = {
      type: 'FRAME',
      layoutMode: 'HORIZONTAL',
      children: [
        { type: 'VECTOR', name: 'Vec', width: 20, height: 20, vectorPaths: [{ data: 'M0 0 L20 20' }], effects },
        { type: 'LINE', name: 'Ln', width: 20, height: 0, strokeWeight: 2, effects },
        {
          type: 'ELLIPSE',
          name: 'Ell',
          width: 20,
          height: 20,
          fillGeometry: [{ path: 'M10 0 A10 10 0 1 0 10 20' }],
          effects,
        },
      ],
    }

    const html = importFigmaJson(frame, { fullDocument: false })
    for (const name of ['Vec', 'Ln', 'Ell']) {
      expect(html).toMatch(
        new RegExp(
          `data-doop-name="${name}"[^>]*filter: drop-shadow\\(0 4px 8px rgba\\(0, 0, 0, 0\\.25\\)\\) blur\\(2px\\)`,
        ),
      )
    }
  })
})

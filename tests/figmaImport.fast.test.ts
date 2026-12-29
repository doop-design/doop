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
})

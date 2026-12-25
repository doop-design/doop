import { extensions } from '../../extensions.ts'
import { env } from '../../env.ts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { TOOL_SHAPES } from '../../agentToolShapes.ts'
import {
  MAX_PDF_FRAMES,
  PDF_UNAVAILABLE_MESSAGE,
  pdfFileName,
  pdfRendererAvailable,
  renderFramesPdf,
  selectPdfFrames,
  takePdfExportSlot,
} from '../../pdfExport.ts'
import {
  PRINT_UNAVAILABLE_MESSAGE,
  parsePrintOptions,
  printExportAvailable,
  renderPrintPdf,
  type PrintOptions,
} from '../../printExport.ts'
import { DEFAULT_BLEED_MM, MAX_BLEED_MM } from '../../../shared/printSizes.ts'
import { layerExport } from '../../layerExport.ts'
import {
  DEFAULT_EXPORT_SCALE,
  MAX_EXPORT_SCALE,
  MIN_EXPORT_SCALE,
  exportPixelSize,
  fitExportScale,
  fullFrameRenderScale,
  parseExportScale,
} from '../../../shared/exportScale.ts'
import type { Frame } from '../../../shared/types.ts'
import { text, err } from '../responses.ts'
import type { ToolContext } from '../context.ts'

/** A PDF returned inline as base64; beyond this, export fewer frames. */
const MAX_MCP_PDF_BYTES = 15_000_000

export function registerExportTools(server: McpServer, ctx: ToolContext): void {
  const { owner, ownerId, canvasFor, frameFor, noFrame } = ctx

  /* export_frame's PDF: the file travels inside the tool result, not as a
     public URL, so it stays behind the same canvas gate as the frames */
  const exportPdf = async (first: Frame, more: string[]) => {
    const canvas = await canvasFor(first.canvasId, 'view')
    if (!canvas) return noFrame(first.id)
    const selection = selectPdfFrames(canvas, { frameIds: [first.id, ...more] })
    if (!selection.ok) return err(selection.error)
    if (!pdfRendererAvailable()) return err(PDF_UNAVAILABLE_MESSAGE)
    if (!takePdfExportSlot(ownerId ?? `mcp:${owner ?? 'anonymous'}`))
      return err('PDF export rate limit — wait a minute before exporting again')
    try {
      const pdf = await renderFramesPdf(selection.frames)
      if (pdf.length > MAX_MCP_PDF_BYTES) return err('The PDF is too large to return — export fewer frames at once')
      const fileName = pdfFileName(canvas, selection.frames)
      return {
        content: [
          {
            type: 'resource' as const,
            resource: {
              uri: `doop://canvas/${canvas.id}/${encodeURIComponent(fileName)}`,
              mimeType: 'application/pdf',
              blob: pdf.toString('base64'),
            },
          },
          {
            type: 'text' as const,
            text: JSON.stringify({
              file_name: fileName,
              bytes: pdf.length,
              pages: selection.frames.length,
              note: 'The PDF is the embedded application/pdf resource (base64). Save it to disk as the file name above; each page is one frame at its own size, text stays selectable.',
            }),
          },
        ],
      }
    } catch (e) {
      return err(`PDF export failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  /* export_frame's print PDF (printExport.ts): PDF/X in CMYK with bleed and crop marks, preflight in the text */
  const exportPrintPdf = async (first: Frame, more: string[], options: PrintOptions) => {
    const canvas = await canvasFor(first.canvasId, 'view')
    if (!canvas) return noFrame(first.id)
    const selection = selectPdfFrames(canvas, { frameIds: [first.id, ...more] })
    if (!selection.ok) return err(selection.error)
    if (!printExportAvailable()) return err(PRINT_UNAVAILABLE_MESSAGE)
    if (!takePdfExportSlot(ownerId ?? `mcp:${owner ?? 'anonymous'}`))
      return err('PDF export rate limit — wait a minute before exporting again')
    try {
      const fileName = pdfFileName(canvas, selection.frames).replace(/\.pdf$/, '-print.pdf')
      const result = await renderPrintPdf(selection.frames, options, fileName.replace(/\.pdf$/, ''))
      if (result.pdf.length > MAX_MCP_PDF_BYTES)
        return err('The PDF is too large to return — export fewer frames at once')
      return {
        content: [
          {
            type: 'resource' as const,
            resource: {
              uri: `doop://canvas/${canvas.id}/${encodeURIComponent(fileName)}`,
              mimeType: 'application/pdf',
              blob: result.pdf.toString('base64'),
            },
          },
          {
            type: 'text' as const,
            text: JSON.stringify({
              file_name: fileName,
              bytes: result.pdf.length,
              pages: selection.frames.length,
              pdfx: options.pdfx === 'x4' ? 'PDF/X-4' : 'PDF/X-1a',
              profile: result.profile,
              bleed_mm: options.bleedMm,
              crop_marks: options.cropMarks,
              preflight: result.warnings.map((w) => `${w.frameName}: ${w.message}`),
              note: 'Print-ready CMYK PDF: mapped solid colors carry their exact inks. Remaining colors are converted through the print profile. Fix what preflight lists before your human sends it to print.',
            }),
          },
        ],
      }
    } catch (e) {
      return err(`Print PDF export failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const downloads = extensions.flatMap(({ publicFrameExport }) => publicFrameExport ?? [])
  const formats = downloads.map(({ format }) => format)
  const descriptions = downloads.map(({ description }) => description)
  server.registerTool(
    'export_frame',
    {
      title: `Export frame as ${['image', ...formats.map((f) => f.toUpperCase())].join(', ')} or PDF`,
      description: [
        'Export the frame as it is now. PNG and JPG come back as public URLs at scale.',
        ...descriptions,
        'PDF is a vector resource (frame_ids for one multi-page file), print-pdf a CMYK PDF/X with bleed and crop marks.',
      ].join(' '),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        frame_id: z.string(),
        format: z
          .enum(['png', 'jpg', ...formats, 'pdf', 'print-pdf'])
          .optional()
          .describe('default png'),
        quality: z.number().min(1).max(100).optional().describe('jpg only, default 90'),
        scale: z
          .number()
          .min(MIN_EXPORT_SCALE)
          .max(MAX_EXPORT_SCALE)
          .optional()
          .describe(`png/jpg scale, default ${DEFAULT_EXPORT_SCALE}`),
        frame_ids: z
          .array(z.string())
          .max(MAX_PDF_FRAMES)
          .optional()
          .describe(`pdf/print-pdf extra frame ids (max ${MAX_PDF_FRAMES})`),
        bleed_mm: z
          .number()
          .min(0)
          .max(MAX_BLEED_MM)
          .optional()
          .describe(`print-pdf bleed mm, default ${DEFAULT_BLEED_MM}`),
        crop_marks: z.boolean().optional().describe('print-pdf crop marks, default true'),
        pdfx: z.enum(['x4', 'x1a']).optional().describe('print-pdf standard, default x4'),
        profile: z.string().optional().describe('print-pdf CMYK profile id'),
        print_colors: z
          .array(
            z.object({
              hex: z.string(),
              cmyk: z.object({ c: z.number(), m: z.number(), y: z.number(), k: z.number() }),
            }),
          )
          .max(300)
          .optional()
          .describe('print-pdf exact hex→CMYK (0-100) overrides'),
      },
    },
    async ({ frame_id, format, quality, scale, frame_ids, bleed_mm, crop_marks, pdfx, profile, print_colors }) => {
      const f = await frameFor(frame_id, 'view')
      if (!f) return noFrame(frame_id)
      if (format === 'pdf') return exportPdf(f, frame_ids ?? [])
      if (format === 'print-pdf')
        return exportPrintPdf(
          f,
          frame_ids ?? [],
          parsePrintOptions({ bleed: bleed_mm, marks: crop_marks, pdfx, profile, printColors: print_colors }),
        )
      const file = downloads.find((item) => item.format === format)
      if (file) {
        return text({
          [`${file.format}_url`]: `${env.BETTER_AUTH_URL}/i/${frame_id}.${file.format}`,
          width: f.width,
          height: f.height,
          note: file.note,
        })
      }
      const ext = format === 'jpg' ? 'jpg' : 'png'
      const q = ext === 'jpg' ? `&quality=${quality ?? 90}` : ''
      const requested = fitExportScale(f, parseExportScale(scale ?? DEFAULT_EXPORT_SCALE) ?? DEFAULT_EXPORT_SCALE)
      const density = fullFrameRenderScale(f, requested)
      const pixels = exportPixelSize({ width: Math.round(f.width), height: Math.round(f.height) }, density)
      return text({
        image_url: `${env.BETTER_AUTH_URL}/i/${frame_id}.${ext}?scale=${requested}${q}`,
        download_url: `${env.BETTER_AUTH_URL}/i/${frame_id}.${ext}?scale=${requested}${q}&download`,
        scale: density,
        width: pixels.width,
        height: pixels.height,
        note: 'Public URL, no auth needed. To publish: fetch the URL and upload the bytes to the target platform (e.g. WordPress POST /wp/v2/media), or hotlink it directly — it always shows the current design.',
      })
    },
  )

  server.registerTool(
    'export_layer',
    {
      title: 'Export one layer of a frame as an image',
      description:
        'Export one layer of a frame (by element_id or CSS selector, first match) as a public PNG/JPG URL (includes background in layer bounds).',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        ...TOOL_SHAPES.export_layer,
      },
    },
    async ({ frame_id, element_id, selector, format, quality, scale }) => {
      const f = await frameFor(frame_id, 'view')
      if (!f) return noFrame(frame_id)
      if (!element_id === !selector) return err('pass exactly one of element_id or selector')
      const result = layerExport(f, element_id ? { elementId: element_id } : { selector: selector! }, {
        format,
        quality,
        scale,
      })
      if (!result.ok) return err(result.error)
      const { ok: _ok, ...urls } = result
      return text(urls)
    },
  )
}

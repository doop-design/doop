import { z } from 'zod'
import { req } from '../../lib/api'

const importedDesign = z.object({
  frames: z.array(z.object({ id: z.string().min(1) })).min(1),
  mode: z.literal('editable'),
  warnings: z.array(z.string()).optional(),
})
const editUrl = z.httpUrl().refine((url) => {
  const parsed = new URL(url)
  return (
    !parsed.username &&
    !parsed.password &&
    parsed.protocol === 'https:' &&
    (parsed.host === 'www.canva.com' || parsed.host === 'canva.com')
  )
})
const exportedDesign = z.object({ designId: z.string(), editUrl, warnings: z.array(z.string()).optional() })

export type CanvaExport = z.infer<typeof exportedDesign>

const base = (canvasId: string) => `/api/canvases/${encodeURIComponent(canvasId)}/canva`

export const canvaApi = {
  async importDesign(canvasId: string, body: { design: string; pageId?: string; pages?: number[] }) {
    return importedDesign.parse(
      await req<unknown>(`${base(canvasId)}/import`, { method: 'POST', body: JSON.stringify(body) }),
    )
  },
  async exportDesign(canvasId: string, body: { frameIds: string[]; title?: string }) {
    return exportedDesign.parse(
      await req<unknown>(`${base(canvasId)}/export`, { method: 'POST', body: JSON.stringify(body) }),
    )
  },
}

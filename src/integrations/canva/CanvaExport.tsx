import { useState } from 'react'
import { MAX_CANVA_FRAMES } from '../../../shared/canvaLimits'
import type { ExportSectionProps } from '../index'
import { AppIcon } from '../../components/ui/brand-mark'
import { Button } from '../../components/ui/button'
import { Callout } from '../../components/ui/callout'
import { errorMessage } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { canvaApi, type CanvaExport } from './api'

type State =
  | { kind: 'idle' | 'exporting' }
  | { kind: 'done'; selection: string; result: CanvaExport }
  | { kind: 'error'; message: string }

export function CanvaExportSection({ frames }: ExportSectionProps) {
  const t = useT()
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [first] = frames
  const frameIds = frames.map((frame) => frame.id)
  const selection = JSON.stringify(frameIds)
  const result = state.kind === 'done' && state.selection === selection ? state.result : null
  const busy = state.kind === 'exporting'
  const blocked =
    frames.length > MAX_CANVA_FRAMES
      ? t('panels.canvaExportLimit', { count: MAX_CANVA_FRAMES })
      : first && frames.some((frame) => frame.width !== first.width || frame.height !== first.height)
        ? t('panels.canvaExportSizes')
        : null

  async function run() {
    if (!first || busy || blocked) return
    setState({ kind: 'exporting' })
    try {
      const result = await canvaApi.exportDesign(first.canvasId, { frameIds })
      setState({ kind: 'done', selection, result })
    } catch (cause) {
      setState({ kind: 'error', message: errorMessage(cause, t('panels.canvaExportFailed')) })
    }
  }

  return (
    <section
      className="mt-4 border-t border-line-soft pt-4"
      aria-label={t('panels.canvaExportAction')}
      aria-busy={busy}
    >
      <div className="flex items-center gap-3">
        <AppIcon brand="canva" />
        <p className="mr-auto min-w-0 text-label text-ink-soft">{blocked ?? t('panels.canvaExportHint')}</p>
        {result ? (
          <Button asChild>
            <a href={result.editUrl} target="_blank" rel="noopener noreferrer">
              {t('panels.canvaOpen')}
            </a>
          </Button>
        ) : (
          <Button disabled={busy || !first || !!blocked} onClick={() => void run()}>
            {busy ? t('panels.canvaExporting') : t('panels.canvaExportAction')}
          </Button>
        )}
      </div>
      {result?.warnings?.length ? (
        <Callout className="mt-2" role="status">
          <ul className="list-inside list-disc">
            {result.warnings.map((warning, i) => (
              <li key={i}>{warning}</li>
            ))}
          </ul>
        </Callout>
      ) : null}
      {state.kind === 'error' && (
        <Callout className="mt-2" tone="error" role="alert">
          {state.message}
        </Callout>
      )}
    </section>
  )
}

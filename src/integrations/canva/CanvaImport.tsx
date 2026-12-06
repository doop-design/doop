import { useId, useState, type FormEvent } from 'react'
import { MAX_CANVA_FRAMES } from '../../../shared/canvaLimits'
import type { ImportSectionProps } from '../index'
import { ImportStepFooter, ImportStepHeader } from '../../components/ImportSources'
import { AppIcon } from '../../components/ui/brand-mark'
import { Button } from '../../components/ui/button'
import { Callout } from '../../components/ui/callout'
import { ModalActions } from '../../components/ui/modal'
import { Field } from '../../components/ui/field'
import { Input } from '../../components/ui/input'
import { errorNoteCls } from '../../components/import/notes'
import { errorMessage } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { useStore } from '../../lib/store'
import { canvaApi } from './api'

/** Bounded inclusive ranges such as "1, 3-5", using Canva’s one-based page numbers. */
function readPages(input: string): number[] | null {
  const pages = new Set<number>()
  for (const part of input.split(',')) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part.trim())
    if (!match) return null
    const first = Number(match[1])
    const last = Number(match[2] ?? first)
    if (!Number.isSafeInteger(last) || first < 1 || last < first || last - first >= MAX_CANVA_FRAMES) return null
    for (let page = first; page <= last; page++) {
      pages.add(page)
      if (pages.size > MAX_CANVA_FRAMES) return null
    }
  }
  return [...pages].sort((a, b) => a - b)
}

export function CanvaImportSection({ canvasId, onBack, onDone, status }: ImportSectionProps) {
  const t = useT()
  const inputId = useId()
  const pagesId = useId()
  const pageId = useStore((s) => s.activePageId)
  const [design, setDesign] = useState('')
  const [selection, setSelection] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [completed, setCompleted] = useState<{ frameIds: string[]; warnings: string[] } | null>(null)
  const connected = status?.canva?.connected === true

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!connected || !design.trim() || busy) return
    const pages = selection.trim() ? readPages(selection) : undefined
    if (pages === null) {
      setError(t('panels.canvaPagesInvalid', { count: MAX_CANVA_FRAMES }))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await canvaApi.importDesign(canvasId, {
        design: design.trim(),
        pageId: pageId ?? undefined,
        pages,
      })
      const frameIds = result.frames.map((frame) => frame.id)
      if (result.warnings?.length) setCompleted({ frameIds, warnings: result.warnings })
      else onDone(frameIds, 0)
    } catch (cause) {
      setError(errorMessage(cause, t('panels.canvaImportFailed')))
    } finally {
      setBusy(false)
    }
  }

  if (completed) {
    return (
      <>
        <ImportStepHeader
          icon={<AppIcon brand="canva" size={40} />}
          title={t('canvas.itemsImported', { count: completed.frameIds.length })}
        />
        <Callout className="mt-4 max-h-52 overflow-y-auto" role="status">
          <ul className="list-inside list-disc">
            {completed.warnings.map((warning, i) => (
              <li key={i}>{warning}</li>
            ))}
          </ul>
        </Callout>
        <ModalActions>
          <Button variant="primary" onClick={() => onDone(completed.frameIds, 0)}>
            {t('common.close')}
          </Button>
        </ModalActions>
      </>
    )
  }

  return (
    <form onSubmit={(event) => void run(event)} aria-busy={busy}>
      <ImportStepHeader
        icon={<AppIcon brand="canva" size={40} />}
        title={t('panels.canvaImportTitle')}
        lede={t('panels.canvaImportLede')}
      />
      {connected && (
        <div className="mt-5 space-y-3">
          <Field label={t('panels.canvaDesign')} labelVariant="form" htmlFor={inputId}>
            <Input
              id={inputId}
              value={design}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setDesign(event.target.value)}
              disabled={busy}
              placeholder="https://www.canva.com/design/…"
            />
          </Field>
          <Field
            label={t('panels.canvaPages')}
            labelVariant="form"
            htmlFor={pagesId}
            hint={t('panels.canvaPagesHint', { count: MAX_CANVA_FRAMES })}
          >
            <Input
              id={pagesId}
              value={selection}
              onChange={(event) => setSelection(event.target.value)}
              disabled={busy}
              placeholder="1, 3-5"
            />
          </Field>
        </div>
      )}
      {status && !connected && <p className={errorNoteCls}>{t('panels.canvaUnavailable')}</p>}
      {error && (
        <p className={errorNoteCls} role="alert">
          {error}
        </p>
      )}
      <ImportStepFooter onBack={onBack} backDisabled={busy}>
        <Button variant="primary" type="submit" disabled={busy || !connected || !design.trim()}>
          {busy ? t('canvas.importing') : t('panels.canvaImportAction')}
        </Button>
      </ImportStepFooter>
    </form>
  )
}

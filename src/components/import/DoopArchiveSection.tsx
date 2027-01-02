import { useRef, useState } from 'react'
import { MAX_ARCHIVE_BYTES, type DoopArchiveImportResult } from '../../../shared/doopArchive'
import { api, errorMessage, paywalledWorkspace } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { ImportStepFooter, ImportStepHeader } from '../ImportSources'
import { AppIcon } from '../ui/brand-mark'
import { Button } from '../ui/button'
import { Checkbox } from '../ui/checkbox'
import { UploadIcon } from '../ui/icons'
import { Input } from '../ui/input'
import { Pressable } from '../ui/pressable'
import { cn } from '@/lib/utils'
import { errorNoteCls, importNoteCls } from './notes'

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function DoopArchiveSection({
  workspaceId,
  folderId,
  onBack,
  onImported,
  onPaywall,
}: {
  workspaceId?: string
  folderId?: string
  onBack: () => void
  onImported: (result: DoopArchiveImportResult) => void
  onPaywall?: (workspaceId: string) => void
}) {
  const t = useT()
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [mergeWorkspace, setMergeWorkspace] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function pickFile(candidate: File | null | undefined) {
    if (!candidate) return
    const lower = candidate.name.toLowerCase()
    if (!lower.endsWith('.zip')) {
      setError(t('panels.importArchiveInvalidType'))
      setFile(null)
      return
    }
    if (candidate.size > MAX_ARCHIVE_BYTES) {
      setError(t('panels.importArchiveTooLarge'))
      setFile(null)
      return
    }
    setError(null)
    setFile(candidate)
  }

  async function runImport() {
    if (!file || busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await api.importDoopArchive(file, {
        workspaceId,
        folderId,
        mergeWorkspace: workspaceId ? mergeWorkspace : false,
      })
      onImported(result)
    } catch (caught) {
      const walled = paywalledWorkspace(caught)
      if (walled && onPaywall) {
        onPaywall(walled)
        return
      }
      setError(errorMessage(caught, t('panels.importArchiveFailed')))
      setBusy(false)
    }
  }

  return (
    <>
      <ImportStepHeader
        icon={<AppIcon brand="doop-archive" size={40} />}
        title={t('panels.importArchiveTitle')}
        lede={t('panels.importArchiveLede')}
      />
      <Input
        ref={inputRef}
        type="file"
        accept=".zip,.doop.zip,application/zip,application/x-zip-compressed"
        className="hidden"
        disabled={busy}
        onChange={(event) => {
          pickFile(event.currentTarget.files?.[0])
          event.currentTarget.value = ''
        }}
      />
      <Pressable
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault()
          if (!busy) setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          if (!busy) pickFile(event.dataTransfer.files[0])
        }}
        className={cn(
          'mt-[22px] flex w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-panel border border-dashed px-5 py-8 text-center transition-colors',
          dragging ? 'border-accent bg-accent-soft/40' : 'border-line bg-sub hover:border-line-strong hover:bg-sub/80',
          busy && 'cursor-not-allowed opacity-60',
        )}
      >
        <UploadIcon size={20} className="text-ink-soft" />
        <p className="text-body font-medium text-ink">
          {file ? `${file.name} · ${formatBytes(file.size)}` : t('panels.importArchiveDrop')}
        </p>
        <p className="text-caption text-ink-faint">{t('panels.importArchiveLimit')}</p>
      </Pressable>
      {workspaceId && (
        <label className="mt-4 flex cursor-pointer items-center gap-2 text-caption text-ink-soft">
          <Checkbox
            checked={mergeWorkspace}
            disabled={busy}
            onChange={(event) => setMergeWorkspace(event.target.checked)}
          />
          {t('panels.importArchiveMerge')}
        </label>
      )}
      {busy && <p className={cn(importNoteCls, 'text-accent-ink')}>{t('panels.importArchiveImporting')}</p>}
      {error && <p className={errorNoteCls}>{error}</p>}
      <ImportStepFooter onBack={onBack} backDisabled={busy}>
        <Button variant="primary" disabled={busy || !file} onClick={() => void runImport()}>
          {busy ? t('panels.importArchiveImporting') : t('panels.importArchiveAction')}
        </Button>
      </ImportStepFooter>
    </>
  )
}

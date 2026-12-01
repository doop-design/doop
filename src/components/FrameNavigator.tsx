import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { jumpTargets } from '@/lib/prototypePlayer'
import type { Frame } from '../../shared/types'
import { useT } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { FrameThumb } from './FramePreview'
import { FrameIcon } from './ui/icons'
import { PanelBody, PanelSearch } from './ui/panel'
import { Pressable } from './ui/pressable'

function navigateList(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key === 'Backspace' || event.key === 'Delete') {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter', ' '].includes(event.key)) return
  event.stopPropagation()
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const buttons = [...event.currentTarget.querySelectorAll('button')]
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  buttons[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
}

export function FrameNavigator({ onCloseSheet }: { onCloseSheet?: () => void }) {
  const t = useT()
  const canvas = useStore((s) => s.canvas)
  const [query, setQuery] = useState('')
  const selected = useStore((s) => s.selectedId)
  const styleRevision = useStore((s) => s.previewStyleRevision)
  const current = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  const targets = useMemo(() => (canvas ? jumpTargets(canvas) : []), [canvas])
  const search = query.trim().toLowerCase()
  const groups = targets
    .map(({ page, frames }) => ({
      ...page,
      frames: frames.filter((f) => (f.name.trim() || t('panels.exportUntitled')).toLowerCase().includes(search)),
    }))
    .filter((page) => page.frames.length)

  function goTo(frame: Frame) {
    const s = useStore.getState()
    s.setFollowing(null)
    s.select(frame.id)
    s.pickElement(null)
    s.requestFlyTo(frame.id, 'instant')
    onCloseSheet?.()
  }

  const searchField = <PanelSearch value={query} placeholder={t('panels.framesSearch')} onChange={setQuery} />
  return (
    <>
      {onCloseSheet && searchField}
      <PanelBody
        className="px-2 pt-1.5 pb-2"
        aria-label={t('panels.framesTitle')}
        role="navigation"
        onKeyDown={navigateList}
      >
        {groups.map((page) => (
          <section key={page.id} aria-label={page.name} className="mb-2">
            <h3 className="truncate px-2 py-1.5 text-caption font-medium text-ink-soft" title={page.name}>
              {page.name}
            </h3>
            {page.frames.map((frame) => {
              const width = Math.round(frame.width)
              const height = Math.round(frame.height)
              const name = frame.name.trim() || t('panels.exportUntitled')
              return (
                <Pressable
                  key={frame.id}
                  ref={selected === frame.id ? current : undefined}
                  aria-label={name}
                  aria-description={t('panels.frameDimensions', { width, height })}
                  aria-current={selected === frame.id ? 'location' : undefined}
                  title={name}
                  onClick={() => goTo(frame)}
                  className={cn(
                    'flex min-h-14 items-center gap-2.5 rounded-row p-1.5 text-ink hover:bg-sub',
                    selected === frame.id && 'bg-brand/10 text-ink hover:bg-brand/10',
                  )}
                >
                  <FrameThumb
                    frameId={frame.id}
                    className={selected === frame.id ? 'ring-1 ring-brand' : undefined}
                    overviewRevision={`${frame.updatedAt}-${frame.rendered ?? 0}-${styleRevision}`}
                    unavailable={<FrameIcon size="rail" />}
                  />
                  <span className="min-w-0">
                    <span className="line-clamp-2 break-words text-body font-medium">{name}</span>
                    <span className="block text-caption tabular-nums text-ink-soft">
                      {width} × {height}
                    </span>
                  </span>
                </Pressable>
              )
            })}
          </section>
        ))}
        {!groups.length && (
          <p className="px-3 py-6 text-center text-body text-ink-soft">
            {query.trim() ? t('panels.layersNoMatch', { query: query.trim() }) : t('panels.framesEmpty')}
          </p>
        )}
      </PanelBody>
      {!onCloseSheet && searchField}
    </>
  )
}

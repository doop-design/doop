import { useMemo, useState, type KeyboardEvent } from 'react'
import { jumpTargets } from '@/lib/prototypePlayer'
import type { Frame } from '../../shared/types'
import { useT } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { FramePreview } from './FramePreview'
import { FrameIcon } from './ui/icons'
import { PanelBody, PanelSearch } from './ui/panel'
import { Pressable } from './ui/pressable'

function navigateList(event: KeyboardEvent<HTMLDivElement>) {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Delete', 'Enter', ' '].includes(event.key))
    return
  // The list owns keyboard activation. Canvas shortcuts could move or delete its frame.
  event.stopPropagation()
  if (event.key === 'Backspace' || event.key === 'Delete') event.preventDefault()
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const buttons = [...event.currentTarget.querySelectorAll('button')]
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  buttons[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
}

/** Page metadata is available before its HTML loads, so browsing a large canvas
 *  only fetches a page when someone actually goes there. */
export function FrameNavigator({ onNavigate }: { onNavigate?: () => void }) {
  const t = useT()
  const canvas = useStore((s) => s.canvas)
  const [query, setQuery] = useState('')
  const selected = useStore((s) => s.selectedId)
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
    s.setInspectorOpen(false)
    s.requestFlyTo(frame.id, 'instant')
    onNavigate?.()
  }

  return (
    <>
      <PanelBody
        className="px-2 pt-1.5 pb-2"
        aria-label={t('panels.framesTitle')}
        role="navigation"
        onKeyDown={navigateList}
      >
        {groups.map((page) => (
          <section key={page.id} aria-label={page.name} className="mb-2">
            <h3 className="truncate px-2 py-1.5 text-caption font-medium text-ink-faint" title={page.name}>
              {page.name}
            </h3>
            {page.frames.map((frame) => {
              const name = frame.name.trim() || t('panels.exportUntitled')
              return (
                <Pressable
                  key={frame.id}
                  aria-current={selected === frame.id ? 'location' : undefined}
                  title={name}
                  onClick={() => goTo(frame)}
                  className={cn(
                    'flex min-h-14 items-center gap-2.5 rounded-row p-1.5 text-ink hover:bg-sub',
                    selected === frame.id && 'bg-brand/10 text-ink hover:bg-brand/10',
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      'block h-12 w-[76px] shrink-0 overflow-hidden rounded-row bg-sub ring-1 ring-inset ring-line-soft',
                      selected === frame.id && 'ring-brand/60',
                    )}
                  >
                    <FramePreview
                      frameId={frame.id}
                      revision={`${frame.updatedAt}-${frame.rendered ?? 0}`}
                      contain
                      unavailable={<FrameIcon size="rail" />}
                    />
                  </span>
                  <span className="min-w-0">
                    <span className="line-clamp-2 break-words text-body font-medium">{name}</span>
                    <span className="block text-caption tabular-nums text-ink-faint">
                      {frame.width} × {frame.height}
                    </span>
                  </span>
                </Pressable>
              )
            })}
          </section>
        ))}
        {!groups.length && (
          <p className="px-3 py-6 text-center text-body text-ink-faint">
            {query.trim() ? t('panels.layersNoMatch', { query: query.trim() }) : t('panels.framesEmpty')}
          </p>
        )}
      </PanelBody>
      <PanelSearch value={query} placeholder={t('panels.framesSearch')} onChange={setQuery} />
    </>
  )
}

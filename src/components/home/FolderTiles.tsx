import type { FolderSummary } from '../../../shared/folders'
import { cn } from '@/lib/utils'
import { useT } from '../../lib/i18n'
import { ChevronRightIcon, FolderIcon, LockIcon } from '../ui/icons'
import { Pressable } from '../ui/pressable'
import type { HomeView } from './HomeListHeader'

export function FolderTiles({
  folders,
  view = 'grid',
  className,
  onOpen,
}: {
  folders: FolderSummary[]
  view?: HomeView
  className?: string
  onOpen: (folder: FolderSummary) => void
}) {
  const t = useT()
  if (view === 'list') {
    return (
      <div
        data-view="list"
        className={cn('mt-4 overflow-hidden rounded-panel border border-line bg-surface shadow-card', className)}
      >
        {folders.map((folder) => (
          <div
            key={folder.id}
            className="group flex w-full items-center border-b border-line-soft transition-colors last:border-b-0 hover:bg-paper"
          >
            <Pressable
              className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2.5 md:gap-[13px] md:px-3.5 md:py-[9px]"
              onClick={() => onOpen(folder)}
            >
              <span
                className="grid h-10 w-16 flex-none place-items-center rounded-row bg-paper-deep text-ink-soft shadow-ring"
                aria-hidden
              >
                <FolderIcon size="rail" />
              </span>
              <span className="min-w-0 flex-1 truncate text-body font-medium text-ink">{folder.name}</span>
              {folder.access === 'none' && (
                <LockIcon
                  width={12}
                  height={12}
                  className="flex-none text-ink-faint"
                  aria-label={t('folders.private')}
                />
              )}
              <span className="flex-none text-right text-caption text-ink-faint">
                {t('folders.canvasCount', { count: folder.canvasCount })}
              </span>
              <ChevronRightIcon width={14} height={14} className="flex-none text-ink-faint" aria-hidden />
            </Pressable>
          </div>
        ))}
      </div>
    )
  }
  return (
    <div
      data-view="grid"
      className={cn(
        'mt-4 grid grid-cols-[minmax(0,1fr)] gap-2.5 xs:grid-cols-[repeat(auto-fill,minmax(200px,1fr))]',
        className,
      )}
    >
      {folders.map((folder) => (
        <Pressable
          key={folder.id}
          className="flex min-w-0 items-center gap-2.5 rounded-card bg-surface px-3.5 py-3 shadow-ring transition-shadow hover:shadow-ring-hover"
          onClick={() => onOpen(folder)}
        >
          <FolderIcon size="rail" className="flex-none text-ink-soft" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body font-medium text-ink">{folder.name}</span>
            <span className="block truncate text-caption text-ink-faint">
              {t('folders.canvasCount', { count: folder.canvasCount })}
            </span>
          </span>
          {folder.access === 'none' && (
            <LockIcon width={12} height={12} className="flex-none text-ink-faint" aria-label={t('folders.private')} />
          )}
        </Pressable>
      ))}
    </div>
  )
}

import type { CanvasMeta } from '../../../shared/types'
import { cn } from '@/lib/utils'
import { useT } from '../../lib/i18n'
import { timeAgo } from '../../lib/time'
import { AgentTile } from '../AgentIcon'
import { FrameThumb } from '../FramePreview'
import { BuildingIcon, FolderIcon } from '../ui/icons'
import { Pressable } from '../ui/pressable'
import { CanvasMenu, type CanvasActions } from './CanvasMenu'
import { openCanvas } from './openCanvas'
import { PeopleStack } from './PeopleStack'

export function CanvasRows({
  canvases,
  actionsOf,
  workspaceName,
  folderName,
  className,
}: {
  canvases: CanvasMeta[]
  actionsOf: (canvas: CanvasMeta) => CanvasActions
  workspaceName?: (canvas: CanvasMeta) => string | undefined
  folderName?: (canvas: CanvasMeta) => string | undefined
  className?: string
}) {
  const t = useT()
  return (
    <div
      data-view="list"
      className={cn('mt-4 overflow-hidden rounded-panel border border-line bg-surface shadow-card', className)}
    >
      {canvases.map((c) => {
        const workspace = workspaceName?.(c)
        const folder = folderName?.(c)
        return (
          <div
            key={c.id}
            className="group flex w-full items-center border-b border-line-soft transition-colors last:border-b-0 hover:bg-paper"
          >
            <Pressable
              className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2.5 md:gap-[13px] md:px-3.5 md:py-[9px]"
              onClick={() => openCanvas(c.id, c.name)}
            >
              <FrameThumb frameId={c.previewFrameId} fit={c.fitPreview} />
              <span className="min-w-0 flex-1 truncate text-body font-medium">{c.name}</span>
              {(folder || workspace) && (
                <span
                  className="hidden max-w-[180px] flex-none items-center gap-1 text-caption text-ink-faint sm:inline-flex"
                  title={folder ? t('home.inFolder', { folder }) : t('home.inWorkspace', { workspace: workspace! })}
                >
                  {folder ? (
                    <FolderIcon width={11} height={11} className="flex-none" aria-hidden />
                  ) : (
                    <BuildingIcon width={11} height={11} className="flex-none" aria-hidden />
                  )}
                  <span className="truncate">{folder ?? workspace}</span>
                </span>
              )}
              <span className="hidden w-[72px] flex-none xs:flex">
                <PeopleStack canvas={c} />
              </span>
              <span className="hidden w-[62px] flex-none gap-[3px] xs:flex">
                {(c.agents ?? []).slice(0, 3).map((a) => (
                  <AgentTile key={a.name} name={a.name} size={14} />
                ))}
              </span>
              <span className="w-auto flex-none text-right text-caption text-ink-faint md:w-[66px]">
                {timeAgo(c.updatedAt)}
              </span>
            </Pressable>
            <div className="mr-3 flex-none md:mr-3.5">
              <CanvasMenu canvas={c} compact {...actionsOf(c)} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

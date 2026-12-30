import type { ListedCanvas } from '../../../shared/api/canvases'
import type { CanvasMeta } from '../../../shared/types'
import { useT } from '../../lib/i18n'
import { timeAgo } from '../../lib/time'
import { AgentTile } from '../AgentIcon'
import { FramePreview } from '../FramePreview'
import { Badge } from '../ui/badge'
import { BuildingIcon, PlusIcon } from '../ui/icons'
import { Pressable } from '../ui/pressable'
import { Skeleton } from '../ui/skeleton'
import { MetaLine, Tile, TileBody, TileCover } from '../ui/tile'
import { CanvasMenu, type CanvasActions } from './CanvasMenu'
import { openCanvas } from './openCanvas'
import { PeopleStack } from './PeopleStack'

export function CanvasGrid({
  canvases,
  loading,
  actionsOf,
  workspaceName,
  onClaim,
  onCreate,
}: {
  canvases: ListedCanvas[]
  loading: boolean
  actionsOf: (canvas: CanvasMeta) => CanvasActions
  /** the workspace a tile names; none while that workspace is the one in view */
  workspaceName: (canvas: CanvasMeta) => string | undefined
  onClaim: (canvas: CanvasMeta) => void
  onCreate: () => void
}) {
  const t = useT()
  return (
    <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-3.5 xs:grid-cols-[repeat(auto-fill,minmax(230px,1fr))] md:gap-[18px]">
      {loading && [0, 1, 2, 3].map((i) => <Skeleton key={i} index={i} shape="tile" aspect="5/3" />)}
      {canvases.map((c) => (
        <Tile key={c.id}>
          <Pressable onClick={() => openCanvas(c.id, c.name)}>
            <TileCover aspect="5/3">
              <FramePreview frameId={c.previewFrameId} fit={c.fitPreview} />
              <AgentStack canvas={c} />
            </TileCover>
            <TileBody className="flex items-center gap-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-body font-medium">{c.name}</div>
                <Meta canvas={c} onClaim={() => onClaim(c)} workspace={workspaceName(c)} />
              </div>
              <PeopleStack canvas={c} />
            </TileBody>
          </Pressable>
          <CanvasMenu canvas={c} {...actionsOf(c)} />
        </Tile>
      ))}
      {!loading && (
        <Pressable
          className="grid min-h-[132px] place-items-center content-center gap-2.5 rounded-panel border border-dashed border-line p-6 text-body text-ink-faint transition-colors hover:border-ink-faint hover:text-ink xs:min-h-full"
          aria-label={t('home.createNewCanvasAria')}
          onClick={onCreate}
        >
          <span className="grid size-7 place-items-center rounded-full bg-surface text-ink-soft shadow-ring">
            <PlusIcon width={14} height={14} />
          </span>
          {t('home.newCanvas')}
        </Pressable>
      )}
    </div>
  )
}

/** who is actively working here right now, over the preview — idle cards stay clean */
function AgentStack({ canvas }: { canvas: ListedCanvas }) {
  const seen = new Set<string>()
  const active: ListedCanvas['activeTasks'] = []
  for (const task of canvas.activeTasks ?? []) {
    if (!task.agentName || seen.has(task.agentName)) continue
    seen.add(task.agentName)
    active.push(task)
    if (active.length === 3) break
  }
  if (!active.length) return null
  return (
    <span className="absolute left-2 top-2 flex items-center gap-1 rounded-control bg-surface/90 p-1 pr-2 shadow-ring backdrop-blur-sm">
      {active.map((task) => (
        <i key={task.agentName} className="flex" title={`${task.agentName}: ${task.status}`}>
          <AgentTile name={task.agentName} size={18} />
        </i>
      ))}
      <span
        aria-hidden
        className="ml-0.5 size-1.5 flex-none animate-[status-pulse_1.6s_ease-in-out_infinite] rounded-full bg-success"
      />
    </span>
  )
}

function Meta({ canvas: c, onClaim, workspace }: { canvas: CanvasMeta; onClaim: () => void; workspace?: string }) {
  const owner = c.people?.[0]
  const t = useT()
  return (
    <MetaLine
      className="mt-[3px]"
      trailing={
        !c.ownerId && (
          <Badge
            tone="accent"
            interactive
            title={t('home.claimTitle')}
            onClick={(e) => {
              e.stopPropagation()
              onClaim()
            }}
          >
            {t('home.claimBadge')}
          </Badge>
        )
      }
    >
      {c.shared && !workspace && !c.workspaceId && owner ? (
        <span title={t('home.sharedByTitle')}>{t('home.sharedBy', { name: owner.name })}</span>
      ) : (
        <span>{t('home.edited', { time: timeAgo(c.updatedAt) })}</span>
      )}
      {workspace && (
        <span className="inline-flex min-w-0 items-center gap-1 truncate" title={t('home.inWorkspace', { workspace })}>
          <BuildingIcon width={11} height={11} aria-hidden /> {workspace}
        </span>
      )}
    </MetaLine>
  )
}

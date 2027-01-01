import { incompleteReason, type Automation, type AutomationRun } from '../../../shared/automations'
import type { CanvasMeta } from '../../../shared/types'
import { useT, type Translate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { RUN_SHORTCUT_HINT } from '../../lib/keys'
import { navigate } from '../../lib/navigate'
import { RunDot, formatRunTime, incompleteText, watchOf } from '../AutomateShell'
import { Button } from '../ui/button'
import { ArrowRightIcon, PanelCollapseRightIcon, PulseIcon } from '../ui/icons'
import { ListItem, ListMeta, ListSummary, ListTitle } from '../ui/list'
import { Panel, PanelBody, PanelHeader, PanelIconTab, PanelTabPanel, PanelTabs, PanelTabsRoot } from '../ui/panel'
import { Pressable } from '../ui/pressable'
import { Skeleton } from '../ui/skeleton'
import { Tooltip } from '../ui/tooltip'
import { TriggerTile } from './TriggerTile'
import { useRuns } from './useRuns'

/** The next run and every run so far, newest first, in the floating panel the canvas uses for its activity feed. */
export function RunsPanel({
  automation,
  canvases,
  dirty,
  onRunNow,
  onClose,
}: {
  automation: Automation
  canvases: CanvasMeta[]
  dirty: boolean
  onRunNow: () => void
  onClose: () => void
}) {
  const t = useT()
  const { runs, more, older } = useRuns(automation.id, automation.lastRun?.id)
  return (
    <Panel className="inset-y-3 right-3 w-[300px] max-lg:hidden">
      <PanelTabsRoot value="runs">
        <PanelHeader>
          <PanelTabs>
            <PanelIconTab value="runs" icon={<PulseIcon />} title={t('automations.runs')}>
              {t('automations.runs')}
            </PanelIconTab>
          </PanelTabs>
          <Tooltip label={t('automations.collapsePanel')} side="bottom" align="end">
            <Button
              variant="bare"
              size="icon-sm"
              className="shrink-0 text-ink-faint hover:bg-paper-deep hover:text-ink"
              aria-label={t('automations.collapsePanel')}
              onClick={onClose}
            >
              <PanelCollapseRightIcon width={13} height={13} />
            </Button>
          </Tooltip>
        </PanelHeader>
        <PanelTabPanel value="runs">
          <PanelBody className="py-2">
            <NextRun automation={automation} dirty={dirty} />
            {runs === null ? (
              <div className="px-4 py-3">
                <Skeleton shape="row" />
              </div>
            ) : runs.length === 0 ? (
              <NoRuns automation={automation} onRunNow={onRunNow} />
            ) : (
              runs.map((run) => (
                <RunRow key={run.id} run={run} canvasName={canvases.find((c) => c.id === run.canvasId)?.name} />
              ))
            )}
            {more && (
              <Pressable
                className="px-4 py-2.5 text-label text-ink-soft transition-colors hover:bg-paper hover:text-ink"
                onClick={older}
              >
                {t('automations.showOlder')}
              </Pressable>
            )}
          </PanelBody>
        </PanelTabPanel>
      </PanelTabsRoot>
    </Panel>
  )
}

function NextRun({ automation, dirty }: { automation: Automation; dirty: boolean }) {
  const t = useT()
  const { enabled, nextRunAt, trigger } = automation
  const incomplete = incompleteReason(automation.steps, trigger)
  return (
    <ListItem className="bg-paper/60">
      <span className="flex items-center gap-2">
        <TriggerTile trigger={trigger} size={14} idle={!nextRunAt} />
        <ListTitle className="text-ink-soft">
          {!enabled
            ? t('automations.pausedTitle')
            : watchOf(trigger)
              ? t('automations.nextCheck')
              : t('automations.nextRun')}
        </ListTitle>
        <ListMeta className="ml-auto">{nextRunAt && !dirty ? formatRunTime(nextRunAt) : ''}</ListMeta>
      </span>
      {!nextRunAt && enabled && (
        <ListSummary className="whitespace-normal">
          {dirty
            ? t('automations.saveToSee')
            : incomplete
              ? incompleteText(t, incomplete)
              : trigger.type === 'approval'
                ? t('automations.waitingApprovals')
                : t('automations.notScheduled')}
        </ListSummary>
      )}
    </ListItem>
  )
}

function NoRuns({ automation, onRunNow }: { automation: Automation; onRunNow: () => void }) {
  const t = useT()
  return (
    <div className="px-4 py-3 text-label leading-normal text-ink-faint">
      {t('automations.noRunsYet')}{' '}
      {automation.trigger.type === 'approval'
        ? t('automations.noRunsApproval')
        : !automation.nextRunAt
          ? t('automations.noRunsFinish')
          : watchOf(automation.trigger)
            ? t('automations.noRunsWatch')
            : t('automations.noRunsScheduled')}
      {!incompleteReason(automation.steps, automation.trigger) && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2.5 block"
          onClick={onRunNow}
          title={`${t('automations.runNowTitle')} · ${RUN_SHORTCUT_HINT}`}
        >
          {t('automations.runNow')}
        </Button>
      )}
    </div>
  )
}

function RunRow({ run, canvasName }: { run: AutomationRun; canvasName: string | undefined }) {
  const t = useT()
  return (
    <ListItem className="animate-[chip-in_0.25s_ease]">
      <span className="flex items-center gap-2">
        <RunDot status={run.status} />
        <ListTitle>{formatRunTime(run.startedAt)}</ListTitle>
        <ListMeta className="ml-auto">{run.endedAt ? duration(t, run.endedAt - run.startedAt) : ''}</ListMeta>
      </span>
      <ListSummary
        className={cn('whitespace-normal', run.status === 'failed' && 'text-accent-ink')}
        title={run.error ?? run.summary ?? undefined}
      >
        {run.status === 'running'
          ? t('automations.runningEllipsis')
          : run.status === 'failed'
            ? (run.error ?? t('automations.failed'))
            : (run.summary ?? t('automations.nothingNew'))}
      </ListSummary>
      {run.failure === 'reconnect' ? (
        <Pressable
          layout="inline"
          focus="ring"
          className="self-start text-label font-semibold text-accent-ink hover:underline"
          onClick={() => navigate('/integrations')}
        >
          {t('automations.reconnect')}
        </Pressable>
      ) : run.canvasId && run.status === 'ok' ? (
        <Pressable
          layout="inline"
          focus="ring"
          className="gap-1 self-start text-label font-semibold text-accent-ink hover:underline"
          onClick={() => navigate(`/c/${run.canvasId}`)}
        >
          {t('automations.openCanvas', { name: canvasName ?? t('automations.canvasLower') })}
          <ArrowRightIcon size={12} />
        </Pressable>
      ) : null}
    </ListItem>
  )
}

function duration(t: Translate, ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  if (s < 60) return t('automations.durationSeconds', { s })
  return t('automations.durationMinutes', { m: Math.floor(s / 60), s: s % 60 })
}

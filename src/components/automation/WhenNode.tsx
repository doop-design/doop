import type { AutomationTrigger, Schedule } from '../../../shared/automations'
import { DEFAULT_POSTHOG_WATCH } from '../../../shared/posthogAutomation'
import type { CanvasMeta } from '../../../shared/types'
import { useT } from '@/lib/i18n'
import { clientIntegrations } from '../../integrations'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { CanvasPicker } from './CanvasPicker'
import { NodeFrame } from './NodeFrame'
import { ScheduleFields } from './ScheduleFields'
import { StatusTriggerPicker } from './StatusTriggerPicker'
import { TriggerTile } from './TriggerTile'
import { WatchFields } from './WatchFields'

/** What starts the automation: a schedule, an approval on one canvas or a PostHog watch. */
export function WhenNode({
  schedule,
  onChange,
  trigger,
  onTriggerChange,
  canvases,
}: {
  schedule: Schedule
  onChange: (s: Schedule) => void
  trigger: AutomationTrigger
  onTriggerChange: (trigger: AutomationTrigger) => void
  canvases: CanvasMeta[]
}) {
  const t = useT()
  return (
    <NodeFrame first>
      <div className="flex items-center gap-[9px]">
        <TriggerTile trigger={trigger} />
        <span className="text-caption text-ink-faint">{t('automations.when')}</span>
        <Select
          value={trigger.type}
          onValueChange={(type) =>
            onTriggerChange(
              type === 'approval'
                ? { type, canvasId: '' }
                : type === 'posthog'
                  ? { ...DEFAULT_POSTHOG_WATCH, url: '' }
                  : { type: 'schedule' },
            )
          }
        >
          <SelectTrigger size="sm" aria-label={t('automations.triggerLabel')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="schedule">{t('automations.triggerSchedule')}</SelectItem>
            <SelectItem value="approval">{t('automations.triggerApproval')}</SelectItem>
            {clientIntegrations.some((i) => i.id === 'posthog') && (
              <SelectItem value="posthog">{t('automations.triggerPosthog')}</SelectItem>
            )}
          </SelectContent>
        </Select>
      </div>
      {trigger.type === 'approval' ? (
        <>
          <CanvasPicker
            word={t('automations.canvasOn')}
            value={trigger.canvasId}
            canvases={canvases}
            onChange={(canvasId) => onTriggerChange({ type: 'approval', canvasId })}
          />
          {trigger.canvasId && (
            <StatusTriggerPicker
              canvasId={trigger.canvasId}
              value={trigger.statusIds?.[0]}
              onChange={(statusId) =>
                onTriggerChange({
                  type: 'approval',
                  canvasId: trigger.canvasId,
                  ...(statusId ? { statusIds: [statusId] } : {}),
                })
              }
            />
          )}
          <p className="mt-2 text-caption text-ink-faint">{t('automations.approvalHint')}</p>
        </>
      ) : trigger.type === 'posthog' ? (
        <WatchFields trigger={trigger} onChange={onTriggerChange} />
      ) : (
        <ScheduleFields schedule={schedule} onChange={onChange} />
      )}
    </NodeFrame>
  )
}

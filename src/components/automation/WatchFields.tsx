import {
  POSTHOG_METRICS,
  POSTHOG_METRIC_UNIT,
  POSTHOG_WATCH_DAYS,
  type PostHogWatchTrigger,
} from '../../../shared/posthogAutomation'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { metricLabel } from '../AutomateShell'
import { Input } from '../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'

/** The PostHog watch: the page, the reading, its line and the window. */
export function WatchFields({
  trigger,
  onChange,
}: {
  trigger: PostHogWatchTrigger
  onChange: (trigger: PostHogWatchTrigger) => void
}) {
  const t = useT()
  const unit = POSTHOG_METRIC_UNIT[trigger.metric]
  return (
    <div className="mt-2.5 flex flex-col gap-2.5">
      <Input
        aria-label={t('automations.watchPage')}
        variant="well"
        className="text-body"
        placeholder={t('automations.watchPagePlaceholder')}
        value={trigger.url}
        onChange={(e) => onChange({ ...trigger, url: e.target.value })}
      />
      <div className="flex flex-wrap items-center gap-2 text-copy">
        <Select
          value={trigger.metric}
          onValueChange={(metric) => {
            const next = metric as PostHogWatchTrigger['metric']
            /* a count and a share need different lines; keep the user's own when the unit stays */
            const threshold = POSTHOG_METRIC_UNIT[next] === unit ? trigger.threshold : next === 'rage' ? 10 : 50
            onChange({ ...trigger, metric: next, threshold })
          }}
        >
          <SelectTrigger size="sm" aria-label={t('automations.watchMetric')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {POSTHOG_METRICS.map((metric) => (
              <SelectItem key={metric} value={metric}>
                {metricLabel(t, metric)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-ink-soft">{t('automations.watchPasses')}</span>
        <span className="relative">
          <Input
            aria-label={t('automations.watchThreshold')}
            variant="well"
            type="number"
            min={0}
            max={unit === 'pct' ? 100 : undefined}
            step={0.1}
            className={cn('h-8 text-body', unit === 'pct' ? 'w-[72px] pr-6' : 'w-[80px]')}
            value={trigger.threshold}
            onChange={(e) => {
              const value = Math.max(0, Number(e.target.value) || 0)
              onChange({ ...trigger, threshold: unit === 'pct' ? Math.min(100, value) : value })
            }}
          />
          {unit === 'pct' && (
            <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-body text-ink-ghost">
              %
            </span>
          )}
        </span>
        <span className="text-ink-soft">{t('automations.watchOver')}</span>
        <Select value={String(trigger.days)} onValueChange={(days) => onChange({ ...trigger, days: Number(days) })}>
          <SelectTrigger size="sm" aria-label={t('automations.watchWindow')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {POSTHOG_WATCH_DAYS.map((days) => (
              <SelectItem key={days} value={String(days)}>
                {t('automations.watchDays', { count: days })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <p className="text-caption text-ink-faint">{t('automations.posthogWatchHint')}</p>
    </div>
  )
}

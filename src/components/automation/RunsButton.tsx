import type { Automation } from '../../../shared/automations'
import { useT } from '@/lib/i18n'
import { formatRunTime } from '../AutomateShell'
import { PulseIcon } from '../ui/icons'
import { Toolbar, ToolbarControl, ToolbarDot } from '../ui/toolbar'

/** What the runs panel leaves behind when it is closed. */
export function RunsButton({ lastRun, onOpen }: { lastRun: Automation['lastRun']; onOpen: () => void }) {
  const t = useT()
  return (
    <Toolbar
      aria-label={t('automations.runs')}
      orientation="vertical"
      className="absolute right-3 top-3 z-[38] max-lg:hidden"
    >
      <ToolbarControl
        label={lastRun ? t('automations.runsLast', { time: formatRunTime(lastRun.startedAt) }) : t('automations.runs')}
        onClick={onOpen}
      >
        <PulseIcon />
        {lastRun?.status === 'failed' && <ToolbarDot className="bg-accent-ink" />}
      </ToolbarControl>
    </Toolbar>
  )
}

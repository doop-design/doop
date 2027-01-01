import type { AutomationTrigger } from '../../../shared/automations'
import { cn } from '@/lib/utils'
import { ApprovalTile, ClockTile, PullMark, watchOf } from '../AutomateShell'

export function TriggerTile({ trigger, size, idle }: { trigger: AutomationTrigger; size?: number; idle?: boolean }) {
  if (trigger.type === 'approval') return <ApprovalTile size={size} />
  const watched = watchOf(trigger)
  if (watched) return <PullMark provider={watched} size={size} />
  return <ClockTile size={size} className={cn(idle && 'opacity-40')} />
}

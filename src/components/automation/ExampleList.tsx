import { AUTOMATION_EXAMPLES, type AutomationExample } from '../../../shared/automations'
import { useT, type Translate } from '@/lib/i18n'
import { StepChain, exampleName, weekdayShort } from '../AutomateShell'
import { Pressable } from '../ui/pressable'

function exampleWhen(t: Translate, { trigger, schedule }: AutomationExample): string {
  if (trigger === 'approval') return t('automations.onApproval')
  if (schedule.kind === 'daily') return t('automations.daily')
  if (schedule.kind === 'weekdays') return t('automations.weekdays')
  return weekdayShort(schedule.weekday)
}

/** Beside an automation without steps: whole automations to start from. */
export function ExampleList({ onPick }: { onPick: (example: AutomationExample) => void }) {
  const t = useT()
  return (
    <aside data-pan-node className="absolute left-[calc(50%+240px)] top-14 hidden w-[260px] lg:block">
      <div className="mb-2 text-caption text-ink-faint">{t('automations.orStartFromExample')}</div>
      {AUTOMATION_EXAMPLES.map((e) => (
        <Pressable
          key={e.id}
          focus="ring"
          className="mb-1.5 flex items-center gap-2 rounded-control border border-line bg-surface px-2.5 py-2 text-body font-semibold transition-colors hover:border-ink-faint"
          onClick={() => onPick(e)}
        >
          <StepChain steps={e.steps} size={18} joined={false} approval={e.trigger === 'approval'} />
          <span className="min-w-0 truncate">{exampleName(t, e)}</span>
          <small className="ml-auto text-micro font-normal text-ink-faint">{exampleWhen(t, e)}</small>
        </Pressable>
      ))}
    </aside>
  )
}

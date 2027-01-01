import type { Schedule } from '../../../shared/automations'
import { useT, type PlainMessageKey } from '@/lib/i18n'
import { clockText } from '../AutomateShell'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'

/* the day picker's options, Sunday first like Date.getDay() */
const DAY_OPTIONS = [
  'automations.dayOption0',
  'automations.dayOption1',
  'automations.dayOption2',
  'automations.dayOption3',
  'automations.dayOption4',
  'automations.dayOption5',
  'automations.dayOption6',
] as const satisfies readonly PlainMessageKey[]

function pad(n: number) {
  return String(n).padStart(2, '0')
}

/** "09:00" → the viewer's own clock format ("9:00 AM" or "09:00"). */
function clockLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return clockText(h ?? 0, m ?? 0)
}

/** "Every [Monday ▾] at [09:00 ▾]" */
export function ScheduleFields({ schedule, onChange }: { schedule: Schedule; onChange: (s: Schedule) => void }) {
  const t = useT()
  const dayValue =
    schedule.kind === 'daily' ? 'daily' : schedule.kind === 'weekdays' ? 'weekdays' : String(schedule.weekday)
  const time = `${pad(schedule.hour)}:${pad(schedule.minute)}`
  const times: string[] = []
  for (let h = 0; h < 24; h++) for (const m of [0, 30]) times.push(`${pad(h)}:${pad(m)}`)
  if (!times.includes(time)) times.push(time)
  times.sort()
  return (
    <div className="mt-2.5 flex items-center gap-2 text-copy">
      <span className="text-ink-soft">{t('automations.every')}</span>
      <Select
        value={dayValue}
        onValueChange={(v) => {
          if (v === 'daily' || v === 'weekdays') onChange({ ...schedule, kind: v })
          else onChange({ ...schedule, kind: 'weekly', weekday: Number(v) })
        }}
      >
        <SelectTrigger size="sm" aria-label={t('automations.whichDays')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {DAY_OPTIONS.map((label, i) => (
            <SelectItem key={label} value={String(i)}>
              {t(label)}
            </SelectItem>
          ))}
          <SelectItem value="weekdays">{t('automations.dayOptionWeekdays')}</SelectItem>
          <SelectItem value="daily">{t('automations.dayOptionDaily')}</SelectItem>
        </SelectContent>
      </Select>
      <span className="text-ink-soft">{t('automations.at')}</span>
      <Select
        value={time}
        onValueChange={(v) => {
          const [h, m] = v.split(':').map(Number)
          onChange({ ...schedule, hour: h ?? 9, minute: m ?? 0 })
        }}
      >
        <SelectTrigger size="sm" aria-label={t('automations.time')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {times.map((hhmm) => (
            <SelectItem key={hhmm} value={hhmm}>
              {clockLabel(hhmm)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

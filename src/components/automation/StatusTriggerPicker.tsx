import { useEffect, useState } from 'react'
import { clearsStatus, type FrameStatus } from '../../../shared/frameStatuses'
import { useT } from '@/lib/i18n'
import { api } from '../../lib/api'
import { StatusDot } from '../FrameApproval'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'

/** "Any approved status" is no `statusIds`: Radix keeps "" for nothing chosen. */
const ANY_APPROVED = '__approved'

/** Which status an approval trigger waits for on its canvas: any approved
 *  status (the default), or one status of the canvas's workspace. */
export function StatusTriggerPicker({
  canvasId,
  value,
  onChange,
}: {
  canvasId: string
  value: string | undefined
  onChange: (statusId: string | undefined) => void
}) {
  const t = useT()
  const [loaded, setLoaded] = useState<{ canvasId: string; statuses: FrameStatus[] } | null>(null)
  useEffect(() => {
    let live = true
    api
      .canvasFrameStatuses(canvasId)
      .then(({ statuses }) => live && setLoaded({ canvasId, statuses }))
      .catch(() => live && setLoaded({ canvasId, statuses: [] }))
    return () => {
      live = false
    }
  }, [canvasId])
  /* moving to the first draft status records nothing, so there is no move to start a run on */
  const statuses = (loaded?.canvasId === canvasId ? loaded.statuses : []).filter((s, _, all) => !clearsStatus(s, all))
  /* a status the workspace has since removed still shows as picked, by its id */
  const picked = value && !statuses.some((s) => s.id === value) ? value : undefined
  return (
    <div className="mt-2.5 flex items-center gap-2 text-body text-ink-soft">
      <span>{t('automations.entersStatus')}</span>
      <Select value={value ?? ANY_APPROVED} onValueChange={(id) => onChange(id === ANY_APPROVED ? undefined : id)}>
        <SelectTrigger size="sm" className="min-w-0 flex-1" aria-label={t('automations.statusLabel')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY_APPROVED}>{t('automations.anyApprovedStatus')}</SelectItem>
          {statuses.map((status) => (
            <SelectItem key={status.id} value={status.id}>
              <span className="flex items-center gap-2">
                <StatusDot status={status} />
                {status.name}
              </span>
            </SelectItem>
          ))}
          {picked && <SelectItem value={picked}>{t('automations.removedStatus')}</SelectItem>}
        </SelectContent>
      </Select>
    </div>
  )
}

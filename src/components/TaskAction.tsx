import { useState } from 'react'
import { canEditOpenCanvas, useStore } from '../lib/store'
import { api, errorMessage } from '../lib/api'
import { useT } from '../lib/i18n'
import { isResidentLimit } from './TeamAllowance'
import { Button } from './ui/button'

export function TaskAction({ id, action }: { id: string; action: 'stop' | 'retry' | 'retry-feedback' }) {
  const canvasId = useStore((s) => s.canvas?.id)
  const canEdit = useStore(canEditOpenCanvas)
  const [pending, setPending] = useState(false)
  const t = useT()
  if (!canvasId || !canEdit) return null
  const retry = action !== 'stop'
  return (
    <Button
      variant={retry ? 'danger-solid' : 'ghost'}
      size="pill"
      className="ml-auto flex-none"
      disabled={pending}
      title={retry ? undefined : t('panels.activityStopTitle')}
      onClick={async (e) => {
        e.stopPropagation()
        setPending(true)
        try {
          if (action === 'retry-feedback') await api.retryTaskFeedback(id)
          else if (retry) await api.retryCard(canvasId, id)
          else await api.stopCard(canvasId, id)
        } catch (err) {
          if (isResidentLimit(err)) useStore.getState().setLimitWall(true)
          else useStore.getState().pushNotice(errorMessage(err, t('panels.taskActionFailed')))
        } finally {
          setPending(false)
        }
      }}
    >
      {t(retry ? 'panels.activityRetry' : 'panels.activityStop')}
    </Button>
  )
}

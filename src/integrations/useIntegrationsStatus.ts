import { useEffect, useState } from 'react'
import { api, type IntegrationsStatus } from '../lib/api'

export function useIntegrationsStatus(enabled = true) {
  const [status, setStatus] = useState<IntegrationsStatus | null>(null)

  useEffect(() => {
    if (!enabled) return
    let active = true
    api.integrations().then(
      (value) => {
        if (active) setStatus(value)
      },
      () => {
        if (active) setStatus(null)
      },
    )
    return () => {
      active = false
    }
  }, [enabled])

  return enabled ? status : null
}

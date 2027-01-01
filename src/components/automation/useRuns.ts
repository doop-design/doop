import { useEffect, useState } from 'react'
import type { AutomationRun } from '../../../shared/automations'
import { api } from '../../lib/api'

const PAGE = 20

/** An automation's runs, newest first, read again every five seconds and when `lastRunId` changes. */
export function useRuns(automationId: string, lastRunId: string | undefined) {
  const [runs, setRuns] = useState<AutomationRun[] | null>(null)
  const [more, setMore] = useState(false)

  useEffect(() => {
    api
      .listRuns(automationId)
      .then((list) => {
        setRuns(list)
        setMore(list.length >= PAGE)
      })
      .catch(console.error)
    const timer = window.setInterval(() => {
      api
        .listRuns(automationId)
        .then((list) => {
          setRuns((current) => {
            if (!current || current.length <= PAGE || list.length < PAGE) return list
            // The refreshed page replaces its whole time range, including any resolved watch warning.
            const oldest = list.at(-1)!.startedAt
            const fresh = new Set(list.map((run) => run.id))
            return [...list, ...current.filter((run) => run.startedAt <= oldest && !fresh.has(run.id))]
          })
        })
        .catch(console.error)
    }, 5_000)
    return () => window.clearInterval(timer)
  }, [automationId, lastRunId])

  async function older() {
    const last = runs?.at(-1)
    if (!last) return
    const list = await api.listRuns(automationId, last.startedAt).catch(() => [])
    setRuns((cur) => [...(cur ?? []), ...list])
    setMore(list.length >= PAGE)
  }

  return { runs, more, older }
}

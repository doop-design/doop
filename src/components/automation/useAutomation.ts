import { useEffect, useState } from 'react'
import type { IntegrationsStatus } from '../../../shared/api/integrations'
import { incompleteReason, type Automation } from '../../../shared/automations'
import type { CanvasMeta } from '../../../shared/types'
import { useT, type PlainMessageKey } from '@/lib/i18n'
import { api, ApiError } from '../../lib/api'
import { posthog } from '../../lib/posthog'
import { incompleteText } from '../AutomateShell'
import { draftOf, sameDraft, type Draft } from './automationDraft'

/** One automation as saved, the draft being edited, and what its nodes choose from. */
export function useAutomation(automationId: string) {
  const t = useT()
  const [automation, setAutomation] = useState<Automation | null>(null)
  const [missing, setMissing] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [canvases, setCanvases] = useState<CanvasMeta[]>([])
  const [integrations, setIntegrations] = useState<IntegrationsStatus | null>(null)
  const [saving, setSaving] = useState(false)
  const [runningNow, setRunningNow] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    api
      .getAutomation(automationId)
      .then((a) => {
        setAutomation(a)
        setDraft(draftOf(a))
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 404) setMissing(true)
        else console.error(err)
      })
    api.listCanvases().then(setCanvases).catch(console.error)
    api.integrations().then(setIntegrations).catch(console.error)
  }, [automationId])

  function showToast(message: string) {
    setToast(message)
    window.setTimeout(() => setToast(null), 2400)
  }

  function showFailure(err: unknown, fallback: PlainMessageKey) {
    showToast(err instanceof ApiError && typeof err.body.error === 'string' ? err.body.error : t(fallback))
  }

  const dirty = !!automation && !!draft && !sameDraft(draftOf(automation), draft)
  const reason = draft ? incompleteReason(draft.steps, draft.trigger) : undefined
  const incomplete = reason && incompleteText(t, reason)

  function edit(change: (draft: Draft) => Draft) {
    setDraft((current) => current && change(current))
  }

  async function save(): Promise<Automation | undefined> {
    if (!draft || !automation || saving) return automation ?? undefined
    setSaving(true)
    try {
      const saved = await api.updateAutomation(automation.id, draft)
      setAutomation(saved)
      setDraft(draftOf(saved))
      posthog.capture('automation_saved', { steps: saved.steps.length })
      return saved
    } catch (err) {
      showFailure(err, 'automations.saveFailed')
      return undefined
    } finally {
      setSaving(false)
    }
  }

  /* the name saves on its own, like a canvas rename: it is not part of the draft people confirm with Save */
  async function rename(name: string) {
    if (!automation) return
    edit((d) => ({ ...d, name }))
    try {
      const saved = await api.updateAutomation(automation.id, { name })
      setAutomation((cur) => (cur ? { ...cur, name: saved.name, updatedAt: saved.updatedAt } : cur))
    } catch (err) {
      console.error(err)
      showToast(t('automations.renameFailed'))
    }
  }

  async function setEnabled(enabled: boolean) {
    if (!automation) return
    setAutomation({ ...automation, enabled })
    try {
      setAutomation(await api.updateAutomation(automation.id, { enabled }))
    } catch (err) {
      console.error(err)
      setAutomation(automation)
      showToast(t('automations.saveFailed'))
    }
  }

  async function runNow() {
    if (!automation || runningNow) return
    const saved = dirty ? await save() : automation
    if (!saved) return
    setRunningNow(true)
    try {
      const run = await api.runAutomation(saved.id)
      posthog.capture('automation_run_now', { status: run.status })
      setAutomation({ ...saved, lastRun: run })
    } catch (err) {
      showFailure(err, 'automations.runFailed')
    } finally {
      setRunningNow(false)
    }
  }

  return {
    automation,
    missing,
    draft,
    dirty,
    incomplete,
    canvases,
    integrations,
    saving,
    runningNow,
    toast,
    edit,
    save,
    rename,
    setEnabled,
    runNow,
  }
}

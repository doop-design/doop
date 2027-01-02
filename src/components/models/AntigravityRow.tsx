import { useState, type FormEvent } from 'react'
import { isReasoningEffort, reasoningEffortOptions, type ReasoningEffort } from '../../../shared/modelMenu'
import { api, errorMessage } from '../../lib/api'
import { useT, type PlainMessageKey } from '../../lib/i18n'
import { posthog } from '../../lib/posthog'
import { AvailableRow, ConnectionRow, FieldError, ModelSelect } from '../ConnectionTable'
import { AppIcon } from '../ui/brand-mark'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { maActions, maInput, maSteps, rowBtn } from './accountStyles'
import type { AccountsPage } from './useModelAccounts'

const EFFORT_LABELS: Record<ReasoningEffort, { name: PlainMessageKey; blurb: PlainMessageKey }> = {
  low: { name: 'models.effortLow', blurb: 'models.effortLowBlurb' },
  medium: { name: 'models.effortMedium', blurb: 'models.effortMediumBlurb' },
  high: { name: 'models.effortHigh', blurb: 'models.effortHighBlurb' },
  xhigh: { name: 'models.effortXhigh', blurb: 'models.effortXhighBlurb' },
}

export function AntigravityRow({ page }: { page: AccountsPage }) {
  const t = useT()
  const status = page.view?.antigravityCloud
  const [url, setUrl] = useState('')
  const [code, setCode] = useState('')
  const [localError, setLocalError] = useState<string | undefined>()
  const [working, setWorking] = useState(false)
  const active = Boolean(url)
  const busy = page.busy || working

  function reset() {
    setUrl('')
    setCode('')
    setLocalError(undefined)
  }

  async function start() {
    if (busy) return
    setWorking(true)
    setLocalError(undefined)
    try {
      const { url: authUrl } = await api.antigravityAuthorize()
      setUrl(authUrl)
      window.open(authUrl, '_blank', 'noopener')
      posthog.capture('antigravity_connect_started')
    } catch (err) {
      setLocalError(errorMessage(err, t('models.failedRetry')))
    } finally {
      setWorking(false)
    }
  }

  function cancel() {
    void api.cancelAntigravityAuthorize().catch(() => {})
    reset()
  }

  async function finish(event?: FormEvent) {
    event?.preventDefault()
    if (!code.trim() || busy) return
    setWorking(true)
    setLocalError(undefined)
    try {
      const next = await api.connectAntigravity(code)
      reset()
      page.settle(next)
      posthog.capture('model_account_connected', { kind: 'antigravity-cloud' })
    } catch (err) {
      setUrl('')
      setCode('')
      setLocalError(errorMessage(err, t('models.failedRetry')))
    } finally {
      setWorking(false)
    }
  }

  if (!status) {
    return (
      <AvailableRow
        mark={<AppIcon brand="gemini" />}
        name={t('models.antigravityName')}
        sub={t('models.antigravityShort')}
        action={
          active ? (
            <Button size="sm" variant="ghost" onClick={cancel}>
              {t('common.cancel')}
            </Button>
          ) : (
            <Button size="sm" onClick={() => void start()} disabled={busy}>
              {t('models.connect')}
            </Button>
          )
        }
        open={active || Boolean(localError)}
        panel={
          <>
            {active && (
              <form onSubmit={(event) => void finish(event)}>
                <ol className={maSteps}>
                  <li>{t('models.antigravityStep1')}</li>
                  <li>{t('models.antigravityStep2')}</li>
                </ol>
                <Input
                  className={maInput}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder={t('models.antigravityCodePlaceholder')}
                  aria-label={t('models.antigravityCodeAria')}
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                />
                <div className={maActions}>
                  <Button type="submit" variant="primary" className={rowBtn} disabled={busy || !code.trim()}>
                    {busy ? t('models.connecting') : t('models.finishConnecting')}
                  </Button>
                  <Button asChild variant="ghost" className={rowBtn}>
                    <a href={url} target="_blank" rel="noreferrer noopener">
                      {t('models.reopenSignIn')}
                    </a>
                  </Button>
                </div>
              </form>
            )}
            <FieldError>{localError}</FieldError>
          </>
        }
      />
    )
  }

  const models = status.models ?? []
  const supported = models.find((m) => m.id === status.model)?.efforts
  const effortOptions = status.effort ? reasoningEffortOptions(status.effort, supported) : []
  const baseSub = status.managed ? t('models.antigravityCloudShort') : t('models.antigravityShort')
  const modelControl =
    !status.managed && models.length > 0 ? (
      <ModelSelect
        name={t('models.antigravityName')}
        models={models}
        model={status.model}
        onModel={(model) =>
          void page.act(
            null,
            () => api.setAntigravity({ model }),
            () => posthog.capture('agent_model_changed', { kind: 'antigravity-cloud', model }),
          )
        }
        {...(status.effort && effortOptions.length
          ? {
              effort: status.effort,
              onEffort: (effort: string) =>
                page.act(
                  null,
                  () => api.setAntigravity({ effort }),
                  () => posthog.capture('agent_effort_changed', { kind: 'antigravity-cloud', effort }),
                ),
              efforts: effortOptions.map((e) => {
                const labels = isReasoningEffort(e.id) ? EFFORT_LABELS[e.id] : undefined
                return {
                  id: e.id,
                  name: labels ? t(labels.name) : e.name,
                  blurb: labels ? t(labels.blurb) : t('models.effortServerDefault'),
                }
              }),
            }
          : {})}
        disabled={busy}
      />
    ) : status.defaultModel ? (
      <span className="block truncate text-right text-label text-ink-faint max-md:text-left">
        {status.defaultModel}
      </span>
    ) : null

  return (
    <ConnectionRow
      mark={<AppIcon brand="gemini" />}
      name={t('models.antigravityName')}
      sub={status.tier ? `${baseSub} · ${status.tier}` : baseSub}
      state={status.enabled ? 'on' : 'off'}
      isDefault={page.isDefault('antigravity-cloud')}
      busy={busy}
      model={modelControl}
      onToggle={
        status.managed
          ? undefined
          : (enabled) =>
              void page.act(
                null,
                () => api.setAntigravity({ enabled }),
                () => posthog.capture('model_account_toggled', { kind: 'antigravity-cloud', enabled }),
              )
      }
      onMakeDefault={() => void page.makeDefault('antigravity-cloud')}
      onDisconnect={
        status.managed
          ? undefined
          : () =>
              void page.act(
                null,
                () => api.disconnectAntigravity(),
                () => posthog.capture('model_account_disconnected', { kind: 'antigravity-cloud' }),
              )
      }
    />
  )
}

import type { ReactNode } from 'react'
import type { MetaPullStep, PullStep } from '../../../shared/automations'
import { useT } from '@/lib/i18n'
import { clientIntegrations } from '../../integrations'
import { navigate } from '../../lib/navigate'
import { MetaTile } from '../AutomateShell'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { StatusLabel } from '../ui/status-label'
import { CanvasPicker } from './CanvasPicker'
import { NodeFrame, RemoveStep, type StepNodeProps } from './NodeFrame'

/** Brings designs or readings in from another product. */
export function PullNode({ step, ...rest }: StepNodeProps<PullStep>) {
  return step.provider === 'meta' ? <MetaPullNode step={step} {...rest} /> : <LinkPullNode step={step} {...rest} />
}

function MetaPullNode({ step, canvases, integrations, onChange, onRemove }: StepNodeProps<MetaPullStep>) {
  const t = useT()
  const meta = integrations?.meta
  return (
    <NodeFrame>
      <PullHeader
        tile={<MetaTile size={24} />}
        source={t('automations.pullMeta')}
        title={t('automations.adCreatives')}
        connected={meta?.connected}
        onRemove={onRemove}
      />
      {!meta ? (
        <div className="mt-2.5 text-body text-ink-faint">…</div>
      ) : !meta.connected ? (
        <ConnectRow label={t('automations.connectMeta')} />
      ) : (
        <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2.5">
          {/* an unset account is '' — Radix shows the placeholder for it */}
          <Select value={step.accountId} onValueChange={(accountId) => onChange({ accountId })}>
            <SelectTrigger size="sm" className="w-full" aria-label={t('automations.adAccount')}>
              <SelectValue placeholder={t('automations.adAccount')} />
            </SelectTrigger>
            <SelectContent>
              {(meta.accounts ?? []).map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name} · {a.id.replace(/^act_/, '')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={step.filter}
            onValueChange={(filter) => onChange({ filter: filter as MetaPullStep['filter'] })}
          >
            <SelectTrigger size="sm" className="w-full" aria-label={t('automations.whichAds')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">{t('automations.activeAds')}</SelectItem>
              <SelectItem value="all">{t('automations.allAds')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
      <CanvasPicker
        word={t('automations.canvasInto')}
        value={step.canvasId}
        canvases={canvases}
        onChange={(canvasId) => onChange({ canvasId })}
      />
    </NodeFrame>
  )
}

/** A pull owned by a registered integration (src/integrations), read from one link. */
function LinkPullNode({
  step,
  canvases,
  integrations,
  onChange,
  onRemove,
}: StepNodeProps<Exclude<PullStep, MetaPullStep>>) {
  const t = useT()
  const integration = clientIntegrations.find((i) => i.id === step.provider)
  const pull = integration?.automationPull
  if (!integration || !pull) {
    return (
      <NodeFrame>
        <div className="text-body text-ink-faint">No integration handles a “{step.provider}” pull.</div>
        <RemoveStep onRemove={onRemove} />
      </NodeFrame>
    )
  }
  const connected = integrations ? integration.isConnected(integrations) : undefined
  return (
    <NodeFrame>
      <PullHeader
        tile={integration.Tile && <integration.Tile size={24} />}
        source={`Pull · ${integration.name}`}
        title={integration.id === 'posthog' ? t('automations.posthogPullSubtitle') : pull.subtitle}
        connected={connected}
        onRemove={onRemove}
      />
      {connected === false ? (
        <ConnectRow label={t('automations.connectProvider', { name: integration.name })} />
      ) : (
        <Input
          aria-label={`${integration.name} link`}
          variant="well"
          className="mt-2.5 text-body"
          placeholder={pull.placeholder}
          value={step.url}
          onChange={(e) => onChange({ [pull.field]: e.target.value })}
        />
      )}
      <CanvasPicker
        word={t('automations.canvasInto')}
        value={step.canvasId}
        canvases={canvases}
        onChange={(canvasId) => onChange({ canvasId })}
      />
    </NodeFrame>
  )
}

/** `connected` is undefined until the connections have loaded. */
function PullHeader({
  tile,
  source,
  title,
  connected,
  onRemove,
}: {
  tile: ReactNode
  source: string
  title: string
  connected: boolean | undefined
  onRemove: () => void
}) {
  const t = useT()
  return (
    <div className="flex items-center gap-[9px]">
      {tile}
      <div className="min-w-0">
        <div className="text-caption text-ink-faint">{source}</div>
        <div className="text-copy font-semibold">{title}</div>
      </div>
      {connected !== undefined && (
        <StatusLabel tone={connected ? 'done' : 'muted'} className="ml-auto">
          {connected ? t('automations.connected') : t('automations.notConnected')}
        </StatusLabel>
      )}
      <RemoveStep onRemove={onRemove} />
    </div>
  )
}

function ConnectRow({ label }: { label: string }) {
  const t = useT()
  return (
    <div className="mt-2.5 flex items-center gap-3">
      <span className="text-body text-ink-soft">{t('automations.notConnectedYet')}</span>
      <Button variant="solid" size="sm" className="ml-auto h-8" onClick={() => navigate('/integrations')}>
        {label}
      </Button>
    </div>
  )
}

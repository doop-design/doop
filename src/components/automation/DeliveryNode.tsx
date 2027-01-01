import { useEffect, useState } from 'react'
import { MAX_PROMPT, type LinearStep, type SlackStep } from '../../../shared/automations'
import { useT } from '@/lib/i18n'
import { clientIntegrations } from '../../integrations'
import { api } from '../../lib/api'
import { navigate } from '../../lib/navigate'
import { PullMark } from '../AutomateShell'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { Textarea } from '../ui/textarea'
import { CanvasPicker } from './CanvasPicker'
import { NodeFrame, RemoveStep, type StepNodeProps } from './NodeFrame'

/** Sends what the steps before it made to Slack or Linear. */
export function DeliveryNode({
  step,
  canvases,
  integrations,
  onChange,
  onRemove,
}: StepNodeProps<SlackStep | LinearStep>) {
  const t = useT()
  const integration = clientIntegrations.find((i) => i.id === step.type)
  const connected = !!integrations && !!integration?.isConnected(integrations)
  return (
    <NodeFrame>
      <div className="flex items-center gap-2">
        <PullMark provider={step.type} />
        <span className="text-copy font-semibold">
          {step.type === 'slack' ? t('automations.postToSlack') : t('automations.createLinearTicket')}
        </span>
        <RemoveStep onRemove={onRemove} />
      </div>
      {integrations && !connected && (
        <Button className="mt-2" variant="solid" size="sm" onClick={() => navigate('/integrations')}>
          {t('automations.connectProvider', { name: integration?.name ?? step.type })}
        </Button>
      )}
      {step.type === 'slack' ? (
        <>
          <Input
            className="mt-2"
            aria-label={t('automations.slackChannelLabel')}
            placeholder={t('automations.slackChannelPlaceholder')}
            value={step.channelId}
            onChange={(e) => onChange({ channelId: e.target.value.trim() })}
          />
          <p className="mt-1 text-caption text-ink-faint">{t('automations.slackChannelHint')}</p>
          <Textarea
            className="mt-2"
            aria-label={t('automations.slackMessageLabel')}
            value={step.message}
            maxLength={MAX_PROMPT}
            onChange={(e) => onChange({ message: e.target.value })}
          />
        </>
      ) : (
        <LinearFields step={step} connected={connected} onChange={onChange} />
      )}
      <p className="mt-2 text-caption text-ink-faint">{t('automations.deliveryHint')}</p>
      <CanvasPicker
        word={t('automations.canvasFor')}
        value={step.canvasId}
        canvases={canvases}
        onChange={(canvasId) => onChange({ canvasId })}
      />
    </NodeFrame>
  )
}

function LinearFields({
  step,
  connected,
  onChange,
}: {
  step: LinearStep
  connected: boolean
  onChange: (patch: Partial<LinearStep>) => void
}) {
  const t = useT()
  const [teams, setTeams] = useState<{ id: string; name: string; key: string }[]>([])
  const [teamsFailed, setTeamsFailed] = useState(false)
  useEffect(() => {
    if (!connected) return
    let canceled = false
    api
      .automationLinearTeams()
      .then((list) => {
        if (!canceled) {
          setTeams(list)
          setTeamsFailed(false)
        }
      })
      .catch(() => {
        if (!canceled) setTeamsFailed(true)
      })
    return () => {
      canceled = true
    }
  }, [connected])
  return (
    <>
      <Select value={step.teamId} onValueChange={(teamId) => onChange({ teamId })}>
        <SelectTrigger className="mt-2 w-full" size="sm" aria-label={t('automations.linearTeamLabel')}>
          <SelectValue placeholder={t('automations.chooseTeam')} />
        </SelectTrigger>
        <SelectContent>
          {teams.map((team) => (
            <SelectItem key={team.id} value={team.id}>
              {team.name} · {team.key}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {teamsFailed && (
        <p role="alert" className="mt-1 text-caption text-accent-ink">
          {t('automations.loadTeamsFailed')}
        </p>
      )}
      <Input
        className="mt-2"
        aria-label={t('automations.ticketTitleLabel')}
        placeholder={t('automations.ticketTitlePlaceholder')}
        value={step.title}
        maxLength={200}
        onChange={(e) => onChange({ title: e.target.value })}
      />
      <Textarea
        className="mt-2"
        aria-label={t('automations.ticketDescriptionLabel')}
        placeholder={t('automations.ticketDescriptionPlaceholder')}
        value={step.description}
        maxLength={MAX_PROMPT}
        onChange={(e) => onChange({ description: e.target.value })}
      />
    </>
  )
}

import { AGENT_ROLES, roleById } from '../../../shared/agents'
import { AUTOMATION_EXAMPLES } from '../../../shared/automations'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { clientIntegrations } from '../../integrations'
import { MetaTile, PullMark, exampleBlurb, exampleName } from '../AutomateShell'
import { RoleMark } from '../RoleMark'
import { Button } from '../ui/button'
import { XIcon } from '../ui/icons'
import { Pressable } from '../ui/pressable'
import { Port } from './NodeFrame'

/** What a step can be, as tiles: the empty automation's first slot and, later, what "+ Add step" opens in place. */
export function StepPicker({ onPick, onCancel }: { onPick: (kind: string) => void; onCancel?: () => void }) {
  const t = useT()
  const tile =
    'flex flex-col items-start gap-2 rounded-control border border-line bg-surface px-3 pb-[11px] pt-3 shadow-card transition-colors hover:border-ink-faint focus-visible:ring-2 focus-visible:ring-brand'
  return (
    <div
      data-pan-node
      className="relative rounded-pill border-[1.5px] border-dashed border-line bg-paper-deep/60 p-3.5"
      onKeyDown={(e) => e.key === 'Escape' && onCancel?.()}
    >
      <Port side="in" dashed />
      <div className="flex items-center">
        <span className="flex-1 text-center text-copy font-semibold">{t('automations.whatShouldRun')}</span>
        {onCancel && (
          <Button
            variant="bare"
            size="icon-sm"
            className="absolute right-2 top-2 size-6 text-ink-faint hover:text-ink"
            aria-label={t('common.cancel')}
            onClick={onCancel}
          >
            <XIcon className="size-3.5" />
          </Button>
        )}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {AUTOMATION_EXAMPLES.filter((e) => e.trigger === 'approval').map((e) => (
          <Pressable focus="none" key={e.id} className={tile} onClick={() => onPick(e.id)}>
            <RoleMark role={roleById('doop', AGENT_ROLES)} size={22} />
            <b className="text-body font-medium">{exampleName(t, e)}</b>
            <span className="text-caption text-ink-soft">{exampleBlurb(t, e)}</span>
          </Pressable>
        ))}
        {(['linear', 'slack'] as const).map((provider) => (
          <Pressable focus="none" key={provider} className={tile} onClick={() => onPick(provider)}>
            <PullMark provider={provider} size={22} />
            <b className="text-body font-medium">
              {provider === 'linear' ? t('automations.createLinearTicket') : t('automations.postToSlack')}
            </b>
            <span className="text-caption text-ink-soft">{t('automations.shareResults')}</span>
          </Pressable>
        ))}
        <Pressable focus="none" className={tile} autoFocus={!!onCancel} onClick={() => onPick('pull')}>
          <MetaTile size={22} />
          <b className="text-body font-semibold">Meta Ads</b>
          <span className="text-caption text-ink-soft">{t('automations.metaPullBlurb')}</span>
        </Pressable>
        {clientIntegrations.map(
          (integration) =>
            integration.automationPull && (
              <Pressable
                key={integration.id}
                focus="none"
                className={tile}
                onClick={() => onPick(`pull:${integration.id}`)}
              >
                {integration.Tile && <integration.Tile size={22} />}
                <b className="text-body font-semibold">{integration.name}</b>
                <span className="text-caption text-ink-soft">
                  {integration.id === 'posthog' ? t('automations.posthogPullBlurb') : integration.automationPull.blurb}
                </span>
              </Pressable>
            ),
        )}
        <Pressable focus="none" className={tile} onClick={() => onPick('agent')}>
          <span className="flex">
            {AGENT_ROLES.slice(0, 4).map((r, i) => (
              <RoleMark key={r.id} role={r} size={22} className={cn(i > 0 && '-ml-1.5 ring-[1.5px] ring-surface')} />
            ))}
          </span>
          <b className="text-body font-semibold">{t('automations.agentTask')}</b>
          <span className="text-caption text-ink-soft">{t('automations.agentTaskBlurb')}</span>
        </Pressable>
      </div>
    </div>
  )
}

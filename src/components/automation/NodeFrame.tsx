import type { ReactNode } from 'react'
import type { IntegrationsStatus } from '../../../shared/api/integrations'
import type { Step } from '../../../shared/automations'
import type { CanvasMeta } from '../../../shared/types'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n'
import { Button } from '../ui/button'
import { XIcon } from '../ui/icons'
import { Tooltip } from '../ui/tooltip'

export interface StepNodeProps<S extends Step> {
  step: S
  canvases: CanvasMeta[]
  integrations: IntegrationsStatus | null
  onChange: (patch: Partial<Step>) => void
  onRemove: () => void
}

/** A node of the chain, with a port on each side an edge can meet it. `first` starts the chain. */
export function NodeFrame({ first = false, children }: { first?: boolean; children: ReactNode }) {
  return (
    <div
      data-pan-node
      className={cn(
        'relative rounded-pill border border-line bg-surface px-3.5 py-3 shadow-card',
        first && 'border-ink',
      )}
    >
      {!first && <Port side="in" />}
      <Port side="out" />
      {children}
    </div>
  )
}

export function Port({ side, dashed }: { side: 'in' | 'out'; dashed?: boolean }) {
  return (
    <span
      className={cn(
        'absolute left-1/2 z-10 size-3 -translate-x-1/2 rounded-full border-[1.5px] bg-surface',
        side === 'in' ? '-top-[7px]' : '-bottom-[7px]',
        dashed ? 'border-dashed border-ink-faint' : 'border-ink',
      )}
      aria-hidden
    />
  )
}

export function Edge() {
  return <div className="mx-auto h-11 w-px bg-ink-ghost" aria-hidden />
}

export function RemoveStep({ onRemove }: { onRemove: () => void }) {
  const t = useT()
  return (
    <Tooltip label={t('automations.removeStep')} side="left">
      <Button
        variant="bare"
        size="icon-sm"
        className="ml-auto size-6 text-ink-faint hover:text-accent-ink"
        aria-label={t('automations.removeStep')}
        onClick={onRemove}
      >
        <XIcon className="size-3.5" />
      </Button>
    </Tooltip>
  )
}

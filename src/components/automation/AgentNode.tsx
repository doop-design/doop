import { useRef } from 'react'
import { roleById, roleName } from '../../../shared/agents'
import { MAX_NAME, MAX_PROMPT, type AgentStep } from '../../../shared/automations'
import { useT, type PlainMessageKey, type Translate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useCanvasRoster } from '../../hooks/use-roster'
import { RoleMark } from '../RoleMark'
import { useSkillMenu } from '../SkillMenu'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Textarea } from '../ui/textarea'
import { CanvasPicker } from './CanvasPicker'
import { NodeFrame, RemoveStep, type StepNodeProps } from './NodeFrame'

/* a role's one-liner in the app's language; the role's name is its identity */
const ROLE_BLURB: Record<string, PlainMessageKey> = {
  doop: 'automations.roleBlurbDoop',
  ux: 'automations.roleBlurbUx',
  copy: 'automations.roleBlurbCopy',
  brand: 'automations.roleBlurbBrand',
  a11y: 'automations.roleBlurbA11y',
  polish: 'automations.roleBlurbPolish',
}

function roleBlurb(t: Translate, id: string, fallback: string): string {
  const key = ROLE_BLURB[id]
  return key ? t(key) : fallback
}

/** A brief for one agent. The step's canvas decides which custom agents and skills there are. */
export function AgentNode({ step, canvases, onChange, onRemove }: StepNodeProps<AgentStep>) {
  const t = useT()
  const roles = step.roles
  const roster = useCanvasRoster(step.canvasId || undefined)
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const skillMenu = useSkillMenu({
    from: step.canvasId ? { canvasId: step.canvasId } : undefined,
    text: step.prompt,
    setText: (prompt) => onChange({ prompt }),
    inputRef: promptRef,
  })
  return (
    <NodeFrame>
      <div className="flex items-center gap-[9px]">
        <RoleMark role={roleById(roles[0], roster)} size={24} />
        <div className="min-w-0 flex-1">
          <div className="text-caption text-ink-faint">{t('automations.agentTask')}</div>
          <Input
            value={step.title}
            maxLength={MAX_NAME}
            aria-label={t('automations.taskTitle')}
            variant="bare"
            inputSize="auto"
            placeholder={t('automations.untitledTask')}
            className="w-full text-copy font-semibold desktop:text-copy"
            onChange={(e) => onChange({ title: e.target.value })}
          />
        </div>
        <RemoveStep onRemove={onRemove} />
      </div>
      <div className="relative mt-2.5">
        {skillMenu.menu}
        <Textarea
          ref={promptRef}
          className="min-h-[74px] w-full rounded-control px-[11px] py-2.5 text-copy desktop:text-copy"
          value={step.prompt}
          maxLength={MAX_PROMPT}
          placeholder={t('automations.agentPromptPlaceholder')}
          {...skillMenu.inputProps}
          onKeyDown={skillMenu.onKeyDown}
        />
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1">
        {roster.map((role) => {
          const on = roles[0] === role.id
          return (
            <Button
              key={role.id}
              variant="ghost"
              size="sm"
              role="radio"
              aria-checked={on}
              className={cn(
                'gap-1 rounded-full px-2 py-1 text-caption text-ink-soft hover:border-ink-soft hover:bg-transparent',
                on && 'border-ink bg-ink text-paper hover:border-ink hover:bg-ink hover:text-paper',
              )}
              title={roleBlurb(t, role.id, role.blurb)}
              onClick={() => onChange({ roles: [role.id] })}
            >
              <RoleMark role={role} size={13} />
              {role.name}
            </Button>
          )
        })}
      </div>
      <p className="mt-2 text-caption text-ink-faint">
        {t('automations.picksUp', { role: roleName(roles[0], roster) })}
      </p>
      <CanvasPicker
        word={t('automations.canvasOn')}
        value={step.canvasId}
        canvases={canvases}
        onChange={(canvasId) => onChange({ canvasId })}
      />
    </NodeFrame>
  )
}

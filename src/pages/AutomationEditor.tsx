import { useState } from 'react'
import { MAX_STEPS } from '../../shared/automations'
import { useT } from '@/lib/i18n'
import { AutomationBar } from '../components/automation/AutomationBar'
import {
  withExample,
  withStep,
  withStepChanged,
  withTrigger,
  withoutStep,
} from '../components/automation/automationDraft'
import { ExampleList } from '../components/automation/ExampleList'
import { Edge } from '../components/automation/NodeFrame'
import { RunsButton } from '../components/automation/RunsButton'
import { RunsPanel } from '../components/automation/RunsPanel'
import { StepNode } from '../components/automation/StepNode'
import { StepPicker } from '../components/automation/StepPicker'
import { useAutomation } from '../components/automation/useAutomation'
import { useAutomationKeys } from '../components/automation/useAutomationKeys'
import { usePan } from '../components/automation/usePan'
import { useRunsOpen } from '../components/automation/useRunsOpen'
import { WhenNode } from '../components/automation/WhenNode'
import { Button } from '../components/ui/button'
import { Skeleton } from '../components/ui/skeleton'
import { Toast } from '../components/ui/toast'
import { navigate } from '../lib/navigate'

/**
 * One automation, in the canvas screen's chrome rather than the dashboard's: what starts it and its steps as a short
 * vertical chain of nodes, with its runs beside it. Every step names its canvas: that is where the work lands, not a
 * step of its own.
 */
export function AutomationEditor({ automationId }: { automationId: string }) {
  const t = useT()
  const editor = useAutomation(automationId)
  const { automation, draft, canvases, integrations, incomplete, edit, save, runNow } = editor
  const [adding, setAdding] = useState(false)
  const [runsOpen, setRunsOpen] = useRunsOpen()
  const { ground, layer } = usePan()
  const canRun = automation?.enabled && !incomplete && !editor.runningNow && !editor.saving
  useAutomationKeys({ save, run: canRun ? runNow : undefined })

  const watched = draft?.trigger.type === 'approval' ? draft.trigger.canvasId : undefined
  const stepCanvases = watched === undefined ? canvases : canvases.filter((c) => c.id === watched)

  return (
    <div className="fixed inset-x-0 bottom-0 top-[var(--app-inset,0px)] flex flex-col">
      <AutomationBar {...editor} />
      <div
        ref={ground}
        className="relative flex-1 touch-none overflow-hidden [background:radial-gradient(circle,var(--dot)_1.2px,transparent_1.2px)_0_0/26px_26px,var(--paper)]"
      >
        {editor.missing ? (
          <div className="mx-auto max-w-[360px] pt-14 text-center">
            <p className="text-copy text-ink-soft">{t('automations.missing')}</p>
            <Button variant="ghost" className="mt-3" onClick={() => navigate('/automations')}>
              {t('automations.backToAutomations')}
            </Button>
          </div>
        ) : !draft || !automation ? (
          <div className="mx-auto flex w-[360px] flex-col gap-11 pt-14">
            <Skeleton shape="card" />
            <Skeleton index={1} shape="card" />
          </div>
        ) : (
          <>
            <div ref={layer} className="relative h-full will-change-transform">
              <div className="relative mx-auto flex w-[360px] flex-col pb-24 pt-14">
                <WhenNode
                  schedule={draft.schedule}
                  onChange={(schedule) => edit((d) => ({ ...d, schedule }))}
                  trigger={draft.trigger}
                  canvases={canvases}
                  onTriggerChange={(trigger) => edit((d) => withTrigger(d, trigger))}
                />
                {draft.steps.map((step) => (
                  <div key={step.id} className="flex flex-col">
                    <Edge />
                    <StepNode
                      step={step}
                      canvases={stepCanvases}
                      integrations={integrations}
                      onChange={(patch) => edit((d) => withStepChanged(d, step.id, patch))}
                      onRemove={() => edit((d) => withoutStep(d, step.id))}
                    />
                  </div>
                ))}
                {draft.steps.length === 0 || adding ? (
                  <>
                    <Edge />
                    <StepPicker
                      onPick={(kind) => {
                        edit((d) => withStep(d, kind))
                        setAdding(false)
                      }}
                      onCancel={draft.steps.length > 0 ? () => setAdding(false) : undefined}
                    />
                  </>
                ) : (
                  <Button
                    variant="bare"
                    disabled={draft.steps.length >= MAX_STEPS}
                    className="mt-5 justify-center text-body font-semibold text-ink-faint hover:bg-transparent hover:text-ink"
                    onClick={() => setAdding(true)}
                  >
                    {t('automations.addStep')}
                  </Button>
                )}
                {incomplete && draft.steps.length > 0 && (
                  <p className="mt-3 text-center text-label text-ink-faint">
                    {t('automations.reasonToTurnOn', { reason: incomplete })}
                  </p>
                )}
              </div>
              {draft.steps.length === 0 && <ExampleList onPick={(example) => edit((d) => withExample(d, example))} />}
            </div>
            {draft.steps.length > 0 && (
              <div data-pan-stop className="contents">
                {runsOpen ? (
                  <RunsPanel
                    automation={automation}
                    canvases={canvases}
                    dirty={editor.dirty}
                    onRunNow={runNow}
                    onClose={() => setRunsOpen(false)}
                  />
                ) : (
                  <RunsButton lastRun={automation.lastRun} onOpen={() => setRunsOpen(true)} />
                )}
              </div>
            )}
          </>
        )}
      </div>
      {editor.toast && <Toast>{editor.toast}</Toast>}
    </div>
  )
}

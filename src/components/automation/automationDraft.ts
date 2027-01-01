import {
  AUTOMATION_EXAMPLES,
  MAX_STEPS,
  exampleTrigger,
  type Automation,
  type AutomationExample,
  type AutomationTrigger,
  type Step,
} from '../../../shared/automations'

/** A draft is the automation minus what the server owns. */
export type Draft = Pick<Automation, 'name' | 'schedule' | 'steps' | 'trigger'>

export function draftOf({ name, trigger, schedule, steps }: Draft): Draft {
  return { name, trigger, schedule, steps }
}

export function sameDraft(a: Draft, b: Draft): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function newStepId(steps: Step[]): string {
  let n = steps.length + 1
  while (steps.some((s) => s.id === `s${n}`)) n++
  return `s${n}`
}

/** `kind` is an example's id, `pull:<integration>` or a step type. */
function newStep({ steps, trigger }: Draft, kind: string): Step {
  const id = newStepId(steps)
  const canvasId = trigger.type === 'approval' ? trigger.canvasId : (steps.at(-1)?.canvasId ?? '')
  const preset = AUTOMATION_EXAMPLES.find((e) => e.id === kind)?.steps[0]
  if (preset) return { ...preset, id, canvasId }
  if (kind === 'slack')
    return {
      id,
      type: 'slack',
      canvasId,
      channelId: '',
      message: 'Approved designs are ready. Here are the designs and workflow results.',
    }
  if (kind === 'linear')
    return { id, type: 'linear', canvasId, teamId: '', title: 'Follow up on approved designs', description: '' }
  if (kind === 'pull') return { id, type: 'pull', provider: 'meta', accountId: '', filter: 'active', canvasId }
  if (kind.startsWith('pull:'))
    return { id, type: 'pull', provider: kind.slice('pull:'.length), url: '', canvasId } as Step
  return { id, type: 'agent', title: '', prompt: '', roles: ['doop'], canvasId }
}

export function withStep(draft: Draft, kind: string): Draft {
  return draft.steps.length >= MAX_STEPS ? draft : { ...draft, steps: [...draft.steps, newStep(draft, kind)] }
}

export function withStepChanged(draft: Draft, id: string, patch: Partial<Step>): Draft {
  return { ...draft, steps: draft.steps.map((s) => (s.id === id ? ({ ...s, ...patch } as Step) : s)) }
}

export function withoutStep(draft: Draft, id: string): Draft {
  return { ...draft, steps: draft.steps.filter((s) => s.id !== id) }
}

/** An approval workflow works on the canvas it watches. */
export function withTrigger(draft: Draft, trigger: AutomationTrigger): Draft {
  if (trigger.type !== 'approval') return { ...draft, trigger }
  return { ...draft, trigger, steps: draft.steps.map((s) => ({ ...s, canvasId: trigger.canvasId })) }
}

export function withExample(draft: Draft, example: AutomationExample): Draft {
  return {
    name: draft.name === 'Untitled automation' ? example.name : draft.name,
    schedule: { ...example.schedule, tz: draft.schedule.tz },
    trigger: exampleTrigger(example),
    steps: example.steps.map((s, i) => ({ ...s, id: `s${i + 1}`, canvasId: '' })),
  }
}

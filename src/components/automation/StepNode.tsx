import type { Step } from '../../../shared/automations'
import { AgentNode } from './AgentNode'
import { DeliveryNode } from './DeliveryNode'
import type { StepNodeProps } from './NodeFrame'
import { PullNode } from './PullNode'

export function StepNode({ step, ...rest }: StepNodeProps<Step>) {
  if (step.type === 'pull') return <PullNode step={step} {...rest} />
  if (step.type === 'agent') return <AgentNode step={step} {...rest} />
  return <DeliveryNode step={step} {...rest} />
}

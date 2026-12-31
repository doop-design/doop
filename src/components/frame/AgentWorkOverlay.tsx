import { memo } from 'react'
import { isReadActivity } from '../../../shared/agentPresence'
import { useAgentMotion } from '../../lib/agentMotion'
import { cn } from '../../lib/utils'

export const AgentWorkOverlay = memo(function AgentWorkOverlay({ frameId }: { frameId: string }) {
  const items = useAgentMotion((s) => s.byFrame[frameId])
  if (!items?.length) return null

  return (
    <>
      {items.map((item) => {
        const reading = isReadActivity(item.kind)
        return (
          <div
            key={item.clientId}
            data-agent-work=""
            className={cn(
              'agent-work-box pointer-events-none absolute z-[5] rounded-tag transition-[left,top,width,height,opacity] duration-slow',
              item.settling && 'agent-work-settling',
            )}
            style={
              {
                left: item.rect.x,
                top: item.rect.y,
                width: item.rect.width,
                height: item.rect.height,
                '--agent-work-color': item.color,
                borderWidth: 'calc(1.5px / var(--zoom, 1))',
                borderStyle: reading || item.settling ? 'solid' : 'dashed',
                borderColor: item.settling ? 'var(--success)' : item.color,
                backgroundColor: item.settling
                  ? 'color-mix(in srgb, var(--success) 10%, transparent)'
                  : `color-mix(in srgb, ${item.color} ${reading ? '9%' : '7%'}, transparent)`,
              } as React.CSSProperties
            }
          />
        )
      })}
    </>
  )
})

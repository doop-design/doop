import { useContext } from 'react'
import { createPortal } from 'react-dom'
import type { Frame } from '../../../shared/types'
import { actionById, runAction } from '../../lib/actions/registry'
import { toggleInteract } from '../../lib/frameInteraction'
import { useT } from '../../lib/i18n'
import { FrameLabelLayer } from '../FrameLabelLayer'
import { IconButton } from '../ui/icon-button'
import { PlayIcon, PrototypeIcon } from '../ui/icons'
import { Tooltip } from '../ui/tooltip'

/** The vertical rail beside the selected frame: interact with the live document in place, or present it. */
export function FrameInteractRail({ frame, interacting }: { frame: Frame; interacting: boolean }) {
  const t = useT()
  const labelLayer = useContext(FrameLabelLayer)
  if (!labelLayer) return null
  const label = interacting ? t('stage.interactStop') : t('stage.interact')
  return createPortal(
    <div
      data-frame-interact-rail=""
      className="pointer-events-none absolute"
      style={{
        left: `calc(var(--vx, 0px) + ${frame.x + frame.width}px * var(--zoom, 1))`,
        top: `calc(var(--vy, 0px) + ${frame.y}px * var(--zoom, 1))`,
      }}
    >
      <div className="pointer-events-auto ml-1 mt-1 flex flex-col gap-0.5 rounded-panel bg-surface p-1 shadow-float">
        <Tooltip label={label} side="right">
          <IconButton
            size="md"
            shape="round"
            variant={interacting ? 'primary' : 'quiet'}
            on={interacting}
            aria-label={label}
            data-frame-interact-toggle=""
            onClick={() => toggleInteract(frame.id)}
          >
            <PrototypeIcon size="button" />
          </IconButton>
        </Tooltip>
        <Tooltip label={t('canvas.presentFromFrame')} side="right">
          <IconButton
            size="md"
            shape="round"
            aria-label={t('canvas.presentFromFrame')}
            data-frame-present=""
            onClick={() => runAction(actionById('present'))}
          >
            <PlayIcon size="button" />
          </IconButton>
        </Tooltip>
      </div>
    </div>,
    labelLayer,
  )
}

import type { CanvasMeta } from '../../../shared/types'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { FrameThumb } from '../FramePreview'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'
import { ChevronDownIcon } from '../ui/icons'
import { Pressable } from '../ui/pressable'

/** "into ▾ Canvas" / "on ▾ Canvas": a menu of the user's canvases with
 *  their previews, in the same bordered control as the other pickers. */
export function CanvasPicker({
  word,
  value,
  canvases,
  onChange,
}: {
  word: string
  value: string
  canvases: CanvasMeta[]
  onChange: (id: string) => void
}) {
  const t = useT()
  const current = canvases.find((c) => c.id === value)
  return (
    <div className="mt-2.5 flex items-center gap-2 text-body text-ink-soft">
      <span>{word}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Pressable
            focus="none"
            className={cn(
              'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-control border border-line bg-surface px-2.5 text-copy font-semibold text-ink transition-colors hover:border-ink-faint focus-visible:ring-2 focus-visible:ring-brand',
              !current && 'font-medium text-ink-faint',
            )}
          >
            {current && <FrameThumb size="xs" frameId={current.previewFrameId} />}
            <span className="min-w-0 flex-1 truncate">{current?.name ?? t('automations.chooseCanvas')}</span>
            <ChevronDownIcon width={12} height={12} className="flex-none text-ink-faint" />
          </Pressable>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" width="lg" className="max-h-[320px] overflow-y-auto">
          {canvases.length === 0 && (
            <DropdownMenuLabel className="text-label font-normal text-ink-faint">
              {t('automations.noCanvases')}
            </DropdownMenuLabel>
          )}
          {canvases.map((c) => (
            <DropdownMenuItem
              key={c.id}
              onSelect={() => onChange(c.id)}
              className={cn(c.id === value && 'bg-paper-deep')}
            >
              <FrameThumb size="xs" frameId={c.previewFrameId} />
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

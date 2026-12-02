import { useEffect, useRef, useState } from 'react'
import { requestFrame } from '../lib/frameBridge'
import type { CustomFont } from '../../shared/fonts'
import { WEB_FONTS } from '../../shared/webFonts'
import { fontName, loadPreview } from '../lib/fontPreview'
import { useT } from '@/lib/i18n'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from './ui/command'
import { CheckIcon, ChevronDownIcon } from './ui/icons'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { Pressable } from './ui/pressable'
import { selectTriggerVariants } from './ui/select'

type FontChoice = {
  value: string
  label: string
  group: string
  preview?: string
  face?: CustomFont
  frameFace?: boolean
}

const previewFonts = WEB_FONTS.filter((font) => !['Inter', 'Geist Mono'].includes(font.family))
const previewUrl =
  'https://fonts.googleapis.com/css2?' +
  new URLSearchParams([
    ...previewFonts.map((font) => ['family', font.family]),
    ['display', 'swap'],
    ['text', previewFonts.map((font) => font.family).join(' ')],
  ]).toString()

export function FontPicker({
  frameId,
  value,
  label,
  options,
  placeholder,
  onChange,
}: {
  frameId: string
  value: string | null
  label: string
  options: FontChoice[]
  placeholder: string
  onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const t = useT()
  const searchLabel = t('inspector.searchFonts')
  useEffect(() => {
    if (open) for (const choice of options) if (choice.face) loadPreview(choice.face)
  }, [open, options])
  const current = options.find((option) => option.value === value)
  const groups = new Map<string, FontChoice[]>()
  for (const choice of options) {
    const group = groups.get(choice.group)
    if (group) group.push(choice)
    else groups.set(choice.group, [choice])
  }
  const previewByFamily = new Map(
    options
      .filter((choice) => choice.face || choice.frameFace)
      .map((choice) => [fontName(choice.value).toLowerCase(), choice]),
  )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Pressable
          role="combobox"
          aria-label={label}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            event.preventDefault()
            setOpen(true)
          }}
          className={selectTriggerVariants({ size: 'field', className: 'flex-1' })}
        >
          <span className="truncate">{current?.label ?? value ?? placeholder}</span>
          <ChevronDownIcon size="rail" />
        </Pressable>
      </PopoverTrigger>
      <PopoverContent aria-label={label} align="start" onEscapeKeyDown={(e) => e.stopPropagation()}>
        <link rel="stylesheet" href={previewUrl} />
        <Command
          label={searchLabel}
          loop
          defaultValue={value ?? undefined}
          filter={(_value, query, keywords) =>
            keywords?.[0]?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) ? 1 : 0
          }
        >
          <CommandInput placeholder={searchLabel} aria-label={searchLabel} className="placeholder:text-ink-soft" />
          <CommandList>
            <CommandEmpty className="text-ink-soft">{t('inspector.noMatchingFonts')}</CommandEmpty>
            {[...groups].map(([group, choices]) => (
              <CommandGroup key={group} heading={group} className="[&_[cmdk-group-heading]]:text-ink-soft">
                {choices.map((choice) => {
                  const family = choice.preview ?? choice.value
                  const source = previewByFamily.get(fontName(family).toLowerCase())
                  return (
                    <CommandItem
                      key={choice.value}
                      value={choice.value}
                      keywords={[choice.label]}
                      onSelect={() => {
                        onChange(choice.value)
                        setOpen(false)
                      }}
                    >
                      {source?.frameFace ? (
                        <FrameFontLabel key={family} frameId={frameId} family={family} label={choice.label} />
                      ) : (
                        <span
                          className="truncate"
                          style={{ fontFamily: source?.preview ? `${source.preview}, var(--font-ui)` : family }}
                        >
                          {choice.label}
                        </span>
                      )}
                      {value === choice.value && <CheckIcon className="ml-auto shrink-0" size="rail" />}
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

function FrameFontLabel({ frameId, family, label }: { frameId: string; family: string; label: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [sample, setSample] = useState<{ image: string; width: number } | null>(null)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    let live = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      observer.disconnect()
      void requestFrame(frameId, 'doop:font-preview', { family, label }, 5000).then((reply) => {
        if (
          live &&
          typeof reply?.image === 'string' &&
          reply.image.length < 100000 &&
          /^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(reply.image) &&
          Number.isFinite(reply.width) &&
          reply.width > 0 &&
          reply.width <= 240
        )
          setSample({ image: reply.image, width: reply.width })
      })
    })
    observer.observe(node)
    return () => {
      live = false
      observer.disconnect()
    }
  }, [frameId, family, label])
  return (
    <span ref={ref} className="truncate" style={{ fontFamily: family }}>
      {sample && (
        <span
          aria-hidden
          className="block h-5 max-w-full bg-current"
          style={{
            width: sample.width,
            maskImage: `url(${sample.image})`,
            maskSize: `${sample.width}px 20px`,
            maskRepeat: 'no-repeat',
          }}
        />
      )}
      <span className={sample ? 'sr-only' : undefined}>{label}</span>
    </span>
  )
}

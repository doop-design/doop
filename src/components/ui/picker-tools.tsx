import { useState, useMemo, useEffect, type ReactNode, type CSSProperties } from 'react'
import { IconButton } from './icon-button'
import { Segmented, SegmentedItem } from './segmented'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n'
import { parseColor } from '@/lib/colorModel'
import { loadPageColors } from '@/lib/pageColors'
import {
  isTokenName,
  nextTokenName,
  normalizeTokenName,
  resolveToken,
  sortTokens,
  tokenLabel,
  type DesignToken,
} from '../../../shared/designTokens'
import { ArrowLeftIcon, CheckIcon, EyedropperIcon, GridIcon, ListIcon, PlusIcon, SearchIcon } from './icons'

export interface ColorLibrary {
  tokens: readonly DesignToken[]
  theme?: string
  bound?: string
  onPick: (name: string) => void
  onCreate?: (name: string, value: string) => Promise<void>
}

const CHECKER: CSSProperties = {
  backgroundImage: 'conic-gradient(#d4d4d4 25%, #fff 0 50%, #d4d4d4 0 75%, #fff 0)',
  backgroundSize: '8px 8px',
}

const VIEW_KEY = 'doop:color-library-view'

export function stored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
  } catch {
    return fallback
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* Private browsing can deny localStorage writes. */
  }
}

type EyeDropperCtor = new () => { open(): Promise<{ sRGBHex: string }> }
const eyeDropper = () => (window as { EyeDropper?: EyeDropperCtor }).EyeDropper

export function PickerTools({
  library,
  color,
  children,
  pick,
  sample,
}: {
  library?: ColorLibrary
  color: string
  children: ReactNode
  pick: (css: string) => void
  sample: (hex: string) => void
}) {
  const t = useT()
  const [tab, setTab] = useState('custom')
  const [creating, setCreating] = useState(false)
  const Dropper = eyeDropper()
  if (creating && library?.onCreate)
    return (
      <>
        <IconButton aria-label={t('colorPicker.back')} onClick={() => setCreating(false)}>
          <ArrowLeftIcon size="rail" />
        </IconButton>
        <CreateToken library={library} color={color} onDone={() => setCreating(false)} />
      </>
    )
  return (
    <>
      {(library || Dropper) && (
        <div className="flex items-center gap-1">
          {library && (
            <Segmented
              className="flex-1 rounded-row bg-sub"
              value={tab}
              onValueChange={setTab}
              aria-label={t('colorPicker.dialog')}
            >
              <SegmentedItem className="px-2 sm:flex-1" value="custom">
                {t('colorPicker.custom')}
              </SegmentedItem>
              <SegmentedItem className="px-2 sm:flex-1" value="libraries">
                {t('colorPicker.libraries')}
              </SegmentedItem>
            </Segmented>
          )}
          {Dropper && (
            <IconButton
              aria-label={t('colorPicker.eyedropper')}
              onClick={() => {
                void new Dropper()
                  .open()
                  .then(({ sRGBHex }) => sample(sRGBHex))
                  .catch(() => {
                    /* Escape cancels sampling */
                  })
              }}
            >
              <EyedropperIcon size="rail" />
            </IconButton>
          )}
          {library?.onCreate && (
            <IconButton aria-label={t('colorPicker.createToken')} onClick={() => setCreating(true)}>
              <PlusIcon size="rail" />
            </IconButton>
          )}
        </div>
      )}
      {library && tab === 'libraries' ? (
        <LibraryTab library={library} />
      ) : (
        <>
          {children}
          <Swatches library={library} pick={pick} />
        </>
      )}
    </>
  )
}

function Swatches({ library, pick }: { library?: ColorLibrary; pick: (css: string) => void }) {
  const t = useT()
  const [source, setSource] = useState('page')
  const [page, setPage] = useState<string[]>([])
  useEffect(() => loadPageColors(setPage), [])
  const tokens =
    source === 'tokens' && library ? sortTokens(library.tokens.filter((token) => token.type === 'color')) : null
  return (
    <div className="border-t border-line-soft pt-2">
      {library ? (
        <Segmented
          aria-label={t('colorPicker.swatchSource')}
          className="w-fit bg-transparent p-0"
          value={source}
          onValueChange={setSource}
        >
          <SegmentedItem className="px-1.5" value="page">
            {t('colorPicker.onThisPage')}
          </SegmentedItem>
          <SegmentedItem className="px-1.5" value="tokens">
            {t('colorPicker.tokens')}
          </SegmentedItem>
        </Segmented>
      ) : (
        <span className="text-caption text-ink-soft">{t('colorPicker.onThisPage')}</span>
      )}
      {/* Keep the spectrum under the pointer when page colors finish loading. */}
      <div className="grid h-[62px] grid-cols-8 content-start gap-1.5 overflow-y-auto p-1">
        {tokens && library
          ? tokens.map((token) => (
              <SwatchButton
                key={token.name}
                label={tokenLabel(token.name)}
                css={resolveToken(library.tokens, token.name, library.theme) ?? 'transparent'}
                selected={library.bound === token.name}
                onClick={() => library.onPick(token.name)}
              />
            ))
          : page.map((css) => <SwatchButton key={css} label={css.toUpperCase()} css={css} onClick={() => pick(css)} />)}
        {!(tokens ?? page).length && (
          <p className="col-span-full text-caption text-ink-faint">
            {tokens ? t('colorPicker.noTokens') : t('colorPicker.noPageColors')}
          </p>
        )}
      </div>
    </div>
  )
}
function SwatchButton({
  label,
  css,
  onClick,
  selected,
}: {
  label: string
  css: string
  onClick: () => void
  selected?: boolean
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'aspect-square w-full rounded-tag outline-none hover:ring-2 hover:ring-line focus-visible:ring-2 focus-visible:ring-brand',
        selected && 'ring-2 ring-brand',
      )}
    >
      <span className="block size-full overflow-hidden rounded-tag inset-ring inset-ring-line" style={CHECKER}>
        <span className="block size-full" style={{ backgroundColor: css }} />
      </span>
    </button>
  )
}

function groupTokens(tokens: readonly DesignToken[]): { group: string; tokens: DesignToken[] }[] {
  const first = (token: DesignToken) => tokenLabel(token.name).split(/[-_]/)[0] ?? ''
  const counts = new Map<string, number>()
  for (const token of tokens) counts.set(first(token), (counts.get(first(token)) ?? 0) + 1)
  const groups = new Map<string, DesignToken[]>()
  for (const token of tokens) {
    const name = tokenLabel(token.name)
    const group = name.includes('-') && (counts.get(first(token)) ?? 0) > 1 ? first(token) : ''
    const list = groups.get(group)
    if (list) list.push(token)
    else groups.set(group, [token])
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : 0))
    .map(([group, list]) => ({ group, tokens: list }))
}

function LibraryTab({ library }: { library: ColorLibrary }) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [view, setView] = useState<'list' | 'grid'>(() => stored(VIEW_KEY, ['list', 'grid'] as const, 'list'))
  const colors = useMemo(() => sortTokens(library.tokens.filter((token) => token.type === 'color')), [library.tokens])
  const q = query.trim().toLowerCase()
  const matching = q ? colors.filter((token) => tokenLabel(token.name).toLowerCase().includes(q)) : colors
  const groups = groupTokens(matching)
  const swatch = (token: DesignToken) => resolveToken(library.tokens, token.name, library.theme) ?? 'transparent'
  const pickView = (next: 'list' | 'grid') => {
    setView(next)
    remember(VIEW_KEY, next)
  }
  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-1 px-2 pt-2">
        <label className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-[7px] bg-sub px-2 focus-within:bg-surface focus-within:shadow-elevation-1-focus">
          <SearchIcon size={12} className="flex-none text-ink-faint" />
          <input
            aria-label={t('colorPicker.search')}
            placeholder={t('colorPicker.search')}
            className="w-full min-w-0 bg-transparent text-label text-ink outline-none placeholder:text-ink-faint"
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <IconButton
          className="size-7"
          aria-label={t('colorPicker.listView')}
          on={view === 'list'}
          aria-pressed={view === 'list'}
          onClick={() => pickView('list')}
        >
          <ListIcon size="rail" />
        </IconButton>
        <IconButton
          className="size-7"
          aria-label={t('colorPicker.gridView')}
          on={view === 'grid'}
          aria-pressed={view === 'grid'}
          onClick={() => pickView('grid')}
        >
          <GridIcon size="rail" />
        </IconButton>
      </div>
      <div className="h-[320px] overflow-y-auto px-2 pt-1 pb-2">
        {colors.length === 0 ? (
          <p className="px-1 pt-3 text-caption text-ink-faint">{t('colorPicker.noTokens')}</p>
        ) : matching.length === 0 ? (
          <p className="px-1 pt-3 text-caption text-ink-faint">{t('colorPicker.noMatch', { query })}</p>
        ) : (
          groups.map(({ group, tokens }) => (
            <section key={group || '-'} className="pt-2">
              <h4 className="px-1 pb-1 text-caption text-ink-faint">{group || t('colorPicker.ungrouped')}</h4>
              {view === 'grid' ? (
                <div className="grid grid-cols-8 gap-1.5 px-1">
                  {tokens.map((token) => (
                    <SwatchButton
                      key={token.name}
                      label={tokenLabel(token.name)}
                      css={swatch(token)}
                      selected={library.bound === token.name}
                      onClick={() => library.onPick(token.name)}
                    />
                  ))}
                </div>
              ) : (
                <div role="listbox" aria-label={group || t('colorPicker.ungrouped')} className="flex flex-col">
                  {tokens.map((token) => {
                    const bound = library.bound === token.name
                    return (
                      <button
                        key={token.name}
                        type="button"
                        role="option"
                        aria-selected={bound}
                        onClick={() => library.onPick(token.name)}
                        className={cn(
                          'flex h-7 items-center gap-2 rounded-[7px] px-1.5 text-left hover:bg-sub',
                          bound && 'bg-sub',
                        )}
                      >
                        <span
                          className="relative size-4 flex-none overflow-hidden rounded-[4px] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.1)]"
                          style={CHECKER}
                        >
                          <span className="absolute inset-0" style={{ background: swatch(token) }} />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-label text-ink">{tokenLabel(token.name)}</span>
                        {bound && <CheckIcon size={12} className="flex-none text-ink" />}
                      </button>
                    )
                  })}
                </div>
              )}
            </section>
          ))
        )}
      </div>
    </div>
  )
}

function CreateToken({ library, color, onDone }: { library: ColorLibrary; color: string; onDone: () => void }) {
  const t = useT()
  const [name, setName] = useState(() => tokenLabel(nextTokenName(library.tokens, 'color')))
  const [value, setValue] = useState(color)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const typed = normalizeTokenName(name)
  const ready = isTokenName(typed) && CSS.supports('color', value) && parseColor(value) !== null && !busy
  return (
    <form
      className="flex flex-col gap-2 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (!ready || !library.onCreate) return
        setBusy(true)
        setError(null)
        library
          .onCreate(typed, value.trim())
          .then(onDone)
          .catch((err: unknown) =>
            setError(err instanceof Error ? err.message.replace(/^\d+\s*/, '') : t('colorPicker.createFailed')),
          )
          .finally(() => setBusy(false))
      }}
    >
      <label className="flex h-7 items-center gap-1.5 rounded-[7px] bg-sub px-2 focus-within:bg-surface focus-within:shadow-elevation-1-focus">
        <span className="w-11 flex-none text-caption text-ink-faint">{t('colorPicker.tokenName')}</span>
        <input
          aria-label={t('colorPicker.tokenName')}
          autoFocus
          className="w-full min-w-0 bg-transparent font-mono text-[11px] text-ink outline-none"
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="flex h-7 items-center gap-1.5 rounded-[7px] bg-sub px-2 text-label focus-within:bg-surface focus-within:shadow-elevation-1-focus">
        <span className="w-11 flex-none text-caption text-ink-faint">{t('colorPicker.tokenValue')}</span>
        <input
          className="min-w-0 flex-1 font-mono"
          aria-label={t('colorPicker.tokenValue')}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={busy}
        />
      </div>
      {error && <p className="text-caption text-accent-ink">{error}</p>}
      <button
        type="submit"
        disabled={!ready}
        className="h-7 rounded-[7px] bg-ink text-label font-medium text-paper disabled:opacity-30"
      >
        {busy ? t('colorPicker.creating') : t('colorPicker.create')}
      </button>
    </form>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import type { WireComponentDef } from '../../shared/components'
import type { DesignToken } from '../../shared/designTokens'
import { exportTokensAsLightDarkCss } from '../../shared/tokenCssExport'
import type { Frame } from '../../shared/types'
import {
  auditTokenUsage,
  extractElementStyles,
  generateDevCode,
  inspectBoxModel,
  type BoxModel,
  type BoxSides,
} from '../lib/devCodegen'
import { useT } from '../lib/i18n'
import { useStore } from '../lib/store'
import { cn } from '@/lib/utils'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { CheckIcon, CopyIcon, DownloadIcon } from './ui/icons'
import { Segmented, SegmentedItem } from './ui/segmented'

type CodeFormat = 'css' | 'cssModules' | 'tailwind' | 'reactTsx'

const NO_TOKENS: readonly DesignToken[] = []
const NO_COMPONENTS: readonly WireComponentDef[] = []
const COPY_RESET_MS = 1500
const fillBtn = 'h-7 rounded-row bg-sub px-2 text-label font-normal text-ink hover:bg-paper-deep phone:min-h-10'

function useCopyState(): {
  state: 'idle' | 'copied' | 'failed'
  copy: (text: string) => void
  reset: () => void
} {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  function reset() {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = null
    setState('idle')
  }

  function copy(text: string) {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    navigator.clipboard.writeText(text).then(
      () => {
        if (!mountedRef.current) return
        setState('copied')
        timerRef.current = window.setTimeout(() => {
          if (mountedRef.current) setState('idle')
        }, COPY_RESET_MS)
      },
      () => {
        if (!mountedRef.current) return
        setState('failed')
      },
    )
  }

  return { state, copy, reset }
}

function downloadCssFile(filename: string, css: string) {
  const blob = new Blob([css], { type: 'text/css;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function BoxLayer({
  label,
  sides,
  className,
  children,
}: {
  label: string
  sides: BoxSides
  className: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('relative rounded-tag px-5 py-4 text-center font-mono text-micro tabular-nums', className)}>
      <span className="absolute top-0.5 left-1.5 text-micro text-ink-faint">{label}</span>
      <span className="absolute top-0.5 left-1/2 -translate-x-1/2 text-ink">{sides.topLabel}</span>
      <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 text-ink">{sides.bottomLabel}</span>
      <span className="absolute top-1/2 left-1 -translate-y-1/2 text-ink">{sides.leftLabel}</span>
      <span className="absolute top-1/2 right-1 -translate-y-1/2 text-ink">{sides.rightLabel}</span>
      {children}
    </div>
  )
}

function BoxModelDiagram({ box }: { box: BoxModel }) {
  const t = useT()
  return (
    <BoxLayer
      label={t('inspector.devBoxMargin')}
      sides={box.margin}
      className="border border-dashed border-warning/60 bg-warning/10"
    >
      <BoxLayer label={t('inspector.devBoxBorder')} sides={box.border} className="border border-line bg-paper-deep">
        <BoxLayer
          label={t('inspector.devBoxPadding')}
          sides={box.padding}
          className="border border-dashed border-success/60 bg-success/10"
        >
          <div className="rounded-tag border border-brand/40 bg-brand/10 px-1.5 py-2 font-mono text-micro text-ink tabular-nums">
            {box.content.widthLabel} × {box.content.heightLabel}
          </div>
        </BoxLayer>
      </BoxLayer>
    </BoxLayer>
  )
}

/**
 * Dev Mode inspector panel: code generation tabs (CSS, CSS Modules, Tailwind v4, React TSX),
 * box model visualization, token coverage audit, and `light-dark()` token CSS export.
 */
export function DevModePanel({ frame, html }: { frame: Frame; html: string }) {
  const t = useT()
  const tokens = useStore((s) => s.canvas?.tokens ?? NO_TOKENS)
  const components = useStore((s) => s.canvas?.components ?? NO_COMPONENTS)
  const selectedElement = useStore((s) => s.selectedElement)
  const [format, setFormat] = useState<CodeFormat>('css')
  const [showTokensCss, setShowTokensCss] = useState(false)
  const codeCopy = useCopyState()
  const tokenCopy = useCopyState()

  const tokenNames = useMemo(() => tokens.map((token) => token.name), [tokens])
  const selectedSelector = selectedElement?.frameId === frame.id ? selectedElement.selector : undefined

  const elementStyles = useMemo(
    () => extractElementStyles(html, selectedSelector, { width: frame.width, height: frame.height }),
    [html, selectedSelector, frame.width, frame.height],
  )

  const boxModel = useMemo(() => inspectBoxModel(elementStyles), [elementStyles])

  const codegen = useMemo(
    () =>
      generateDevCode({
        html,
        styles: elementStyles,
        components,
        componentName: frame.name || 'FrameComponent',
        className: 'frame',
        tokenNames,
      }),
    [html, elementStyles, components, frame.name, tokenNames],
  )

  const activeCode = useMemo(() => {
    if (format === 'css') return codegen.css
    if (format === 'cssModules') return codegen.cssModules.css
    if (format === 'tailwind') return codegen.tailwind
    return codegen.reactTsx
  }, [format, codegen])

  const audit = useMemo(() => auditTokenUsage(html, tokenNames), [html, tokenNames])

  const tokenCss = useMemo(
    () => exportTokensAsLightDarkCss(tokens, { mode: 'light-dark', includeThemeInline: true }),
    [tokens],
  )

  const coveragePercent = Math.round(audit.coverageRatio * 100)
  const coverageTone = coveragePercent >= 80 ? 'success' : coveragePercent >= 50 ? 'banned' : 'accent'

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <section className="border-b border-line-soft px-3 py-2">
        <div className="mb-1.5 flex h-5 items-center justify-between gap-2">
          <h3 className="text-label font-normal text-ink-soft">{t('inspector.devCodeFormat')}</h3>
          <Button
            variant="bare"
            size="sm"
            className="h-6 gap-1 rounded-row px-1.5 text-caption font-normal text-ink-soft hover:bg-paper-deep hover:text-ink"
            disabled={!activeCode}
            onClick={() => codeCopy.copy(activeCode)}
          >
            {codeCopy.state === 'copied' ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
            {codeCopy.state === 'copied' ? t('common.copied') : t('inspector.devCopyCode')}
          </Button>
        </div>

        <Segmented
          value={format}
          onValueChange={(next) => {
            if (next === 'css' || next === 'cssModules' || next === 'tailwind' || next === 'reactTsx') {
              setFormat(next)
              codeCopy.reset()
            }
          }}
          aria-label={t('inspector.devCodeFormat')}
          className="mb-2 grid w-full grid-cols-2 gap-1 rounded-control p-1"
        >
          <SegmentedItem value="css" className="min-h-6 px-2 py-1 text-caption sm:flex-1">
            {t('inspector.devFormatCss')}
          </SegmentedItem>
          <SegmentedItem value="cssModules" className="min-h-6 px-2 py-1 text-caption sm:flex-1">
            {t('inspector.devFormatCssModules')}
          </SegmentedItem>
          <SegmentedItem value="tailwind" className="min-h-6 px-2 py-1 text-caption sm:flex-1">
            {t('inspector.devFormatTailwind')}
          </SegmentedItem>
          <SegmentedItem value="reactTsx" className="min-h-6 px-2 py-1 text-caption sm:flex-1">
            {t('inspector.devFormatReactTsx')}
          </SegmentedItem>
        </Segmented>

        {activeCode ? (
          <pre className="max-h-[240px] overflow-auto rounded-control bg-code p-2.5 font-mono text-micro whitespace-pre text-code-ink">
            {activeCode}
          </pre>
        ) : (
          <p className="rounded-control bg-sub px-2.5 py-2 text-caption text-ink-faint">{t('inspector.devNoCode')}</p>
        )}

        {codeCopy.state === 'failed' && (
          <p className="pt-1.5 text-caption text-accent-ink">{t('inspector.devCopyFailed')}</p>
        )}
      </section>

      <section className="border-b border-line-soft px-3 py-2">
        <h3 className="mb-1.5 flex h-5 items-center text-label font-normal text-ink-soft">
          {t('inspector.devBoxModel')}
        </h3>
        <BoxModelDiagram box={boxModel} />
      </section>

      <section className="border-b border-line-soft px-3 py-2">
        <div className="mb-1.5 flex h-5 items-center justify-between gap-2">
          <h3 className="text-label font-normal text-ink-soft">{t('inspector.devTokenAudit')}</h3>
          <Badge tone={coverageTone}>{t('inspector.devTokenCoverage', { percent: coveragePercent })}</Badge>
        </div>

        <div className="mb-2 h-1.5 overflow-hidden rounded-pill bg-paper-deep">
          <div
            className={cn(
              'h-full rounded-pill transition-[width]',
              coveragePercent >= 80 ? 'bg-success' : coveragePercent >= 50 ? 'bg-warning' : 'bg-accent-ink',
            )}
            style={{ width: `${coveragePercent}%` }}
          />
        </div>

        <div className="flex flex-wrap gap-1.5 text-caption text-ink-soft">
          <span>{t('inspector.devTokensBound', { count: audit.boundCount })}</span>
          <span className="text-ink-ghost">·</span>
          <span>{t('inspector.devTokensHardcoded', { count: audit.hardcodedCount })}</span>
          {audit.unknownTokens.length > 0 && (
            <>
              <span className="text-ink-ghost">·</span>
              <span className="text-warning-ink">
                {t('inspector.devTokensUnknown', { count: audit.unknownTokens.length })}
              </span>
            </>
          )}
        </div>

        {audit.boundTokens.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {audit.boundTokens.slice(0, 8).map((name) => (
              <Badge key={name} tone="outline" className="max-w-full truncate font-mono">
                {name}
              </Badge>
            ))}
          </div>
        )}

        {audit.hardcodedColors.length > 0 ? (
          <ul className="mt-2 space-y-1">
            {audit.hardcodedColors.slice(0, 12).map((color) => (
              <li key={color} className="flex items-center gap-1.5 rounded-row bg-sub px-2 py-1">
                <span
                  aria-hidden
                  className="size-3 flex-none rounded-tag border border-line"
                  style={{ backgroundColor: color }}
                />
                <span className="min-w-0 flex-1 truncate font-mono text-micro text-ink">{color}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-caption text-ink-faint">{t('inspector.devTokensNoneHardcoded')}</p>
        )}
      </section>

      <section className="px-3 py-2">
        <h3 className="mb-1.5 flex h-5 items-center text-label font-normal text-ink-soft">
          {t('inspector.devTokensExport')}
        </h3>
        {tokens.length === 0 ? (
          <p className="text-caption text-ink-faint">{t('inspector.devTokensEmpty')}</p>
        ) : (
          <div className="space-y-1.5">
            <div className="flex flex-wrap gap-1.5">
              <Button
                variant="bare"
                className={cn(fillBtn, 'flex-1')}
                onClick={() => setShowTokensCss((open) => !open)}
              >
                {showTokensCss ? t('inspector.devTokensHidePreview') : t('inspector.devTokensPreview')}
              </Button>
              <Button variant="bare" className={cn(fillBtn, 'gap-1')} onClick={() => tokenCopy.copy(tokenCss)}>
                {tokenCopy.state === 'copied' ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
                {tokenCopy.state === 'copied' ? t('common.copied') : t('common.copy')}
              </Button>
            </div>
            <Button
              variant="bare"
              className={cn(fillBtn, 'w-full gap-1.5')}
              onClick={() => downloadCssFile('tokens.css', tokenCss)}
            >
              <DownloadIcon className="size-3.5" />
              {t('inspector.devTokensDownload')}
            </Button>
            {tokenCopy.state === 'failed' && (
              <p className="text-caption text-accent-ink">{t('inspector.devCopyFailed')}</p>
            )}
            {showTokensCss && (
              <pre className="max-h-[200px] overflow-auto rounded-control bg-code p-2.5 font-mono text-micro whitespace-pre text-code-ink">
                {tokenCss}
              </pre>
            )}
          </div>
        )}
      </section>
    </div>
  )
}

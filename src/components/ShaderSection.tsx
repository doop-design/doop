import { useEffect, useState } from 'react'
import type { Frame } from '../../shared/types'
import { SHADER_HOST_TAGS } from '../../shared/shaderHosts'
import type * as Shaders from '../../shared/shaders'
import type { ShaderInfo, ShaderParam, ShaderParams, ShaderValue } from '../../shared/shaders'
import { requestFrame } from '../lib/frameBridge'
import { useT } from '../lib/i18n'
import { elementShader } from '../lib/layers'
import { setLayerShader } from '../lib/layerEdits'
import { useStore } from '../lib/store'
import { Button } from './ui/button'
import { MinusIcon, PlusIcon } from './ui/icons'
import { Input } from './ui/input'
import { ColorField, NumberField, PropertyRow, PropertySection, SelectField } from './ui/property-field'
import { Switch } from './ui/switch'

/**
 * The Design panel's Shader section (.context/specs/shaders.md): a shader fill behind a box, as Paper's fill
 * picker sets one. Its catalog (shared/shaders.ts, about 160 KB) loads when the section first shows, so the
 * editor's bundle does not carry it. Every change is one undo step (setLayerShader); a colour being picked is
 * previewed in the frame (`doop:shader`) and saved when the picker commits.
 */

type ShaderModule = typeof Shaders

let loading: Promise<ShaderModule> | null = null

function useShaderModule(wanted: boolean): ShaderModule | null {
  const [mod, setMod] = useState<ShaderModule | null>(null)
  useEffect(() => {
    if (!wanted || mod) return
    let live = true
    loading ??= import('../../shared/shaders')
    loading.then((m) => live && setMod(m)).catch(console.error)
    return () => {
      live = false
    }
  }, [wanted, mod])
  return mod
}

/** `colorBack` → `Color back`: Paper's parameter names, as its panel shows them. */
function paramLabel(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** A parameter between small bounds (0-1, -1-1, 0-4) is shown in percent: the panel's number fields step by 1. */
function inPercent(param: Extract<ShaderParam, { type: 'number' }>): boolean {
  /* an unbounded one (a world size in px, a start frame in ms) is shown as it is */
  const bounds = param.range ?? (param.min !== undefined && param.max !== undefined ? [param.min, param.max] : null)
  return !!bounds && (param.step ?? 0.01) < 1 && bounds[1] - bounds[0] <= 10
}

const isHex = (value: string) => /^#[0-9a-f]{6}$/i.test(value)

const DEFAULT_SHADER = 'mesh-gradient'

export function ShaderSection({ frame, selector, tag }: { frame: Frame; selector: string; tag: string }) {
  const t = useT()
  const current = elementShader(frame.html, selector)
  const host = SHADER_HOST_TAGS.includes(tag.toLowerCase())
  const mod = useShaderModule(host && !!current)
  if (!host) return null

  const shader = current && mod ? mod.findShader(current.shader, frame.html) : undefined
  const own = mod && current ? mod.frameShaders(frame.html) : []
  const stored: ShaderParams = (current && mod?.parseShaderParams(current.params)) || {}
  const resolved = shader && mod ? mod.resolvedParams(shader, stored) : {}

  const save = (id: string | null, params: ShaderParams | null) => {
    const info = id && mod ? mod.findShader(id, frame.html) : undefined
    const text = info && params && mod ? paramsText(mod, info, params) : null
    setLayerShader(frame, selector, id, text)
  }
  const setParam = (name: string, value: ShaderValue | undefined) => {
    if (!shader || !mod) return
    const next = { ...stored }
    if (value === undefined) delete next[name]
    else next[name] = value
    const { errors } = mod.checkShaderParams(shader, next)
    if (errors.length) {
      useStore.getState().pushNotice(errors.join('; '))
      return
    }
    save(shader.id, next)
  }
  /* a colour mid-pick shows in the frame; the picker's end puts the stored one back until it commits */
  const preview = (name: string, value: ShaderValue | null) => {
    if (!shader || !mod) return
    const params = value === null ? stored : { ...stored, [name]: value }
    void requestFrame(frame.id, 'doop:shader', {
      selector,
      shader: shader.id,
      params: paramsText(mod, shader, params),
    })
  }

  const presetName = shader?.presets.find((preset) =>
    shader.params.every(
      (param) =>
        param.type === 'image' ||
        JSON.stringify(resolved[param.name]) === JSON.stringify(mod!.resolvedParams(shader, preset.params)[param.name]),
    ),
  )?.name

  return (
    <PropertySection
      title={t('inspector.sectionShader')}
      action={
        <Button
          variant="bare"
          size="icon-sm"
          className="size-5 rounded-tag text-ink-faint hover:text-ink"
          aria-label={current ? t('inspector.removeShader') : t('inspector.addShader')}
          title={current ? t('inspector.removeShader') : t('inspector.addShader')}
          onClick={() => (current ? save(null, null) : save(DEFAULT_SHADER, null))}
        >
          {current ? <MinusIcon size="rail" /> : <PlusIcon size="rail" />}
        </Button>
      }
    >
      {current && !mod && <p className="py-1 text-caption text-ink-faint">{t('inspector.shaderLoading')}</p>}
      {current && mod && !shader && (
        <p className="py-1 text-caption text-ink-faint">{t('inspector.shaderUnknown', { name: current.shader })}</p>
      )}
      {shader && mod && (
        <>
          <PropertyRow label={t('inspector.shaderKind')}>
            <SelectField
              label={t('inspector.shaderKind')}
              value={shader.id}
              options={[
                /* the shaders agents wrote for this frame (create_shader) come first */
                ...own.map((s) => ({ value: s.id, label: s.name, group: t('inspector.shaderGroupCustom') })),
                ...mod.SHADER_CATALOG.map((s) => ({
                  value: s.id,
                  label: s.name,
                  group: s.image === 'none' ? t('inspector.shaderGroupFills') : t('inspector.shaderGroupFilters'),
                })).sort((a, b) => (a.group === b.group ? 0 : a.group === t('inspector.shaderGroupFills') ? -1 : 1)),
              ]}
              onChange={(id) => save(id, null)}
            />
          </PropertyRow>
          {shader.presets.length > 1 && (
            <PropertyRow label={t('inspector.shaderPreset')}>
              <SelectField
                label={t('inspector.shaderPreset')}
                value={presetName ?? null}
                placeholder={t('inspector.shaderCustom')}
                options={shader.presets.map((preset) => ({ value: preset.name, label: preset.name }))}
                onChange={(name) => {
                  const preset = mod.presetNamed(shader, name)
                  /* a preset keeps the element's picture */
                  if (preset) save(shader.id, { ...preset.params, ...(stored.image ? { image: stored.image } : {}) })
                }}
              />
            </PropertyRow>
          )}
          {shader.params.map((param) => (
            <ParamField
              key={param.name}
              param={param}
              value={param.type === 'image' ? stored.image : resolved[param.name]}
              onChange={(value) => setParam(param.name, value)}
              onPreview={(value) => preview(param.name, value)}
            />
          ))}
          <Button
            variant="ghost"
            size="inline"
            className="mt-2"
            onClick={() => {
              navigator.clipboard
                .writeText(mod.shaderCode(shader, stored))
                .then(() => useStore.getState().pushNotice(t('inspector.shaderCodeCopied')))
                .catch(console.error)
            }}
          >
            {t('inspector.copyShaderCode')}
          </Button>
        </>
      )}
    </PropertySection>
  )
}

function paramsText(mod: ShaderModule, shader: ShaderInfo, params: ShaderParams): string | null {
  const kept = mod.changedParams(shader, params)
  return Object.keys(kept).length ? mod.shaderParamsText(shader, kept) : null
}

function ParamField({
  param,
  value,
  onChange,
  onPreview,
}: {
  param: ShaderParam
  value: ShaderValue | undefined
  onChange: (value: ShaderValue | undefined) => void
  onPreview: (value: ShaderValue | null) => void
}) {
  const t = useT()
  const label = paramLabel(param.name)
  switch (param.type) {
    case 'number': {
      const percent = inPercent(param)
      const scale = percent ? 100 : 1
      const shown = typeof value === 'number' ? Math.round(value * scale * 10) / 10 : null
      const [lo, hi] = param.range ?? [param.min, param.max]
      return (
        <PropertyRow label={label}>
          <NumberField
            label={label}
            value={shown}
            unit={percent ? '%' : ''}
            min={param.min === undefined ? -Infinity : param.min * scale}
            max={param.max === undefined ? Infinity : param.max * scale}
            slider={lo !== undefined && hi !== undefined ? [lo * scale, hi * scale] : undefined}
            onCommit={(v) => onChange(Math.round((v / scale) * 10000) / 10000)}
          />
        </PropertyRow>
      )
    }
    case 'color':
      return (
        <PropertyRow label={label}>
          <ColorField
            label={label}
            value={typeof value === 'string' && isHex(value) ? value : null}
            placeholder={typeof value === 'string' ? value : undefined}
            onPickerPreview={(color) => onPreview(color)}
            onCommit={(color) => onChange(color ?? undefined)}
          />
        </PropertyRow>
      )
    case 'colors': {
      const colors = Array.isArray(value) ? value : param.default
      const setAt = (i: number, color: string | null) =>
        onChange(color === null ? colors.filter((_, j) => j !== i) : colors.map((c, j) => (j === i ? color : c)))
      return (
        <PropertyRow label={label}>
          <div className="flex flex-col gap-1">
            {colors.map((color, i) => (
              <div key={i} className="flex items-center gap-1">
                <ColorField
                  className="min-w-0 flex-1"
                  label={`${label} ${i + 1}`}
                  value={isHex(color) ? color : null}
                  placeholder={color}
                  onPickerPreview={(c) => onPreview(c === null ? null : colors.map((x, j) => (j === i ? c : x)))}
                  onCommit={(c) => c && setAt(i, c)}
                />
                {colors.length > 1 && (
                  <Button
                    variant="bare"
                    size="icon-sm"
                    className="size-5 shrink-0 rounded-tag text-ink-faint hover:text-ink"
                    aria-label={t('inspector.removeShaderColor')}
                    title={t('inspector.removeShaderColor')}
                    onClick={() => setAt(i, null)}
                  >
                    <MinusIcon size="rail" />
                  </Button>
                )}
              </div>
            ))}
            {colors.length < param.max && (
              <Button
                variant="ghost"
                size="inline"
                className="self-start"
                onClick={() => onChange([...colors, colors.at(-1) ?? '#ffffff'])}
              >
                {t('inspector.addShaderColor')}
              </Button>
            )}
          </div>
        </PropertyRow>
      )
    }
    case 'enum':
      return (
        <PropertyRow label={label}>
          <SelectField
            label={label}
            value={typeof value === 'string' ? value : param.default}
            options={param.options.map((option) => ({ value: option, label: paramLabel(option) }))}
            onChange={(option) => onChange(option)}
          />
        </PropertyRow>
      )
    case 'boolean':
      return (
        <PropertyRow label={label}>
          <Switch
            size="sm"
            aria-label={label}
            className="justify-self-end data-[state=checked]:bg-ink"
            checked={value === true}
            onCheckedChange={(on) => onChange(on)}
          />
        </PropertyRow>
      )
    case 'image':
      return <ImageParam label={label} value={typeof value === 'string' ? value : ''} onChange={onChange} />
  }
}

/** A picture by URL: an /a/ upload or a /photos/ photo, which every render and export can load. */
function ImageParam({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: ShaderValue | undefined) => void
}) {
  const t = useT()
  const [draft, setDraft] = useState(value)
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    setDraft(value)
  }
  const commit = () => {
    const next = draft.trim()
    if (next !== value) onChange(next || undefined)
  }
  return (
    <PropertyRow label={label}>
      <Input
        aria-label={label}
        className="h-[26px] text-caption"
        placeholder={t('inspector.shaderImagePlaceholder')}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
        }}
      />
    </PropertyRow>
  )
}

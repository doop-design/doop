import { useState } from 'react'
import {
  aliasOf,
  frameTheme,
  resolveToken,
  tokenLabel,
  type DesignToken,
  type TokenType,
} from '../../../shared/designTokens'
import type { Frame } from '../../../shared/types'
import { commonValue } from '../../lib/cssValues'
import type { ElementInfo, StylePatch } from '../../lib/frameBridge'
import { useStore } from '../../lib/store'
import type { FieldToken } from '../ui/property-field'
import type { PaintInfo } from './paint'
import type { ColorLibrary } from '../ui/picker-tools'
import { createFieldToken, TokenMenu } from './TokenMenu'

/** The token an inline value binds its property to, if any. */
function boundToken(value: string | undefined, tokens: readonly DesignToken[]): DesignToken | undefined {
  const name = aliasOf(value ?? '')
  return name ? tokens.find((token) => token.name === name) : undefined
}

/** The bound token's name and value in the frame's theme. */
function fieldToken(
  token: DesignToken | undefined,
  tokens: readonly DesignToken[],
  theme: string | undefined,
  actions: Pick<FieldToken, 'onDetach' | 'onPick' | 'picking'>,
): FieldToken | undefined {
  if (!token) return undefined
  const value = resolveToken(tokens, token.name, theme)
  return {
    name: tokenLabel(token.name),
    value,
    ...actions,
  }
}

/* a stable empty list, so a canvas without tokens does not re-render the panel on every store update */
export const NO_TOKENS: readonly DesignToken[] = []

export function colorLibrary(
  { canvasId, html }: { canvasId: string; html?: string },
  tokens: readonly DesignToken[],
  bound: string | undefined,
  literal: string | null,
  onPick: (name: string) => void,
  onDetach: () => void,
): ColorLibrary {
  return {
    tokens,
    theme: html ? (frameTheme(html) ?? undefined) : undefined,
    bound,
    literal,
    onPick,
    onDetach,
    onCreate: (name, value) => createFieldToken(canvasId, name, 'color', value),
  }
}

/** What a field's token binding reads and writes when that is not one property by its name:
 *  the two sides of an axis, or the gap along whichever way each picked layer runs. */
interface TokenTarget<T> {
  /** names the field among the panel's others */
  key: string
  value: (info: T) => string | undefined
  bind: (info: T, value: string) => StylePatch
  detach: (info: T) => StylePatch
}

/** The token a field shows in place of its value (`chip`), and the menu that picks one (`menu`). */
export function useTokenFields<T extends PaintInfo>(
  frame: Frame,
  selection: T[],
  apply: (patch: (info: T) => StylePatch) => void,
) {
  const tokens = useStore((state) => state.canvas?.tokens ?? NO_TOKENS)
  const theme = frameTheme(frame.html) ?? undefined
  /* the field whose token menu is open: its button or the bound token's name opens it */
  const [picking, setPicking] = useState<string | null>(null)
  const boundTo = (target: TokenTarget<T>) =>
    commonValue(selection, (info) => boundToken(target.value(info), tokens)) ?? undefined
  const targetField = (target: TokenTarget<T>, types: readonly TokenType[], literal: (info: T) => string | null) => {
    const bound = boundTo(target)
    const onDetach = () => apply(target.detach)
    return {
      token: fieldToken(bound, tokens, theme, {
        onDetach,
        onPick: () => setPicking(target.key),
        picking: picking === target.key,
      }),
      trailing: (
        <TokenMenu
          canvasId={frame.canvasId}
          types={types}
          tokens={tokens}
          theme={theme}
          literal={commonValue(selection, literal)}
          bound={bound}
          open={picking === target.key}
          onOpenChange={(open) => setPicking(open ? target.key : null)}
          onPick={(name) => apply((info) => target.bind(info, `var(${name})`))}
          onDetach={onDetach}
        />
      ),
    }
  }
  const propertyTarget = (
    property: string,
    literal: (info: T) => string | null,
    /** written with the binding: the side effects the literal control has */
    extra: StylePatch = {},
  ): TokenTarget<T> => ({
    key: property,
    value: (info) => ({ ...info.inline, ...info.vector?.inline })[property],
    bind: (_, value) => ({ [property]: value, ...extra }),
    detach: (info) => ({ [property]: property === 'fill' && info.vector ? info.vector.fill : literal(info) }),
  })
  const chip = (property: string, literal: (info: T) => string | null) =>
    targetField(propertyTarget(property, literal), [], literal).token
  const menu = (
    property: string,
    types: readonly TokenType[],
    literal: (info: T) => string | null,
    extra?: StylePatch,
  ) => targetField(propertyTarget(property, literal, extra), types, literal).trailing
  const colors = (
    property: string,
    literal: (info: T) => string | null,
    extra: StylePatch = {},
    createLiteral = literal,
  ) => {
    const target = propertyTarget(property, literal, extra)
    return colorLibrary(
      frame,
      tokens,
      boundTo(target)?.name,
      commonValue(selection, createLiteral),
      (name) => apply((info) => target.bind(info, `var(${name})`)),
      () => apply(target.detach),
    )
  }
  return { chip, menu, colors, targetField, tokens }
}

export type TokenFields = ReturnType<typeof useTokenFields<ElementInfo>>

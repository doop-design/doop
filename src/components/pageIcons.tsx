import type { PageIconName } from '../../shared/pageLook'
import type { PlainMessageKey } from '../lib/i18n'
import {
  ArrowBigRightIcon,
  BarChartIcon,
  CircleCheckIcon,
  CircleXIcon,
  DiscardedIcon,
  DraftingCompassIcon,
  EditModeIcon,
  HelpIcon,
  ImagesIcon,
  InfoIcon,
  LineChartIcon,
  LockIcon,
  PageIcon,
  PieChartIcon,
  PresentationIcon,
  SplineIcon,
  SwatchBookIcon,
  TableIcon,
} from './ui/icons'

type Glyph = typeof PageIcon

/** Each page icon's glyph and the name a screen reader hears, in the order
 *  the picker shows them (shared/pageLook.ts lists the names, Paper's own). */
export const PAGE_ICON_GLYPHS: Record<PageIconName, { Glyph: Glyph; label: PlainMessageKey }> = {
  arrow: { Glyph: ArrowBigRightIcon, label: 'panels.pageIconArrow' },
  padlock: { Glyph: LockIcon, label: 'panels.pageIconPadlock' },
  check: { Glyph: CircleCheckIcon, label: 'panels.pageIconCheck' },
  cross: { Glyph: CircleXIcon, label: 'panels.pageIconCross' },
  info: { Glyph: InfoIcon, label: 'panels.pageIconInfo' },
  question: { Glyph: HelpIcon, label: 'panels.pageIconQuestion' },
  design: { Glyph: EditModeIcon, label: 'panels.pageIconDesign' },
  vector: { Glyph: SplineIcon, label: 'panels.pageIconVector' },
  images: { Glyph: ImagesIcon, label: 'panels.pageIconImages' },
  table: { Glyph: TableIcon, label: 'panels.pageIconTable' },
  presentation: { Glyph: PresentationIcon, label: 'panels.pageIconPresentation' },
  blueprint: { Glyph: DraftingCompassIcon, label: 'panels.pageIconBlueprint' },
  swatches: { Glyph: SwatchBookIcon, label: 'panels.pageIconSwatches' },
  'bar-chart': { Glyph: BarChartIcon, label: 'panels.pageIconBarChart' },
  'line-chart': { Glyph: LineChartIcon, label: 'panels.pageIconLineChart' },
  'pie-chart': { Glyph: PieChartIcon, label: 'panels.pageIconPieChart' },
  paper: { Glyph: DiscardedIcon, label: 'panels.pageIconPaper' },
}

/** The glyph a page shows in the Pages panel: its own icon, else the plain page. */
export function pageGlyph(icon: PageIconName | undefined): Glyph {
  return icon ? PAGE_ICON_GLYPHS[icon].Glyph : PageIcon
}

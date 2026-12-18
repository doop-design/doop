import { useT } from '../lib/i18n'
import { ThemePicker } from './ThemePicker'
import { PanelLayoutPicker } from './PanelLayoutPicker'
import { CardRow, SettingsCard } from './ui/card'

/** The "Appearance" pane of /settings. The theme and the canvas panel
 *  layout are properties of this browser rather than the
 *  account — how the device looks and reads, like zoom — so nothing here
 *  touches the server. */
export function AppearanceSettings() {
  const t = useT()
  return (
    <SettingsCard>
      <CardRow label={t('settings.themeRow')}>
        <ThemePicker />
      </CardRow>
      <CardRow label={t('settings.panelsRow')}>
        <PanelLayoutPicker />
      </CardRow>
    </SettingsCard>
  )
}

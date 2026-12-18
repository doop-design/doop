import { useT } from '../lib/i18n'
import { setPromptBoxHidden, usePromptBoxHidden } from '../lib/homePreferences'
import { LanguagePicker } from './LanguagePicker'
import { CardRow, SettingsCard } from './ui/card'
import { Switch } from './ui/switch'

export function GeneralSettings() {
  const t = useT()
  const hidden = usePromptBoxHidden()
  return (
    <SettingsCard>
      <CardRow label={t('settings.languageRow')}>
        <LanguagePicker />
      </CardRow>
      <CardRow
        label={<label htmlFor="show-prompt-box">{t('settings.showPromptBox')}</label>}
        action={
          <Switch id="show-prompt-box" checked={!hidden} onCheckedChange={(checked) => setPromptBoxHidden(!checked)} />
        }
      />
    </SettingsCard>
  )
}

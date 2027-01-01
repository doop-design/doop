import { useT } from '@/lib/i18n'
import { RUN_SHORTCUT_HINT, SAVE_SHORTCUT_HINT } from '../../lib/keys'
import { BarDivider, TopBar, TopBarHome, TopBarTitle, barGhostBtn, barPrimaryBtn } from '../TopBar'
import { Button } from '../ui/button'
import { PlayIcon } from '../ui/icons'
import { Switch } from '../ui/switch'
import type { useAutomation } from './useAutomation'

/** The canvas screen's top bar: the name, on and off, Run now and Save. */
export function AutomationBar({
  automation,
  draft,
  dirty,
  saving,
  runningNow,
  incomplete,
  rename,
  setEnabled,
  runNow,
  save,
}: ReturnType<typeof useAutomation>) {
  const t = useT()
  return (
    <TopBar>
      <div className="flex min-w-0 items-center gap-1.5 max-xs:basis-full">
        <TopBarHome label={t('rail.automations')} to="/automations" />
        <TopBarTitle
          loading={!draft}
          value={draft?.name ?? ''}
          placeholder={t('automations.untitledAutomation')}
          onCommit={(name) => void rename(name)}
        />
      </div>
      {automation && (
        <div className="ml-auto flex items-center gap-2.5">
          <span className="inline-flex items-center gap-2">
            <span className="text-caption text-ink-soft">
              {automation.enabled ? t('automations.on') : t('automations.off')}
            </span>
            <Switch
              checked={automation.enabled}
              onCheckedChange={setEnabled}
              aria-label={t('automations.automationToggle')}
            />
          </span>
          <BarDivider />
          <Button
            variant="ghost"
            className={barGhostBtn}
            disabled={runningNow || !!incomplete || !automation.enabled}
            onClick={runNow}
            title={`${incomplete ? t('automations.reasonFirst', { reason: incomplete }) : t('automations.runNowTitle')} · ${RUN_SHORTCUT_HINT}`}
          >
            <PlayIcon className="size-3.5" />
            {runningNow ? t('automations.runningEllipsis') : t('automations.runNow')}
          </Button>
          <Button
            variant="primary"
            className={barPrimaryBtn}
            disabled={!dirty || saving}
            onClick={() => void save()}
            title={`${t('common.save')} · ${SAVE_SHORTCUT_HINT}`}
          >
            {saving ? t('automations.saving') : t('common.save')}
          </Button>
        </div>
      )}
    </TopBar>
  )
}

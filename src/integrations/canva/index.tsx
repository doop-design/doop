import type { ClientIntegration, SettingsCardProps } from '../index'
import { AppIcon } from '../../components/ui/brand-mark'
import { Note } from '../../components/ui/note'
import { useT } from '../../lib/i18n'
import { IntegrationCard } from '../ui'
import { CanvaImportSection } from './CanvaImport'
import { CanvaExportSection } from './CanvaExport'

function CanvaSettingsCard({ status }: SettingsCardProps) {
  const t = useT()
  const connected = status.canva?.connected === true
  return (
    <IntegrationCard
      tile={<AppIcon brand="canva" size={36} />}
      name="Canva"
      detail={t('panels.canvaDetail')}
      connected={connected}
      footnote={connected ? t('panels.canvaConnectedHint') : ''}
      actions={null}
    >
      <Note size="sm" className="block text-ink-soft">
        {t(connected ? 'panels.canvaUsesCli' : status.canva?.configured ? 'panels.canvaCliLogin' : 'panels.canvaSetUp')}
      </Note>
    </IntegrationCard>
  )
}

export const canvaIntegration: ClientIntegration = {
  id: 'canva',
  name: 'Canva',
  importSource: (t) => ({
    title: 'Canva',
    blurb: t('panels.canvaImportPicker'),
    icon: <AppIcon brand="canva" />,
  }),
  available: (status) => status.canva?.connected === true,
  disconnectCopy: 'automations.disconnect',
  isConnected: (status) => status.canva?.connected === true,
  disconnect: () => Promise.reject(new Error('Manage this Canva account in the Canva CLI on the server.')),
  SettingsCard: CanvaSettingsCard,
  ImportSection: CanvaImportSection,
  ExportSection: CanvaExportSection,
}

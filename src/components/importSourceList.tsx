import { clientIntegrations } from '@/integrations'
import { AppIcon } from './ui/brand-mark'
import type { ImportSource } from './ImportSources'
import { useT } from '@/lib/i18n'
import { useIntegrationsStatus } from '@/integrations/useIntegrationsStatus'

/** The sources the import picker offers, in order — the canvas page's modal
 *  and Home's Import button show the same list, so it lives once. */
export function useImportSources(enabled = true): {
  sources: ImportSource[]
  status: ReturnType<typeof useIntegrationsStatus>
} {
  const t = useT()
  const status = useIntegrationsStatus(enabled)
  const sources: ImportSource[] = [
    {
      id: 'website',
      title: t('panels.importWebsite'),
      blurb: t('panels.importWebsiteBlurb'),
      icon: <AppIcon brand="website" />,
    },
    ...clientIntegrations.flatMap((i) => {
      if (!i.ImportSection || !i.importSource || (i.available && (!status || !i.available(status)))) return []
      return [{ id: i.id, ...i.importSource(t) }]
    }),
    {
      id: 'liveapp',
      title: t('panels.importLiveApp'),
      blurb: t('panels.importLiveAppBlurb'),
      icon: <AppIcon brand="live-app" />,
    },
    {
      id: 'github',
      title: t('panels.importGithub'),
      blurb: t('panels.importGithubBlurb'),
      icon: <AppIcon brand="github" />,
    },
  ]
  return { sources, status }
}

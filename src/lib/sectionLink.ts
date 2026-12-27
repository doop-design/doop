import { t } from './i18n'
import { pageLink } from './pageLink'
import { pageSections } from './sectionEdits'
import { useStore } from './store'

export function sectionLink(canvasId: string, pageId: string, sectionId: string) {
  const url = new URL(pageLink(canvasId, pageId))
  url.searchParams.set('section', sectionId)
  return url.href
}

export async function copySectionLink(sectionId: string, pageId = useStore.getState().activePageId) {
  const state = useStore.getState()
  if (!state.canvas || !pageId || !pageSections(state, pageId)?.some((s) => s.id === sectionId)) return
  try {
    await navigator.clipboard.writeText(sectionLink(state.canvas.id, pageId, sectionId))
    state.pushNotice(t('stage.linkCopied'))
  } catch {
    state.pushNotice(t('stage.copyClipboardFailed'))
  }
}

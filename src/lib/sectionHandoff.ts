import { pageFrames } from '../../shared/pages'
import { handoffDesigns, replaceHandoff, sectionHandoff, type SectionHandoffStatus } from '../../shared/sectionHandoff'
import { api, ApiError, errorMessage } from './api'
import { beginMutation } from './editorMutation'
import { resourcesOf } from './frameCompose'
import { useFrameSaves } from './frameSaves'
import { t } from './i18n'
import { pageHtmlReady } from './pages'
import { canApproveOpenCanvas, useStore } from './store'

export async function saveSectionHandoff(
  pageId: string,
  sectionId: string,
  status: SectionHandoffStatus | null,
  version: string,
  note?: string,
): Promise<boolean> {
  const s = useStore.getState()
  const { canvas } = s
  const page = canvas?.pages?.find((p) => p.id === pageId)
  const section = page?.sections?.find((item) => item.id === sectionId)
  if (!canvas || !page || !section || !canApproveOpenCanvas(s)) return false
  if (!pageHtmlReady(s, pageId)) {
    s.pushNotice(t('stage.pageLoading'))
    return false
  }
  const {
    record,
    frames,
    version: current,
  } = sectionHandoff(page, section, pageFrames(canvas, pageId), handoffDesigns(resourcesOf(canvas)))
  if (version !== current) {
    s.pushNotice(t('stage.sectionConflict'))
    return false
  }
  const pending = useFrameSaves.getState().pending
  if (status && frames.some((f) => pending[f.id] || s.streams[f.id])) {
    s.pushNotice(t('stage.approvalWait'))
    return false
  }
  const mutation = beginMutation(canvas.id)
  try {
    const { handoff } = await mutation.track(api.setSectionHandoff(canvas.id, pageId, sectionId, status, version, note))
    if (!mutation.current()) return false
    // A newer room update or a concurrent section move may have beaten this response.
    const live = useStore.getState().canvas!
    const pages = live.pages?.map((p) => {
      if (p.id !== pageId || !p.sections?.some((item) => item.id === sectionId)) return p
      const latest = p.sectionHandoffs?.find((r) => r.sectionId === sectionId)
      if (latest?.approvedAt !== record?.approvedAt) return p
      return { ...p, sectionHandoffs: replaceHandoff(p, sectionId, handoff) }
    })
    useStore.setState({ canvas: { ...live, pages } })
    return true
  } catch (error) {
    if (mutation.current())
      s.pushNotice(
        error instanceof ApiError && error.status === 409
          ? t('stage.sectionConflict')
          : errorMessage(error, t('stage.sectionSaveFailed')),
      )
    return false
  }
}

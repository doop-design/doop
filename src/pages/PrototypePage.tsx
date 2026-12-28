import { useEffect, useState } from 'react'
import { canvasPages } from '../../shared/pages'
import { flowStartFrame, sectionStartFrame, type SectionDestination } from '../../shared/prototype'
import { pageHtmlReady } from '../lib/pages'
import { connect, disconnect } from '../lib/ws'
import { useStore } from '../lib/store'
import { navigate } from '../lib/navigate'
import { PrototypePlayer } from '../components/PrototypePlayer'
import { Button } from '../components/ui/button'
import { AuthCard, AuthCardText, AuthScreen } from '../components/ui/screen'
import { useT } from '@/lib/i18n'

/**
 * /c/<canvasId>/proto[?frame=<id>|?page=<id>&section=<id>] — the prototype player as a
 * page of its own, the link to hand to someone who should click through the
 * flow. It joins the canvas room like the editor (the server's canvas access
 * gate decides who gets in, and frames stay live) but draws no editor chrome.
 * Without a frame it opens on the page's flow start. `guest`: a signed-out
 * visitor, let in only while the canvas is shared by link; refused, App swaps
 * in the sign-in form.
 */
export function PrototypePage({ canvasId, guest = false }: { canvasId: string; guest?: boolean }) {
  const canvas = useStore((s) => s.canvas)
  const notFound = useStore((s) => s.canvasNotFound)
  /* read once: later navigations rewrite ?frame= as the flow moves on */
  const [query] = useState(() => new URLSearchParams(location.search))
  const [opening, setOpening] = useState<{ frameId: string; section?: SectionDestination } | null>(null)
  const ready = useStore(
    (s) => !query.has('section') || !s.canvas || pageHtmlReady(s, query.get('page') ?? canvasPages(s.canvas)[0]!.id),
  )
  const t = useT()

  useEffect(() => {
    connect(canvasId, guest)
    return () => {
      disconnect()
      useStore.getState().setCanvas(null)
      useStore.getState().setCanvasNotFound(false)
    }
  }, [canvasId, guest])

  if (notFound)
    return (
      <AuthScreen>
        <AuthCard title={t('panels.protoNotFound')} align="center">
          <AuthCardText>{t('panels.protoNotFoundText')}</AuthCardText>
          <Button className="self-center" onClick={() => navigate('/')}>
            {t('panels.protoBackToCanvases')}
          </Button>
        </AuthCard>
      </AuthScreen>
    )
  if (canvas?.id !== canvasId) return <div className="fixed inset-0 bg-code" aria-busy />

  if (opening) return <PrototypePlayer startFrameId={opening.frameId} startSection={opening.section} syncUrl />
  if (!ready) return <div className="fixed inset-0 bg-code" aria-busy />
  const requested = query.get('frame')
  const pageId = query.get('page') ?? canvasPages(canvas)[0]!.id
  const sectionId = query.get('section')
  const section = sectionId === null ? undefined : { pageId, sectionId }
  const start = section
    ? sectionStartFrame(canvas, section)
    : (canvas.frames.find((f) => f.id === requested) ?? flowStartFrame(canvas, pageId))
  if (!start)
    return (
      <AuthScreen>
        <AuthCard title={t('panels.protoNothing')} align="center">
          <AuthCardText>{t(section ? 'panels.protoSectionUnavailable' : 'panels.protoNothingText')}</AuthCardText>
          <Button className="self-center" onClick={() => navigate(`/c/${canvasId}`)}>
            {t('panels.protoOpenCanvas')}
          </Button>
        </AuthCard>
      </AuthScreen>
    )
  // Page edits while playing must not close the player or replace its starting point.
  setOpening({ frameId: start.id, section })
  return null
}

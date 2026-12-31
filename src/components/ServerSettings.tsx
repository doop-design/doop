import { useEffect, useState } from 'react'
import { ServerIcon } from './ui/icons'
import { Modal, ModalActions, ModalLede, ModalSpacer, ModalTitle } from './ui/modal'
import { Input } from './ui/input'
import { Button } from './ui/button'
import { useT } from '../lib/i18n'
import {
  canChooseServer,
  chooseServer,
  serverErrorMessage,
  serverHost,
  serverStatus,
  type ServerStatus,
} from '../lib/desktopServer'

export function ServerSettings() {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<ServerStatus | null>(null)
  const allowed = canChooseServer()

  useEffect(() => {
    if (!allowed) return
    let live = true
    serverStatus()
      .then((current) => {
        if (live) setStatus(current)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [allowed])

  if (!allowed) return null
  const label = status?.custom
    ? t('auth.serverCurrent', { host: serverHost(status.url) })
    : t('auth.serverConnectSelfHosted')
  return (
    <>
      <Button
        type="button"
        variant="link"
        size="sm"
        title={t('auth.serverSettings')}
        className="max-w-full gap-1.5 p-1.5 text-body font-normal text-ink-soft hover:text-ink"
        onClick={() => setOpen(true)}
      >
        <ServerIcon size="rail" />
        <span className="truncate">{label}</span>
      </Button>
      {open && <ServerModal initialStatus={status} onClose={() => setOpen(false)} />}
    </>
  )
}

function ServerModal({ initialStatus, onClose }: { initialStatus: ServerStatus | null; onClose: () => void }) {
  const t = useT()
  const [fetchedStatus, setFetchedStatus] = useState<ServerStatus | null>(null)
  const [typedAddress, setTypedAddress] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const status = initialStatus ?? fetchedStatus
  const address = typedAddress ?? status?.url ?? ''

  useEffect(() => {
    if (initialStatus) return
    let live = true
    serverStatus()
      .then((current) => {
        if (live) setFetchedStatus(current)
      })
      .catch((err: unknown) => live && setError(serverErrorMessage(err, t('auth.serverFailed'))))
    return () => {
      live = false
    }
  }, [initialStatus, t])

  const choose = async (url: string) => {
    setBusy(true)
    setError(null)
    try {
      /* true: the app is restarting onto it; false: same server, or a no */
      if (!(await chooseServer(url))) setBusy(false)
    } catch (err) {
      setError(serverErrorMessage(err, t('auth.serverFailed')))
      setBusy(false)
    }
  }

  return (
    <Modal size="sm" onClose={onClose}>
      <ModalTitle>{t('auth.serverTitle')}</ModalTitle>
      <ModalLede>
        {status ? t('auth.serverLede', { host: serverHost(status.url) }) : t('auth.serverLedeLoading')}
      </ModalLede>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void choose(address)
        }}
      >
        <Input
          variant="well"
          className="mt-5"
          autoFocus
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="https://doop.example.com"
          value={address}
          disabled={busy}
          onChange={(event) => setTypedAddress(event.target.value)}
          aria-label={t('auth.serverAddress')}
        />
        <p className="mt-2 text-caption text-ink-faint">{t('auth.serverHint')}</p>
        {error && <p className="mt-2 text-label text-accent-ink">{error}</p>}
        <ModalActions>
          {status?.custom && (
            <>
              <Button type="button" variant="link" disabled={busy} onClick={() => void choose(status.defaultUrl)}>
                {t('auth.serverUseDefault', { host: serverHost(status.defaultUrl) })}
              </Button>
              <ModalSpacer />
            </>
          )}
          <Button type="button" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !address.trim()}>
            {busy ? t('auth.serverConnecting') : t('auth.serverConnect')}
          </Button>
        </ModalActions>
      </form>
    </Modal>
  )
}

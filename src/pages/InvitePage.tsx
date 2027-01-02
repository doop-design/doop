import { useEffect, useState } from 'react'
import type { PublicInviteView } from '../../shared/api/invites'
import { SIGN_IN_PATH } from '../../shared/signInPath'
import { api, ApiError, errorMessage } from '../lib/api'
import { authClient } from '../lib/auth'
import { setName } from '../lib/identity'
import { navigate } from '../lib/navigate'
import { getLocale, useT } from '../lib/i18n'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Callout } from '../components/ui/callout'
import { Field } from '../components/ui/field'
import { Input } from '../components/ui/input'
import { AuthCard, AuthCardText, AuthScreen } from '../components/ui/screen'

type InviteSession = { user: { id: string; name: string; email: string } } | null

interface LoadedInvite {
  key: string
  data?: PublicInviteView
  failed?: boolean
}

export function InvitePage({ token, session }: { token: string; session: InviteSession }) {
  const t = useT()
  const [retryTick, setRetryTick] = useState(0)
  const loadKey = `${token}:${session?.user.id ?? ''}:${retryTick}`
  const [loaded, setLoaded] = useState<LoadedInvite | null>(null)
  const [name, setNameField] = useState('')
  const [emailDraft, setEmailDraft] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [suggestSignIn, setSuggestSignIn] = useState(false)

  useEffect(() => {
    let cancelled = false
    api
      .getInviteLink(token)
      .then((data) => {
        if (!cancelled) setLoaded({ key: loadKey, data })
      })
      .catch(() => {
        if (!cancelled) setLoaded({ key: loadKey, failed: true })
      })
    return () => {
      cancelled = true
    }
  }, [token, loadKey])

  const current = loaded?.key === loadKey ? loaded : null
  const signInHref = `${SIGN_IN_PATH}?redirect_to=${encodeURIComponent(`/invite/${token}`)}`

  function goBack() {
    navigate(session ? '/' : SIGN_IN_PATH)
  }

  async function acceptSignedIn() {
    setBusy(true)
    setSubmitError(null)
    try {
      const result = await api.acceptInviteLink(token, {})
      location.assign(`/w/${result.workspaceId}`)
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
        setRetryTick((n) => n + 1)
      }
      setSubmitError(errorMessage(err, t('auth.somethingWentWrong')))
      setBusy(false)
    }
  }

  async function submitSignup(event: React.FormEvent, lockedEmail: string | null) {
    event.preventDefault()
    const targetEmail = (lockedEmail ?? emailDraft).trim()
    const cleanName = name.trim()
    if (!cleanName || !targetEmail || password.length < 8) return
    setBusy(true)
    setSubmitError(null)
    setSuggestSignIn(false)
    try {
      const result = await api.acceptInviteLink(token, { name: cleanName, email: targetEmail, password })
      setName(cleanName)
      location.assign(`/w/${result.workspaceId}`)
    } catch (err) {
      if (err instanceof ApiError && (err.status === 409 || err.body.code === 'ACCOUNT_EXISTS')) {
        setSubmitError(t('auth.inviteAccountExists'))
        setSuggestSignIn(true)
      } else if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
        setRetryTick((n) => n + 1)
        setSubmitError(errorMessage(err, t('auth.somethingWentWrong')))
      } else {
        setSubmitError(errorMessage(err, t('auth.somethingWentWrong')))
      }
      setBusy(false)
    }
  }

  async function switchAccount() {
    setBusy(true)
    setSubmitError(null)
    try {
      await authClient.signOut()
      location.reload()
    } catch {
      setSubmitError(t('auth.somethingWentWrong'))
      setBusy(false)
    }
  }

  if (!current) {
    return (
      <AuthScreen>
        <AuthCard title={t('auth.inviteLoading')}>
          <AuthCardText>{t('admin.loading')}</AuthCardText>
        </AuthCard>
      </AuthScreen>
    )
  }

  if (current.failed || !current.data) {
    return (
      <AuthScreen>
        <AuthCard title={t('auth.inviteLoadFailedTitle')}>
          <AuthCardText>{t('auth.networkError')}</AuthCardText>
          <Button variant="primary" size="lg" block onClick={() => setRetryTick((n) => n + 1)}>
            {t('auth.inviteRetry')}
          </Button>
          <Button variant="link" size="sm" onClick={goBack}>
            {t(session ? 'auth.inviteGoHome' : 'auth.inviteGoSignIn')}
          </Button>
        </AuthCard>
      </AuthScreen>
    )
  }

  const data = current.data

  if (data.status === 'invalid') {
    return (
      <AuthScreen>
        <AuthCard title={t('auth.inviteInvalidTitle')}>
          <AuthCardText>{t('auth.inviteInvalidBody')}</AuthCardText>
          <Button variant="primary" size="lg" block onClick={goBack}>
            {t(session ? 'auth.inviteGoHome' : 'auth.inviteGoSignIn')}
          </Button>
        </AuthCard>
      </AuthScreen>
    )
  }

  if (data.status === 'expired') {
    return (
      <AuthScreen>
        <AuthCard title={t('auth.inviteExpiredTitle')}>
          <AuthCardText>{t('auth.inviteExpiredBody', { workspace: data.workspaceName })}</AuthCardText>
          <Button variant="primary" size="lg" block onClick={goBack}>
            {t(session ? 'auth.inviteGoHome' : 'auth.inviteGoSignIn')}
          </Button>
        </AuthCard>
      </AuthScreen>
    )
  }

  if (data.status === 'used') {
    return (
      <AuthScreen>
        <AuthCard title={t('auth.inviteUsedTitle')}>
          <AuthCardText>{t('auth.inviteUsedBody', { workspace: data.workspaceName })}</AuthCardText>
          <Button variant="primary" size="lg" block onClick={goBack}>
            {t(session ? 'auth.inviteGoHome' : 'auth.inviteGoSignIn')}
          </Button>
        </AuthCard>
      </AuthScreen>
    )
  }

  const roleBadge = (
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone={data.role === 'admin' ? 'accent' : 'default'}>
        {t(data.role === 'admin' ? 'workspace.roleAdmin' : 'workspace.roleMember')}
      </Badge>
      <span className="text-caption text-ink-faint">
        {t('auth.inviteExpires', { date: new Date(data.expiresAt).toLocaleDateString(getLocale()) })}
      </span>
    </div>
  )

  if (session?.user) {
    const activeEmail = data.signedInAs?.email ?? session.user.email
    return (
      <AuthScreen>
        <AuthCard title={t('auth.inviteTitle', { workspace: data.workspaceName })}>
          <AuthCardText>{t('auth.inviteInvitedBy', { name: data.invitedByName })}</AuthCardText>
          {roleBadge}
          {data.alreadyMember ? (
            <>
              <Callout tone="success">{t('auth.inviteAlreadyMember')}</Callout>
              <Button
                variant="primary"
                size="lg"
                block
                onClick={() => navigate(data.workspaceId ? `/w/${data.workspaceId}` : '/')}
              >
                {t('auth.inviteOpenWorkspace')}
              </Button>
            </>
          ) : data.emailMismatch ? (
            <>
              <Callout tone="error">
                {t('auth.inviteEmailMismatch', { email: data.email ?? '', current: activeEmail })}
              </Callout>
              {submitError && <Callout tone="error">{submitError}</Callout>}
              <Button variant="primary" size="lg" block disabled={busy} onClick={() => void switchAccount()}>
                {t('auth.inviteSwitchAccount')}
              </Button>
            </>
          ) : (
            <>
              <Callout>{t('auth.inviteSignedInAs', { email: activeEmail })}</Callout>
              {submitError && <Callout tone="error">{submitError}</Callout>}
              <Button variant="primary" size="lg" block disabled={busy} onClick={() => void acceptSignedIn()}>
                {busy ? '…' : t('auth.inviteJoinWorkspace')}
              </Button>
            </>
          )}
        </AuthCard>
      </AuthScreen>
    )
  }

  return (
    <AuthScreen>
      <AuthCard
        as="form"
        title={t('auth.inviteTitle', { workspace: data.workspaceName })}
        onSubmit={(event) => void submitSignup(event, data.email)}
      >
        <AuthCardText>{t('auth.inviteInvitedBy', { name: data.invitedByName })}</AuthCardText>
        {roleBadge}
        <Field label={t('auth.nameLabel')} labelVariant="form">
          <Input
            variant="well"
            required
            maxLength={120}
            value={name}
            disabled={busy}
            onChange={(event) => setNameField(event.target.value)}
            placeholder="Kevin"
            autoComplete="name"
          />
        </Field>
        <Field
          label={t('auth.emailLabel')}
          labelVariant="form"
          hint={data.email ? t('auth.inviteEmailLockedHint') : undefined}
        >
          <Input
            variant="well"
            type="email"
            required
            readOnly={data.email !== null}
            value={data.email ?? emailDraft}
            disabled={busy}
            onChange={(event) => {
              if (data.email === null) setEmailDraft(event.target.value)
            }}
            placeholder={t('auth.emailPlaceholder')}
            autoComplete="email"
          />
        </Field>
        <Field label={t('auth.passwordLabel')} labelVariant="form">
          <Input
            variant="well"
            type="password"
            required
            minLength={8}
            maxLength={128}
            value={password}
            disabled={busy}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={t('auth.passwordPlaceholder')}
            autoComplete="new-password"
          />
        </Field>
        {submitError && (
          <Callout tone="error">
            {submitError}
            {suggestSignIn && (
              <Button
                variant="link"
                size="inline"
                className="mt-1.5 flex text-accent-ink underline"
                onClick={() => navigate(signInHref)}
              >
                {t('auth.signInInstead')}
              </Button>
            )}
          </Callout>
        )}
        <Button variant="primary" size="lg" block className="mt-2" type="submit" disabled={busy}>
          {busy ? '…' : t('auth.inviteCreateAndJoin')}
        </Button>
        <Button
          variant="link"
          size="sm"
          className="p-1.5 text-body font-normal text-ink-faint hover:text-ink"
          onClick={() => navigate(signInHref)}
        >
          {t('auth.inviteHaveAccount')}
        </Button>
      </AuthCard>
    </AuthScreen>
  )
}

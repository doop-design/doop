import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { CreatedWorkspaceInviteLink, WorkspaceInviteLinkStatus } from '../../shared/api/invites'
import type { GivenRole } from '../../shared/api/workspaces'
import { api, ApiError, errorMessage, paywalledWorkspace } from '../lib/api'
import { routeQuery } from '../lib/queries'
import { getLocale, useT, type PlainMessageKey } from '../lib/i18n'
import { timeAgo } from '../lib/time'
import { LoadFailed } from './LoadFailed'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Callout } from './ui/callout'
import { CardBody, CardDescription, CardHeader, CardRow, CardTitle, SettingsCard } from './ui/card'
import { IconButton } from './ui/icon-button'
import { CheckIcon, CopyIcon, LinkIcon, XIcon } from './ui/icons'
import { Input } from './ui/input'
import { Note } from './ui/note'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Skeleton } from './ui/skeleton'

const EXPIRY_OPTIONS = ['1', '7', '30'] as const

const STATUS_LABEL = {
  active: 'workspace.inviteLinkStatusActive',
  used: 'workspace.inviteLinkStatusUsed',
  expired: 'workspace.inviteLinkStatusExpired',
} as const satisfies Record<WorkspaceInviteLinkStatus, PlainMessageKey>

function dateText(at: number): string {
  return new Date(at).toLocaleDateString(getLocale())
}

function createErrorText(err: unknown, t: ReturnType<typeof useT>): string {
  if (err instanceof ApiError && err.status === 409) {
    if (err.body.code === 'ALREADY_MEMBER') return t('workspace.inviteLinkAlreadyMember')
    if (err.body.code === 'ACCOUNT_EXISTS') return t('workspace.inviteLinkAccountExists')
  }
  return errorMessage(err, t('workspace.inviteLinkCreateFailed'))
}

export function WorkspaceInviteLinks({
  workspaceId,
  onToast,
  onPaywall,
  externalCreated,
  onClearExternal,
}: {
  workspaceId: string
  onToast: (message: string) => void
  onPaywall: () => void
  externalCreated?: CreatedWorkspaceInviteLink | null
  onClearExternal?: () => void
}) {
  const t = useT()
  const query = useQuery(routeQuery('GET /api/workspaces/:id/invite-links', { id: workspaceId }))
  const links = Array.isArray(query.data?.links) ? query.data.links : []
  const mailerConfigured = Boolean(query.data?.mailerConfigured)

  const [email, setEmail] = useState('')
  const [role, setRole] = useState<GivenRole>('member')
  const [expiresInDays, setExpiresInDays] = useState<(typeof EXPIRY_OPTIONS)[number]>('7')
  const [localCreated, setLocalCreated] = useState<CreatedWorkspaceInviteLink | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null)
  const copyTimer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
    },
    [],
  )

  const created = localCreated ?? externalCreated ?? null
  const copied = created !== null && copiedUrl === created.url

  const createMutation = useMutation({
    mutationFn: () => {
      const clean = email.trim()
      return api.createWorkspaceInviteLink(workspaceId, {
        role,
        expiresInDays: Number(expiresInDays),
        ...(clean ? { email: clean } : {}),
      })
    },
    onSuccess: (result) => {
      setLocalCreated(result)
      onClearExternal?.()
      setEmail('')
      setCreateError(null)
      setCopiedUrl(null)
      onToast(
        result.emailSent && result.invite.email
          ? t('workspace.inviteLinkCreatedEmailed', { email: result.invite.email })
          : t('workspace.inviteLinkCreated'),
      )
    },
    onError: (err) => {
      if (paywalledWorkspace(err)) {
        onPaywall()
        return
      }
      setCreateError(createErrorText(err, t))
    },
  })

  const revokeMutation = useMutation({
    mutationFn: (inviteId: string) => api.revokeWorkspaceInviteLink(workspaceId, inviteId),
    onSuccess: (_result, inviteId) => {
      if (localCreated?.invite.id === inviteId) setLocalCreated(null)
      if (externalCreated?.invite.id === inviteId) onClearExternal?.()
      onToast(t('workspace.inviteLinkRevoked'))
    },
    onError: (err) => onToast(errorMessage(err, t('workspace.revokeFailed'))),
  })

  const busy = createMutation.isPending || revokeMutation.isPending

  async function copyUrl(url: string) {
    if (!navigator.clipboard?.writeText) {
      onToast(t('workspace.inviteLinkCopyFailed'))
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      setCopiedUrl(url)
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopiedUrl((cur) => (cur === url ? null : cur)), 2000)
      onToast(t('workspace.inviteLinkCopied'))
    } catch {
      onToast(t('workspace.inviteLinkCopyFailed'))
    }
  }

  function dismissCreated() {
    if (localCreated) setLocalCreated(null)
    else onClearExternal?.()
    setCopiedUrl(null)
  }

  return (
    <SettingsCard>
      <CardHeader>
        <CardTitle>{t('workspace.inviteLinksTitle')}</CardTitle>
        <CardDescription>{t('workspace.inviteLinksDescription')}</CardDescription>
        <form
          className="mt-4 flex flex-col items-stretch gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy) createMutation.mutate()
          }}
        >
          <Input
            variant="well"
            type="email"
            className="flex-1"
            placeholder={t('workspace.inviteLinkEmailPlaceholder')}
            aria-label={t('workspace.inviteLinkEmailAria')}
            value={email}
            disabled={busy}
            onChange={(event) => {
              setEmail(event.target.value)
              if (createError) setCreateError(null)
            }}
          />
          <Select value={role} disabled={busy} onValueChange={(value) => setRole(value as GivenRole)}>
            <SelectTrigger aria-label={t('workspace.role')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="member">{t('workspace.member')}</SelectItem>
              <SelectItem value="admin">{t('workspace.admin')}</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={expiresInDays}
            disabled={busy}
            onValueChange={(value) => setExpiresInDays(value as (typeof EXPIRY_OPTIONS)[number])}
          >
            <SelectTrigger aria-label={t('workspace.inviteLinkExpiresAria')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EXPIRY_OPTIONS.map((days) => (
                <SelectItem key={days} value={days}>
                  {t('workspace.inviteLinkExpiresDays', { count: Number(days) })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit" variant="primary" className="justify-center" disabled={busy}>
            <LinkIcon size="rail" />
            {t('workspace.inviteLinkCreate')}
          </Button>
        </form>
        {query.data && (
          <p className="mt-2.5 text-caption text-ink-faint">
            {mailerConfigured ? t('workspace.inviteLinkHintSmtp') : t('workspace.inviteLinkHintNoSmtp')}
          </p>
        )}
        {createError && (
          <Callout tone="error" className="mt-3">
            {createError}
          </Callout>
        )}
      </CardHeader>

      {created && (
        <CardBody className="border-b border-line-soft">
          <Callout tone="success" className="flex flex-col gap-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="text-body font-medium">{t('workspace.inviteLinkReady')}</span>
              <IconButton size="sm" aria-label={t('common.close')} onClick={dismissCreated}>
                <XIcon size="rail" />
              </IconButton>
            </div>
            <div className="flex flex-col items-stretch gap-2 sm:flex-row">
              <Input
                variant="mono"
                readOnly
                value={created.url}
                aria-label={t('workspace.inviteLinkUrlAria')}
                className="flex-1 bg-surface text-ink"
                onFocus={(event) => event.currentTarget.select()}
              />
              <Button variant="default" size="sm" className="justify-center" onClick={() => void copyUrl(created.url)}>
                {copied ? <CheckIcon size="rail" /> : <CopyIcon size="rail" />}
                {copied ? t('workspace.inviteLinkCopiedShort') : t('workspace.inviteLinkCopy')}
              </Button>
            </div>
            <Note size="sm" tone={created.emailError ? 'error' : 'success'}>
              {created.emailSent && created.invite.email
                ? t('workspace.inviteLinkEmailedNote', { email: created.invite.email })
                : created.emailError
                  ? t('workspace.inviteLinkEmailFailedNote', { error: created.emailError })
                  : t('workspace.inviteLinkManualNote')}
            </Note>
          </Callout>
        </CardBody>
      )}

      <LoadFailed queries={[query]} fallback={t('workspace.inviteLinksLoadFailed')} className="m-4" />
      {query.isPending ? (
        <div className="p-4">
          <Skeleton shape="row" />
        </div>
      ) : links.length === 0 ? (
        !query.isError && (
          <CardBody>
            <p className="text-body text-ink-faint">{t('workspace.inviteLinksEmpty')}</p>
          </CardBody>
        )
      ) : (
        <div>
          {links.map((link) => (
            <CardRow
              key={link.id}
              className="py-3"
              action={
                link.status === 'active' ? (
                  <Button
                    variant="bare-danger"
                    size="sm"
                    disabled={busy}
                    onClick={() => revokeMutation.mutate(link.id)}
                  >
                    {t('workspace.revoke')}
                  </Button>
                ) : undefined
              }
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-body font-medium text-ink">
                    {link.email ?? t('workspace.inviteLinkAnyone')}
                  </span>
                  <Badge>{t(link.role === 'admin' ? 'workspace.roleAdmin' : 'workspace.roleMember')}</Badge>
                  <Badge tone={link.status === 'active' ? 'success' : link.status === 'expired' ? 'banned' : 'default'}>
                    {t(STATUS_LABEL[link.status])}
                  </Badge>
                </div>
                <span className="text-caption text-ink-faint">
                  {link.status === 'used'
                    ? t('workspace.inviteLinkUsedDetail', {
                        by: link.invitedByName,
                        user: link.usedByName ?? t('workspace.inviteLinkUnknownUser'),
                        time: timeAgo(link.usedAt ?? link.createdAt),
                      })
                    : link.status === 'expired'
                      ? t('workspace.inviteLinkExpiredDetail', {
                          by: link.invitedByName,
                          date: dateText(link.expiresAt),
                        })
                      : t('workspace.inviteLinkActiveDetail', {
                          by: link.invitedByName,
                          date: dateText(link.expiresAt),
                        })}
                </span>
              </div>
            </CardRow>
          ))}
        </div>
      )}
    </SettingsCard>
  )
}
